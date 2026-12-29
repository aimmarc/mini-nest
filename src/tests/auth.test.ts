/**
 * JWT 认证全链路自动化测试：
 * 签发/验签单元用例 + HTTP 级守卫行为（登录、放行、401、篡改、@Public 豁免）。
 * 运行：npm test（构建后 node --test dist/tests/）
 *
 * 每个用例内部定义独立类集合（与 nest.test.ts 同一约定：隔离静态状态 +
 * 带装饰器的类 tsc 才会 emit design:paramtypes）。
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import { Body, Controller, Get, Injectable, Module, Nest, Post, UseGuards } from "../libs/nest";
import { signJwt, verifyJwt } from "../modules/auth/jwt.util";
import { JwtAuthGuard } from "../modules/auth/auth.guard";
import { Public } from "../modules/auth/public.decorator";
import "../modules/auth/jwt.strategy"; // 注册 "jwt" 策略
import { getRequestUser, runWithTrace } from "../modules/logger/trace.context";
import { HttpError } from "../libs/nest";

/** 启动一个测试用 Koa（随机端口）并在断言后关闭；等待 listening 事件避免请求早于绑定 */
async function withServer(app: Koa, fn: (port: number) => Promise<void>) {
  const server = app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  try {
    await fn(port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

// ── jwt.util 单元用例 ─────────────────────────────────────────────────────

test("jwt：sign→verify 往返，payload 保真且自动带 iat/exp", () => {
  const token = signJwt({ sub: "u_1", username: "aimmarc" }, 60);
  const payload = verifyJwt(token);
  assert.equal(payload.sub, "u_1");
  assert.equal(payload.username, "aimmarc");
  assert.ok(typeof payload.iat === "number" && typeof payload.exp === "number");
  assert.equal(payload.exp - payload.iat, 60);
});

test("jwt：过期 token 抛 401", () => {
  // 签一个 1 秒前就过期的 token
  const token = signJwt({ sub: "u_1" }, -1);
  assert.throws(() => verifyJwt(token), (e: any) => {
    assert.ok(e instanceof HttpError);
    assert.equal(e.status, 401);
    assert.match(e.message, /过期/);
    return true;
  });
});

test("jwt：篡改 payload 抛 401（签名不匹配）", () => {
  const token = signJwt({ sub: "u_1", role: "user" });
  const [h, , s] = token.split(".");
  const evilPayload = Buffer.from(
    JSON.stringify({ sub: "u_1", role: "admin", exp: 9999999999 }),
  ).toString("base64url");
  assert.throws(
    () => verifyJwt(`${h}.${evilPayload}.${s}`),
    (e: any) => e instanceof HttpError && e.status === 401,
  );
});

test("jwt：伪签名（密钥不符）抛 401", () => {
  const token = signJwt({ sub: "u_1" }, 60, "wrong-secret");
  assert.throws(() => verifyJwt(token), (e: any) => e.status === 401);
});

test("jwt：缺段/乱串抛 401", () => {
  assert.throws(() => verifyJwt("not-a-jwt"), (e: any) => e.status === 401);
  assert.throws(() => verifyJwt("a.b"), (e: any) => e.status === 401);
});

// ── HTTP 全链路 ───────────────────────────────────────────────────────────

test("守卫全链路：@Public 登录发 token → 无 token 401 → 合法放行 → 篡改 401", async () => {
  @Injectable()
  class Svc {}

  @Controller
  @UseGuards(JwtAuthGuard) // 类级守卫：本控制器默认全保护
  class T {
    @Public() // 登录是唯一豁免口
    @Post("/t/login")
    login(@Body() body: { uid?: string }) {
      return { token: signJwt({ sub: body?.uid ?? "u_default" }) };
    }

    @Get("/t/me")
    me() {
      return { user: getRequestUser() };
    }
  }

  @Module({ controllers: [T], providers: [JwtAuthGuard, Svc] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  // 必须在 execute（挂载路由）之前注册：Koa 洋葱按注册顺序分层，
  // ALS 中间件要在路由外层才能包住 handler（与生产 index.ts 的顺序一致）
  app.use(async (_ctx, next) => {
    await runWithTrace(() => next());
  });
  await nest.execute(Root);

  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    // ① @Public 路由：无 token 也放行（守卫豁免），拿到签发的 token
    const loginRes = await fetch(`${base}/t/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uid: "u_9" }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson: any = await loginRes.json();
    const { token } = loginJson;
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);

    // ② 受保护路由：无 token → 401（JwtStrategy 抛 HttpError）
    const noTokenRes = await fetch(`${base}/t/me`);
    assert.equal(noTokenRes.status, 401);

    // ③ 合法 token → 200，ALS 里能取到当前用户（payload 保真）
    const okRes = await fetch(`${base}/t/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(okRes.status, 200);
    const me: any = await okRes.json();
    assert.equal(me.user.sub, "u_9");

    // ④ 篡改 token（换 payload、留原签名）→ 401
    const [h, , s] = token.split(".");
    const evil = Buffer.from(JSON.stringify({ sub: "u_admin", exp: 9999999999 })).toString("base64url");
    const evilRes = await fetch(`${base}/t/me`, {
      headers: { Authorization: `Bearer ${h}.${evil}.${s}` },
    });
    assert.equal(evilRes.status, 401);
  });
});
