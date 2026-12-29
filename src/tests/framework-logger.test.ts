/**
 * 框架日志槽位（useLogger 换槽）与 app.get 逃生通道的自动化测试。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import { Nest, Module, Injectable, LoggerService, ConsoleLogger } from "../libs/nest";

/** 记录调用的 spy logger（结构满足 LoggerService 契约） */
function makeSpy() {
  const records: { method: string; data: unknown; context?: string }[] = [];
  const spy: LoggerService = {
    log: (d, c) => records.push({ method: "log", data: d, context: c }),
    debug: (d, c) => records.push({ method: "debug", data: d, context: c }),
    info: (d, c) => records.push({ method: "info", data: d, context: c }),
    warn: (d, c) => records.push({ method: "warn", data: d, context: c }),
    error: (d, c) => records.push({ method: "error", data: d, context: c }),
  };
  return { spy, records };
}

// ── 日志槽位 ───────────────────────────────────────────────────────────────

test("日志槽：useLogger 换槽后，execute 的装配日志走传入实现", async () => {
  @Injectable()
  class Svc {}
  @Module({ providers: [Svc], exports: [Svc] })
  class Root {}
  const app = new Koa();
  const nest = Nest.create(app);
  const { spy, records } = makeSpy();
  nest.useLogger(spy);
  await nest.execute(Root);
  const rec = records.find((r) => r.context === "nest.assemble");
  assert.ok(rec, "应有一条 context=nest.assemble 的装配日志");
  assert.equal(rec.method, "info");
  assert.ok((rec.data as any).modules >= 1);
});

test("日志槽：useLogger 不传/传空时保持现状（默认 ConsoleLogger 不被清掉）", async () => {
  const app = new Koa();
  const nest = Nest.create(app);
  assert.doesNotThrow(() => {
    nest.useLogger(undefined as any);
    nest.useLogger(null as any);
  });
  // 空槽兜底语义存在：execute 不因缺 logger 而炸
  @Module({ providers: [] })
  class Root {}
  await nest.execute(Root);
});

// ── app.get 逃生通道 ───────────────────────────────────────────────────────

test("app.get：命中 DI 单例且与构造注入同一实例；未知 token fail-fast 抛错", async () => {
  @Injectable()
  class Svc {}
  @Injectable()
  class Consumer {
    constructor(readonly svc: Svc) {}
  }
  @Module({ providers: [Svc, Consumer] })
  class Root {}
  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const svc = nest.get<Svc>(Svc);
  assert.ok(svc instanceof Svc);
  const consumer = nest.get<Consumer>(Consumer);
  assert.equal(consumer.svc, svc); // 单例同一：app.get 与构造注入不裂
  assert.equal(nest.get(Svc), svc); // get 多次返回同一实例
  assert.throws(() => nest.get("no-such-token"), /未在任何模块/);
});

// ── ConsoleLogger 契约 ────────────────────────────────────────────────────

test("ConsoleLogger：正常输出不抛；console 故障时降级不外抛（横切层契约）", () => {
  const logger = new ConsoleLogger();
  assert.doesNotThrow(() => {
    logger.log({ event: "boot" }, "nest.test");
    logger.debug("dbg");
    logger.warn("w");
    logger.error(new Error("boom"), "nest.test"); // Error 展平走 stack
  });
  // console 挂掉时也不许抛——日志系统故障绝不升级为业务故障
  const orig = console.log;
  console.log = () => {
    throw new Error("console broke");
  };
  try {
    assert.doesNotThrow(() => logger.log({ a: 1 }));
  } finally {
    console.log = orig;
  }
});
