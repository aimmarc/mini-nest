/**
 * token 解析五场景测试：同名依赖注入时「注入的是哪一个」。
 * - ①②③ 复用应用层演示模块（modules/token-scope）打真实 HTTP 端点验证
 * - ④⑤（fail-fast）应用起不来，只能以测试形式演示——重复非 multi / 混用
 *   都在启动期 execute() 的 prepareFactories 内抛出，经 listen() 冒泡
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Module, Nest } from "../libs/nest";
import { TokenScopeModule } from "../modules/token-scope/token-scope.module";

/** 启动测试应用（随机端口）并在断言后关闭 */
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

test("场景①：同名 token 注册在互不可见的两个模块——各用各的", async () => {
  const app = Nest.create(TokenScopeModule);
  await withServer(app, async (port) => {
    const alpha = await fetch(`http://localhost:${port}/tokens/alpha`);
    assert.equal(alpha.status, 200);
    const alphaBody: any = await alpha.json();
    assert.equal(alphaBody.config, "alpha 模块的配置"); // Alpha 控制器注入自家的

    const beta = await fetch(`http://localhost:${port}/tokens/beta`);
    assert.equal(beta.status, 200);
    const betaBody: any = await beta.json();
    assert.equal(betaBody.config, "beta 模块的配置"); // 同名字符串 token，另一家的值
  });
});

test("场景②：自有 providers 优先于 import 来的同名 token", async () => {
  const app = Nest.create(TokenScopeModule);
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/tokens/own-first`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    // OwnFirstModule 既 import 了 SharedFlagModule 又自有同名注册——自有赢
    assert.equal(body.flag, "OwnFirstModule 本地的 flag（自有优先命中）");
  });
});

test("场景③：两个 import 模块都导出同名 token——名册首个命中", async () => {
  const app = Nest.create(TokenScopeModule);
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/tokens/first-export`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    // imports [Left, Right] 声明序 = 名册展开序，.find() 首个命中 Left
    assert.equal(body.source, "来自 LeftModule（名册首个命中）");
  });
});

test("附：multi 聚合——同 token 两条 multi 定义按声明序注入得数组", async () => {
  const app = Nest.create(TokenScopeModule);
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/tokens/strategies`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.deepEqual(body.strategies, [
      "value 策略 A（声明序第 1）",
      "value 策略 B（声明序第 2）",
    ]);
  });
});

test("场景④：同模块重复注册非 multi 同 token——启动期 fail-fast", async () => {
  @Module({
    providers: [
      { provide: "DUP", useValue: "第一条" },
      { provide: "DUP", useValue: "第二条" }, // 注入目标不唯一 → 歧义注册
    ],
  })
  class DuplicateModule {}

  const app = Nest.create(DuplicateModule);
  await assert.rejects(
    () => app.listen(0),
    /重复注册了 2 条非 multi 定义/,
  );
});

test("场景⑤：multi 与非 multi 混用——启动期 fail-fast", async () => {
  @Module({
    providers: [
      { provide: "MIXED", useValue: "非 multi", },
      { provide: "MIXED", useValue: "multi 条目", multi: true },
    ],
  })
  class MixedModule {}

  const app = Nest.create(MixedModule);
  await assert.rejects(() => app.listen(0), /混用了 multi 与非 multi 定义/);
});
