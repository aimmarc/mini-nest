/**
 * SessionStrategy 全链路测试：session 正式接入 AuthGuard 策略注册表，
 * 与 JWT 同构切换——同一个 AuthGuard 工厂按名取策略，@Public / ALS 语义共享。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import session from "koa-session";
import { Controller, Get, Module, Nest, Post, UseGuards } from "../libs/nest";
import { JwtAuthGuard, SessionAuthGuard } from "../modules/auth/auth.guard";
import { signJwt } from "../modules/auth/jwt.util";
import "../modules/auth/session.strategy"; // 注册 "session" 策略
import "../modules/auth/jwt.strategy"; // 注册 "jwt" 策略
import { getRequestUser, runWithTrace } from "../modules/logger/trace.context";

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

@Controller("/a")
class DualAuthTestController {
  /** 签发 session 登录态（写 koa-session） */
  @Post("/login")
  login(ctx: any) {
    ctx.session.userId = "u_session";
    ctx.session.username = "sess-user";
    return { userId: ctx.session.userId };
  }

  /** session 登出：销毁会话 */
  @Post("/logout")
  logout(ctx: any) {
    ctx.session = null;
    return { destroyed: true };
  }

  /** 签发 JWT（对照凭据） */
  @Post("/jwt-login")
  jwtLogin() {
    return { token: signJwt({ sub: "u_jwt" }) };
  }

  /** session 策略守卫：仅认 cookie 会话 */
  @UseGuards(SessionAuthGuard)
  @Get("/session-me")
  sessionMe() {
    return { user: getRequestUser() };
  }

  /** jwt 策略守卫：仅认 Bearer token */
  @UseGuards(JwtAuthGuard)
  @Get("/jwt-me")
  jwtMe() {
    return { user: getRequestUser() };
  }
}

@Module({
  controllers: [DualAuthTestController],
  providers: [SessionAuthGuard, JwtAuthGuard],
})
class DualAuthModule {}

/** 组装：底座挂 session（外层）→ ALS 包请求链 → 路由挂载（execute）——时序与 index.ts 一致 */
async function setup() {
  const store = new Map<string, any>();
  const koa = new Koa();
  koa.keys = ["test-secret"];
  koa.use(
    session(
      {
        key: "t:s",
        maxAge: 60000,
        signed: true,
        store: {
          get: async (k) => store.get(k),
          set: async (k, v) => {
            store.set(k, v);
          },
          destroy: async (k) => {
            store.delete(k);
          },
        },
      },
      koa,
    ),
  );
  koa.use(async (_ctx, next) => {
    await runWithTrace(() => next());
  });
  const nest = Nest.create(koa);
  await nest.execute(DualAuthModule);
  return koa;
}

/** 提取 Set-Cookie 里的可回传 Cookie 头（sess + 签名对） */
function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

test("SessionStrategy 全链路：未登录 401 → 登录 cookie 放行 → 登出后 401", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    // ① 未登录访问受保护端点 → 401（SessionStrategy 抛 HttpError）
    const noCookie = await fetch(`${base}/a/session-me`);
    assert.equal(noCookie.status, 401);

    // ② 登录写 session → 带 cookie 回访 → 200 且 ALS 里有用户（sub 对齐 JWT 产物形态）
    const login = await fetch(`${base}/a/login`, { method: "POST" });
    assert.equal(login.status, 200);
    const cookie = cookieFrom(login);
    assert.ok(cookie.length > 0);

    const me = await fetch(`${base}/a/session-me`, { headers: { cookie } });
    assert.equal(me.status, 200);
    const meBody: any = await me.json();
    assert.equal(meBody.user.sub, "u_session");
    assert.equal(meBody.user.username, "sess-user");

    // ③ 登出销毁会话 → 原 cookie 再访 → 401（服务端失效语义）
    await fetch(`${base}/a/logout`, { method: "POST", headers: { cookie } });
    const afterLogout = await fetch(`${base}/a/session-me`, {
      headers: { cookie },
    });
    assert.equal(afterLogout.status, 401);
  });
});

test("双方案同构切换：session 凭据与 JWT 凭据互不通用，按守卫名各自拦截", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    // 各自拿一份凭据
    const login = await fetch(`${base}/a/login`, { method: "POST" });
    const cookie = cookieFrom(login);
    const jwtLogin = await fetch(`${base}/a/jwt-login`, { method: "POST" });
    const token: string = (await jwtLogin.json() as any).token;

    // session 登录态过不了 JWT 守卫（无 Bearer → 401）
    const sessionCredOnJwt = await fetch(`${base}/a/jwt-me`, {
      headers: { cookie },
    });
    assert.equal(sessionCredOnJwt.status, 401);

    // JWT token 过不了 session 守卫（无会话 → 401）
    const jwtCredOnSession = await fetch(`${base}/a/session-me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(jwtCredOnSession.status, 401);

    // 各自的凭据过各自的守卫
    const sessionOk = await fetch(`${base}/a/session-me`, {
      headers: { cookie },
    });
    assert.equal(sessionOk.status, 200);
    const jwtOk = await fetch(`${base}/a/jwt-me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(jwtOk.status, 200);
    const jwtBody: any = await jwtOk.json();
    assert.equal(jwtBody.user.sub, "u_jwt");
  });
});
