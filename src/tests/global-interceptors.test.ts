/**
 * 全局拦截器测试：声明式（NestCreateOptions.globalInterceptors）与命令式
 * （app.useGlobalInterceptors）双形态——所有路由生效、洋葱链最外层
 * （global → class → method）、execute 后调用 fail-fast。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Controller,
  Get,
  Injectable,
  Module,
  Nest,
  UseInterceptors,
} from "../libs/nest";
import type { Context } from "koa";
import type { MiniNestInterceptor } from "../libs/nest";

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

/** 记录进入顺序的 spy 拦截器（构造参数注入标记名） */
function makeSpy(name: string, order: string[]): any {
  @Injectable()
  class SpyInterceptor implements MiniNestInterceptor {
    async intercept(_ctx: Context, next: () => Promise<any>) {
      order.push(name); // 前置段：进入洋葱层即记录
      return await next();
    }
  }
  return SpyInterceptor;
}

test("声明式 globalInterceptors：无标注路由也被拦截（全站覆盖）", async () => {
  const order: string[] = [];

  @Injectable()
  class AppendInterceptor implements MiniNestInterceptor {
    async intercept(_ctx: Context, next: () => Promise<any>) {
      order.push("global");
      const result = await next();
      // 后置段改写返回值：证明全站横切真的包住了 handler
      return { ...result, intercepted: true };
    }
  }

  @Controller("/bare")
  class BareController {
    @Get("/no-mark") // 与 @Controller 前缀拼成 /bare/no-mark；无 @UseInterceptors——只被全局拦截器覆盖
    noMark() {
      order.push("handler");
      return { ok: true };
    }
  }

  @Module({ controllers: [BareController], providers: [AppendInterceptor] })
  class Root {}

  const app = Nest.create(Root, { globalInterceptors: [AppendInterceptor] });
  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/bare/no-mark`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.ok, true);
    assert.equal(body.intercepted, true); // 后置改写生效
    assert.deepEqual(order, ["global", "handler"]);
  });
});

test("命令式 useGlobalInterceptors：执行顺序 global → class → method → handler", async () => {
  const order: string[] = [];
  const Global = makeSpy("global", order);
  const Class = makeSpy("class", order);
  const Method = makeSpy("method", order);

  @Controller("/spy")
  @UseInterceptors(Class)
  class SpyController {
    @UseInterceptors(Method)
    @Get("/trace") // 与 @Controller 前缀拼成 /spy/trace（前缀会自动拼接，勿重复写）
    trace() {
      order.push("handler");
      return {};
    }
  }

  @Module({
    controllers: [SpyController],
    providers: [Global, Class, Method],
  })
  class SpyRoot {}

  const app = Nest.create(SpyRoot);
  app.useGlobalInterceptors(Global); // 命令式挂载，等价于 options.globalInterceptors
  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/spy/trace`);
    assert.equal(res.status, 200);
    // 洋葱前置段顺序 = 注册顺序：全局最外层先进入，类级次之，方法级最内
    assert.deepEqual(order, ["global", "class", "method", "handler"]);
  });
});

test("useGlobalInterceptors 时序防线：execute 之后调用 fail-fast", async () => {
  const Global = makeSpy("late", []);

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
    () => app.useGlobalInterceptors(Global),
    /listen\(\)\/execute\(\) 之前/,
  );
});
