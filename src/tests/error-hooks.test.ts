/**
 * 进程级错误钩子测试：errorHooks: true 注册 uncaughtException /
 * unhandledRejection 处理器（once 语义）；默认关闭时不注册。
 * 不在测试进程内真的触发 uncaughtException（会杀掉测试运行器）——
 * 注册行为用 process.listenerCount 差值断言。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Controller, Get, Module, Nest } from "../libs/nest";

@Controller("/hooks")
class HookController {
  @Get("/hooks/ping")
  ping() {
    return { pong: true };
  }
}

@Module({ controllers: [HookController] })
class HookRoot {}

test("errorHooks: true：listen 后注册进程级处理器（once 语义）", async () => {
  const beforeUncaught = process.listenerCount("uncaughtException");
  const beforeRejection = process.listenerCount("unhandledRejection");

  const app = Nest.create(HookRoot, { errorHooks: true });
  const server = await app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));

  assert.equal(process.listenerCount("uncaughtException"), beforeUncaught + 1);
  assert.equal(process.listenerCount("unhandledRejection"), beforeRejection + 1);

  await new Promise((r) => server.close(r));
  await app.close();
});

test("errorHooks 缺省关闭：不注册（避免静默改变进程崩溃语义）", async () => {
  const beforeUncaught = process.listenerCount("uncaughtException");
  const beforeRejection = process.listenerCount("unhandledRejection");

  const app = Nest.create(HookRoot);
  const server = await app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));

  assert.equal(process.listenerCount("uncaughtException"), beforeUncaught);
  assert.equal(process.listenerCount("unhandledRejection"), beforeRejection);

  await new Promise((r) => server.close(r));
  await app.close();
});
