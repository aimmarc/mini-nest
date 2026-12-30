/**
 * multi providers 全链路测试（对齐真 Nest 语义）：
 * - 同 token 多条 multi: true → 注入得声明序聚合数组（跨 value/factory/class 形态保序）
 * - useClass multi：实例化进数组、生命周期钩子逐实例跑且只跑一次、聚合数组跨消费方同一
 * - 混用 multi 与非 multi 同 token → 启动期 fail-fast（歧义注册）
 * - multi 聚合是模块局部语义：经 imports 跨模块注入别家的 multi 定义 → fail-fast 指引
 * - app.get(token) 得数组
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import { Injectable, Inject, Module, Nest } from "../libs/nest";

// ── 测试 1/5 模块：声明序聚合（value → factory → value）─────────────────

const MULTI_CFG = "MULTI_CFG";

@Injectable()
class OrderConsumer {
  constructor(@Inject(MULTI_CFG) public values: string[]) {}
}

@Module({
  providers: [
    OrderConsumer,
    { provide: MULTI_CFG, useValue: "v1", multi: true },
    { provide: MULTI_CFG, useFactory: () => "f2", multi: true },
    { provide: MULTI_CFG, useValue: "v3", multi: true },
  ],
})
class OrderModule {}

// ── 测试 2 模块：useClass multi + 钩子计数 + 跨消费方同一 ─────────────────

const STRATEGIES = "STRATEGIES";

@Injectable()
class StrategyA {
  static inits = 0;
  onModuleInit() {
    StrategyA.inits++;
  }
}

@Injectable()
class StrategyB {
  static inits = 0;
  onModuleInit() {
    StrategyB.inits++;
  }
}

@Injectable()
class ConsumerA {
  constructor(@Inject(STRATEGIES) public strategies: unknown[]) {}
}

@Injectable()
class ConsumerB {
  constructor(@Inject(STRATEGIES) public strategies: unknown[]) {}
}

@Module({
  providers: [
    ConsumerA,
    ConsumerB,
    { provide: STRATEGIES, useClass: StrategyA, multi: true },
    { provide: STRATEGIES, useClass: StrategyB, multi: true },
  ],
})
class StrategyModule {}

// ── 测试 3 模块：混用 multi 与非 multi（歧义注册）────────────────────────

const MIXED = "MIXED";

@Module({
  providers: [
    { provide: MIXED, useValue: 1, multi: true },
    { provide: MIXED, useValue: 2 }, // 忘了 multi → 启动即报
  ],
})
class MixedModule {}

// ── 测试 4 模块：跨模块注入别家 multi 定义（聚合不跨模块）─────────────────

const EXPORTED_MULTI = "EXPORTED_MULTI";

@Module({
  providers: [{ provide: EXPORTED_MULTI, useValue: "a", multi: true }],
  exports: [EXPORTED_MULTI],
})
class ExporterModule {}

@Injectable()
class CrossConsumer {
  constructor(@Inject(EXPORTED_MULTI) public values: unknown[]) {}
}

@Module({
  imports: [ExporterModule],
  providers: [CrossConsumer],
})
class CrossModule {}

test("multi providers：同 token 多条目按声明序聚合成数组注入", async () => {
  const nest = Nest.create(new Koa());
  await nest.execute(OrderModule);
  const values = nest.get(OrderConsumer).values as string[];
  assert.deepEqual(values, ["v1", "f2", "v3"]); // 跨 value/factory 形态保序
  assert.deepEqual(nest.get(MULTI_CFG), ["v1", "f2", "v3"]); // app.get 得数组
});

test("useClass multi：实例进数组、onModuleInit 逐实例只跑一次、跨消费方同一", async () => {
  const nest = Nest.create(new Koa());
  await nest.execute(StrategyModule);
  const a = nest.get(ConsumerA).strategies as unknown[];
  const b = nest.get(ConsumerB).strategies as unknown[];
  assert.equal(a.length, 2);
  assert.ok(a[0] instanceof StrategyA);
  assert.ok(a[1] instanceof StrategyB);
  assert.equal(a, b); // 聚合数组是容器里的同一份（单例语义）
  assert.equal(StrategyA.inits, 1); // 钩子逐实例跑且只跑一次（token 去重）
  assert.equal(StrategyB.inits, 1);
});

test("混用 multi 与非 multi 同 token：启动期 fail-fast（歧义注册）", async () => {
  const nest = Nest.create(new Koa());
  await assert.rejects(nest.execute(MixedModule), /混用/);
});

test("multi 聚合不跨模块：经 imports 注入别家 multi 定义 → fail-fast 指引", async () => {
  const nest = Nest.create(new Koa());
  await assert.rejects(nest.execute(CrossModule), /multi provider/);
});
