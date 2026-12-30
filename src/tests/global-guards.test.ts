/**
 * 全局守卫测试：声明式（NestCreateOptions.globalGuards）与命令式
 * （app.useGlobalGuards）双形态——所有路由生效、执行顺序最先、
 * @Public 豁免语义由守卫自身决定（AuthGuard 查它，框架不特殊化）。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Module,
  Nest,
  Post,
  UseGuards,
} from "../libs/nest";
import { Public } from "../modules/auth/public.decorator";
import { JwtAuthGuard } from "../modules/auth/auth.guard";
import { signJwt } from "../modules/auth/jwt.util";
import "../modules/auth/jwt.strategy"; // 注册 "jwt" 策略
import { getRequestUser, runWithTrace } from "../modules/logger/trace.context";

async function withServer(
  app: { listen(port: number): Promise<import("node:http").Server> },
  fn: (port: number) => Promise<void>,
) {
  const server = await app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  try {
    await fn(port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

@Controller("/g")
class GlobalGuardTestController {
  @Public()
  @Post("/login")
  login() {
    return { token: signJwt({ sub: "u_g" }) };
  }

  /** 无任何守卫标注的路由——被全局守卫覆盖（全站默认鉴权的核心语义） */
  @Get("/whoami")
  whoami() {
    return { user: getRequestUser() };
  }
}

@Module({
  controllers: [GlobalGuardTestController],
  providers: [JwtAuthGuard], // 全局守卫类引用按根模块语境 DI 物化，需登记 providers
})
class Root {}

test("声明式 globalGuards：全站默认鉴权，@Public 豁免（守卫自身语义，框架不特殊化）", async () => {
  const app = Nest.create(Root, { globalGuards: [JwtAuthGuard] });
  // ALS 中间件必须在路由挂载前 use（洋葱外层）：守卫写 setRequestUser 才有落点
  app.use(async (_ctx, next) => {
    await runWithTrace(() => next());
  });
  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    // ① 无守卫标注的路由也要求认证 → 401（全局守卫覆盖一切路由）
    const noToken = await fetch(`${base}/g/whoami`);
    assert.equal(noToken.status, 401);

    // ② @Public 登录 → 合法 token → 200，ALS 里有用户
    const token: string = (await (
      await fetch(`${base}/g/login`, { method: "POST" })
    ).json() as any).token;
    const ok = await fetch(`${base}/g/whoami`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as any).user.sub, "u_g");
  });
});

test("命令式 useGlobalGuards：执行顺序最先（global → class → method）", async () => {
  const order: string[] = [];

  @Injectable()
  class SpyGlobalGuard implements CanActivate {
    canActivate(_ec: ExecutionContext): boolean {
      order.push("global");
      return true;
    }
  }

  @Injectable()
  class SpyClassGuard implements CanActivate {
    canActivate(_ec: ExecutionContext): boolean {
      order.push("class");
      return true;
    }
  }

  @Injectable()
  class SpyMethodGuard implements CanActivate {
    canActivate(_ec: ExecutionContext): boolean {
      order.push("method");
      return true;
    }
  }

  @Controller("/spy")
  @UseGuards(SpyClassGuard)
  class SpyController {
    @UseGuards(SpyMethodGuard)
    @Get("/trace")
    trace() {
      return { traced: order };
    }
  }

  @Module({
    controllers: [SpyController],
    providers: [SpyGlobalGuard, SpyClassGuard, SpyMethodGuard],
  })
  class SpyRoot {}

  const app = Nest.create(SpyRoot);
  app.useGlobalGuards(SpyGlobalGuard); // 命令式挂载，等价于 options.globalGuards
  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/spy/trace`);
    assert.equal(res.status, 200);
    assert.deepEqual(((await res.json()) as any).traced, [
      "global",
      "class",
      "method",
    ]);
  });
});

test("useGlobalGuards 时序防线：execute 之后调用 fail-fast", async () => {
  @Controller("/late")
  class LateController {
    @Get("/late/x")
    x() {
      return {};
    }
  }

  @Module({ controllers: [LateController] })
  class LateRoot {}

  const app = Nest.create(LateRoot);
  await app.execute(LateRoot);
  assert.throws(
    () => app.useGlobalGuards(JwtAuthGuard),
    /listen\(\)\/execute\(\) 之前/,
  );
});
