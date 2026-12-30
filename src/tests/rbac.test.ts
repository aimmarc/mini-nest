/**
 * RBAC 权限模型测试：@Roles 装饰器 + RolesGuard——认证（401）之后的
 * 授权（403）语义，与 JWT/session 方案解耦（只认 ctx.state.user）。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import {
  Controller,
  Get,
  Injectable,
  Module,
  Nest,
  Post,
  UseGuards,
} from "../libs/nest";
import { JwtAuthGuard } from "../modules/auth/auth.guard";
import { Public } from "../modules/auth/public.decorator";
import { Roles, METADATA_ROLES } from "../modules/auth/roles.decorator";
import { RolesGuard } from "../modules/auth/roles.guard";
import { signJwt } from "../modules/auth/jwt.util";
import "../modules/auth/jwt.strategy"; // 注册 "jwt" 策略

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

// ── 单元用例：@Roles 双档元数据 ──────────────────────────────────────────

test("Roles：方法级/类级元数据落点与 @Public 同构", () => {
  @Injectable()
  class G {}

  @Controller("/r")
  @Roles("editor")
  class T {
    @Roles("admin", "auditor")
    @Get("/x")
    x() {}

    @Get("/y")
    y() {}
  }
  void G;

  // 方法级：挂「原型 + 方法名」
  assert.deepEqual(
    Reflect.getMetadata(METADATA_ROLES, T.prototype, "x"),
    ["admin", "auditor"],
  );
  // 类级：挂类
  assert.deepEqual(Reflect.getMetadata(METADATA_ROLES, T), ["editor"]);
  // 未打装饰器的方法无元数据
  assert.equal(Reflect.getMetadata(METADATA_ROLES, T.prototype, "y"), undefined);
});

// ── HTTP 全链路 ──────────────────────────────────────────────────────────

test("RBAC 全链路：admin 200 / user 403 / 未登录 401 / 未声明 @Roles 放行", async () => {
  @Controller
  @UseGuards(JwtAuthGuard) // 类级认证守卫先执行：401 与 403 两级语义分层的前提
  class RbacTestController {
    @Public()
    @Post("/r/login")
    login() {
      return { token: signJwt({ sub: "u_1", role: "admin" }) };
    }

    @UseGuards(RolesGuard)
    @Roles("admin")
    @Get("/r/admin-stats")
    adminStats() {
      return { secret: "admin only" };
    }

    @UseGuards(RolesGuard)
    @Get("/r/open") // 挂了守卫但未声明 @Roles → 只要求登录，不要求角色
    open() {
      return { open: true };
    }
  }

  @Module({
    controllers: [RbacTestController],
    providers: [JwtAuthGuard, RolesGuard],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    // ① 未登录 → 401（类级 JwtAuthGuard 拦截，还轮不到 RolesGuard）
    const noToken = await fetch(`${base}/r/admin-stats`);
    assert.equal(noToken.status, 401);

    // ② admin token → 200
    const adminToken: string = (await (
      await fetch(`${base}/r/login`, { method: "POST" })
    ).json() as any).token;
    const ok = await fetch(`${base}/r/admin-stats`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as any).secret, "admin only");

    // ③ role:"user" 的合法 token（能过认证）→ 403（授权失败）
    const userToken = signJwt({ sub: "u_2", role: "user" });
    const forbidden = await fetch(`${base}/r/admin-stats`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(forbidden.status, 403);

    // ④ 挂 RolesGuard 但未声明 @Roles → 已登录即放行（授权是增量收紧）
    const open = await fetch(`${base}/r/open`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(open.status, 200);
    assert.equal(((await open.json()) as any).open, true);
  });
});
