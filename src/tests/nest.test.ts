/**
 * mini-nest 框架自动化测试：模块隔离 / 单例归属 / 铁律校验 / 防环 / 路由行为。
 * 运行：npm test（构建后 node --test dist/tests/）
 *
 * 注意：每个用例在回调内部定义独立的类集合 —— 一是天然隔离静态状态，
 * 二是带装饰器的类 tsc 才会 emit design:paramtypes（被解析依赖的类必须标记）。
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import {
  Nest,
  Module,
  Global,
  Injectable,
  Inject,
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  CanActivate,
  ExecutionContext,
  HttpError,
  METADATA_KEYS,
  OnModuleInit,
  OnModuleDestroy,
  OnApplicationBootstrap,
  UseFilters,
  UseInterceptors,
  MiniNestInterceptor,
  Catch,
} from "../libs/nest";
import { IsInt, IsNotEmpty, IsOptional, IsString, Min, ValidateIf } from "class-validator";
import { Type } from "class-transformer";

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

// ── 单例归属与顺序无关性 ────────────────────────────────────────────────────

test("global 豁免方当根：不 import 也能注入，且单例归属声明方", async () => {
  @Injectable()
  class SharedService {}
  @Module({ providers: [SharedService], exports: [SharedService] })
  @Global()
  class GModule {}
  @Injectable()
  class Consumer {
    constructor(readonly shared: SharedService) {}
  }
  @Controller
  class Ctrl {
    constructor(readonly consumer: Consumer) {}
  }
  @Module({ providers: [Consumer], controllers: [Ctrl] })
  class FreeModule {} // 豁免方：不 import GModule
  @Module({ imports: [GModule, FreeModule] })
  class Root {} // GModule 挂图上被发现；FreeModule 是纯豁免方

  const app = new Koa();
  const nest = Nest.create(app);
  await assert.doesNotReject(() => nest.execute(Root));

  const [first] = nest.resolveDependencies(Consumer, FreeModule);
  const [second] = nest.resolveDependencies(Consumer, FreeModule);
  assert.ok(first instanceof SharedService);
  assert.equal(first, second); // 单例：两次解析同一实例（缓存在 GModule 容器）
});

test("global import 方当根：豁免方（不在图上也可解析）共享单例", async () => {
  @Injectable()
  class SharedService {}
  @Module({ providers: [SharedService], exports: [SharedService] })
  @Global()
  class GModule {}
  @Injectable()
  class Consumer {
    constructor(readonly shared: SharedService) {}
  }
  @Module({ imports: [GModule] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [a] = nest.resolveDependencies(Consumer, Root);
  const [b] = nest.resolveDependencies(Consumer, GModule); // 换个语境解析同一依赖
  assert.equal(a, b);
});

// ── 启动期铁律校验（fail-fast）─────────────────────────────────────────────

test("铁律①：export 未登记 provider 的类，启动即报", async () => {
  class GhostService {}
  @Module({ exports: [GhostService] })
  class BadModule {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(BadModule),
    /不在自身 providers 中/,
  );
});

test("铁律②：re-export 未 import 的模块，启动即报", async () => {
  @Injectable()
  class SomeService {}
  @Module({ providers: [SomeService], exports: [SomeService] })
  class CModule {}
  @Module({ exports: [CModule] }) // 没 import CModule 却转发它
  class BadForwarder {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(BadForwarder),
    /不在自身 imports 中/,
  );
});

test("空模块 @Module({}) 是合法的 imports 成员（module 标记无条件打）", async () => {
  @Module({})
  class EmptyModule {}
  @Module({ imports: [EmptyModule] })
  class Root {}

  const app = new Koa();
  await assert.doesNotReject(() => Nest.create(app).execute(Root));
});

// ── 可见性白名单与防环 ─────────────────────────────────────────────────────

test("白名单拦截：未导出的内部 provider 注入被拒", async () => {
  @Injectable()
  class Secret {}
  @Injectable()
  class Public {}
  @Module({ providers: [Secret, Public], exports: [Public] })
  class WithSecret {}
  @Module({ imports: [WithSecret] })
  class ConsumerModule {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(ConsumerModule);

  @Injectable()
  class SecretConsumer {
    constructor(readonly s: Secret) {}
  }
  assert.throws(
    () => nest.resolveDependencies(SecretConsumer, ConsumerModule),
    /必须包含 Secret/,
  );
});

test("exports 互转发防环：不栈溢出（visited 截断）", async () => {
  @Module({})
  class M1 {}
  @Module({})
  class M2 {}
  // 装饰器语法无法表达互引用（装饰期类绑定尚未初始化），手动构造互转发元数据；
  // 两侧均满足铁律（转发的模块 ∈ 自身 imports），启动通过，环由 expandExports 截断
  Reflect.defineMetadata(METADATA_KEYS.imports, [M2], M1);
  Reflect.defineMetadata(METADATA_KEYS.exports, [M2], M1);
  Reflect.defineMetadata(METADATA_KEYS.imports, [M1], M2);
  Reflect.defineMetadata(METADATA_KEYS.exports, [M1], M2);

  const app = new Koa();
  await assert.doesNotReject(() => Nest.create(app).execute(M1));
});

// ── HTTP 行为：前缀拼接 / async handler / 错误兜底 ─────────────────────────

test("@Controller 前缀与路由拼接为完整路径", async () => {
  const app = new Koa();
  @Controller("/api/v1")
  class PingController {
    @Get("/ping")
    ping() {
      return { ok: 1 };
    }
  }
  @Module({ controllers: [PingController] })
  class Root {}
  await Nest.create(app).execute(Root);

  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/ping`);
    assert.deepEqual(await res.json(), { ok: 1 });
  });
});

test("async handler 返回值正确写入响应体", async () => {
  const app = new Koa();
  @Controller
  class SlowController {
    @Get("/slow")
    async slow() {
      await new Promise((r) => setTimeout(r, 10));
      return { ok: 2 };
    }
  }
  @Module({ controllers: [SlowController] })
  class Root {}
  await Nest.create(app).execute(Root);

  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/slow`);
    assert.deepEqual(await res.json(), { ok: 2 });
  });
});

test("handler 抛错统一兜底为 500 JSON", async () => {
  const app = new Koa();
  @Controller
  class BoomController {
    @Get("/boom")
    boom() {
      throw new Error("炸了");
    }
  }
  @Module({ controllers: [BoomController] })
  class Root {}
  await Nest.create(app).execute(Root);

  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/boom`);
    assert.equal(res.status, 500);
    const body = (await res.json()) as { code: number; message: string };
    assert.equal(body.code, 500);
    assert.match(body.message, /炸了/);
  });
});

// ── re-export 转发链 ───────────────────────────────────────────────────────

test("re-export 一跳转发：C 经 B 转发的 provider 可注入、归属 C、单例不裂", async () => {
  @Injectable()
  class CService {}
  @Module({ providers: [CService], exports: [CService] })
  class C {}
  @Module({ imports: [C], exports: [C] })
  class B {}
  @Module({ imports: [B] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  @Injectable()
  class CConsumer {
    constructor(readonly s: CService) {}
  }
  const [first] = nest.resolveDependencies(CConsumer, Root);
  assert.ok(first instanceof CService);
  const [again] = nest.resolveDependencies(CConsumer, Root);
  assert.equal(first, again); // 单例归属 C 的容器，不随解析次数裂开
});

// ── useValue 常量注入（@Inject 显式 token）─────────────────────────────────

test("useValue：多个 @Inject 参数按 token 对号入座、互不覆盖", async () => {
  @Injectable()
  class ConfigConsumer {
    constructor(
      @Inject("HOST") readonly host: string,
      @Inject("PORT") readonly port: number,
    ) {}
  }
  @Module({
    providers: [
      ConfigConsumer,
      { provide: "HOST", useValue: "localhost" },
      { provide: "PORT", useValue: 3000 },
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  // resolveDependencies 返回的是构造器参数数组（不是实例），按下标取值
  const args = nest.resolveDependencies(ConfigConsumer, Root);
  assert.equal(args[0], "localhost");
  assert.equal(args[1], 3000);
});

test("useValue：token 未注册时启动解析即报（不静默注入 undefined）", async () => {
  @Injectable()
  class MissingConsumer {
    constructor(@Inject("MISSING") readonly x: string) {}
  }
  @Module({ providers: [MissingConsumer] }) // 没有 MISSING 的 useValue 定义
  class Root {}

  // 生命周期阶段强制实例化所有 provider（对齐 Nest 急切模型）：
  // 接线错误不再惰性等待手动 resolve 才暴露，启动即 fail-fast
  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /token "MISSING" 未在 Root 的可见范围内注册/,
  );
});

test("useValue：Symbol token 同样可注入", async () => {
  const SECRET = Symbol("SECRET");
  @Injectable()
  class SecretConsumer {
    constructor(@Inject(SECRET) readonly secret: string) {}
  }
  @Module({
    providers: [SecretConsumer, { provide: SECRET, useValue: "s3cr3t" }],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [secret] = nest.resolveDependencies(SecretConsumer, Root);
  assert.equal(secret, "s3cr3t");
});

// ── useFactory 异步注入（启动期全图预解析）─────────────────────────────────

test("useFactory：异步 factory 启动期预解析，构造器拿到解析完的值", async () => {
  @Injectable()
  class RedisConsumer {
    constructor(@Inject("REDIS") readonly client: string) {}
  }
  let factoryCalls = 0;
  @Module({
    providers: [
      RedisConsumer,
      {
        provide: "REDIS",
        useFactory: async () => {
          factoryCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return "connected";
        },
      },
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [client] = nest.resolveDependencies(RedisConsumer, Root);
  assert.equal(client, "connected"); // 最终值而非 Promise
  assert.equal(factoryCalls, 1); // 单例：factory 只在启动期执行一次
});

test("useFactory：子模块的异步 factory 同样被全图预解析", async () => {
  @Injectable()
  class SubConsumer {
    constructor(@Inject("SUB_TOKEN") readonly value: number) {}
  }
  @Module({
    providers: [
      SubConsumer,
      { provide: "SUB_TOKEN", useFactory: async () => 42 },
    ],
  })
  class SubModule {}
  @Module({ imports: [SubModule] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [value] = nest.resolveDependencies(SubConsumer, SubModule);
  assert.equal(value, 42);
});

test("useFactory：factory 抛错时启动期即报（带模块与 token 语境）", async () => {
  @Module({
    providers: [
      {
        provide: "BAD",
        useFactory: async () => {
          throw new Error("连接超时");
        },
      },
    ],
  })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /token "BAD" 启动期解析失败：连接超时/,
  );
});

test("useFactory：inject 指向 useValue，factory 拿到常量终值", async () => {
  @Injectable()
  class DbConsumer {
    constructor(@Inject("DB") readonly db: string) {}
  }
  @Module({
    providers: [
      DbConsumer,
      { provide: "DB_OPTIONS", useValue: { host: "127.0.0.1", port: 5432 } },
      {
        provide: "DB",
        inject: ["DB_OPTIONS"],
        useFactory: (options: { host: string; port: number }) =>
          `db@${options.host}:${options.port}`,
      },
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [db] = nest.resolveDependencies(DbConsumer, Root);
  assert.equal(db, "db@127.0.0.1:5432"); // inject 的 useValue 已按位置传入
});

test("useFactory：inject 指向另一个异步 factory（真嵌套），依赖先落地", async () => {
  @Injectable()
  class ApiConsumer {
    constructor(@Inject("API") readonly api: string) {}
  }
  let connCalls = 0;
  @Module({
    providers: [
      ApiConsumer,
      {
        provide: "CONN",
        useFactory: async () => {
          connCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return "conn-ok";
        },
      },
      {
        provide: "API",
        inject: ["CONN"],
        useFactory: async (conn: string) => `api(${conn})`,
      },
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [api] = nest.resolveDependencies(ApiConsumer, Root);
  assert.equal(api, "api(conn-ok)"); // 拿到的是 B 落地后的值，不是 Promise
  assert.equal(connCalls, 1); // 被嵌套的 factory 也只执行一次（单例）
});

test("useFactory：factory 间循环依赖，启动期报错", async () => {
  @Module({
    providers: [
      { provide: "A", inject: ["B"], useFactory: (b: any) => b },
      { provide: "B", inject: ["A"], useFactory: (a: any) => a },
    ],
  })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /token 循环依赖: A → B → A/,
  );
});

test("useFactory：inject 指向未注册 token，启动期报错", async () => {
  @Module({
    providers: [
      { provide: "A", inject: ["GHOST"], useFactory: (g: any) => g },
    ],
  })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /token "GHOST" 未在 Root 的可见范围内注册/,
  );
});

test("useClass：token 指向实现类，注入的是实例化后的对象", async () => {
  @Injectable()
  class ConsoleLogger {
    readonly tag = "console";
  }
  @Injectable()
  class Service {
    constructor(@Inject("LOGGER") readonly logger: ConsoleLogger) {}
  }
  @Module({
    providers: [Service, { provide: "LOGGER", useClass: ConsoleLogger }],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [logger] = nest.resolveDependencies(Service, Root);
  assert.ok(logger instanceof ConsoleLogger); // 是实例，不是定义本身
  assert.equal(logger.tag, "console");

  // 单例：同一 token 再次解析返回同一实例
  const [again] = nest.resolveDependencies(Service, Root);
  assert.equal(logger, again);
});

// ── useExisting 别名转发（共享同一份值，不新建实例）────────────────────────

test("useExisting：类别名与直接注入拿到同一个实例（单例不裂）", async () => {
  @Injectable()
  class RealLogger {
    readonly serial = Math.random();
  }
  @Injectable()
  class AliasConsumer {
    constructor(
      readonly direct: RealLogger,
      @Inject("LOGGER") readonly viaAlias: RealLogger,
    ) {}
  }
  @Module({
    providers: [RealLogger, { provide: "LOGGER", useExisting: RealLogger }],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [direct, viaAlias] = nest.resolveDependencies(AliasConsumer, Root);
  assert.strictEqual(direct, viaAlias); // 同一实例，而非重建
});

test("useExisting：指向 useValue / useFactory 均取到终值", async () => {
  @Injectable()
  class Consumer {
    constructor(
      @Inject("CFG") readonly cfg: string,
      @Inject("CLIENT") readonly client: string,
    ) {}
  }
  @Module({
    providers: [
      { provide: "CFG_ORIGIN", useValue: "app-config" },
      { provide: "CFG", useExisting: "CFG_ORIGIN" },
      {
        provide: "CLIENT_ORIGIN",
        useFactory: async () => "connected",
      },
      { provide: "CLIENT", useExisting: "CLIENT_ORIGIN" },
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [cfg, client] = nest.resolveDependencies(Consumer, Root);
  assert.equal(cfg, "app-config");
  assert.equal(client, "connected");
});

test("useExisting：别名成环启动期报错（共享 chain 跨别名检测）", async () => {
  @Module({
    providers: [
      { provide: "A", useExisting: "B" },
      { provide: "B", useExisting: "A" },
    ],
  })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /token 循环依赖: A → B → A/,
  );
});

// ── token 跨模块转发（exports 放宽为 Exportable 后）─────────────────────────

test("token 跨模块转发：imports 模块导出的 token 可注入（值归属声明方）", async () => {
  @Module({
    providers: [{ provide: "LEVEL", useValue: "debug" }],
    exports: ["LEVEL"],
  })
  class ProviderModule {}

  @Injectable()
  class Consumer {
    constructor(@Inject("LEVEL") readonly level: string) {}
  }

  @Module({ imports: [ProviderModule] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [level] = nest.resolveDependencies(Consumer, Root);
  assert.equal(level, "debug");
});

test("token 跨模块转发：@Global 模块导出的 token 免 imports 全局可注入", async () => {
  @Global()
  @Module({
    providers: [{ provide: "G_TOKEN", useValue: "g" }],
    exports: ["G_TOKEN"],
  })
  class GlobalProviderModule {}

  @Injectable()
  class Consumer {
    constructor(@Inject("G_TOKEN") readonly token: string) {}
  }

  // global 豁免消费方 imports，但不豁免自身注册：G 模块必须可达（在图上）
  @Module({ imports: [GlobalProviderModule] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [token] = nest.resolveDependencies(Consumer, Root);
  assert.equal(token, "g");
});

test("token 跨模块转发：两个消费模块共享声明方容器的同一份值（factory 只执行一次）", async () => {
  let calls = 0;

  @Module({
    providers: [
      {
        provide: "SHARED",
        useFactory: () => {
          calls++;
          return "singleton-value";
        },
      },
    ],
    exports: ["SHARED"],
  })
  class ProviderModule {}

  @Injectable()
  class ConsumerA {
    constructor(@Inject("SHARED") readonly v: string) {}
  }
  @Injectable()
  class ConsumerB {
    constructor(@Inject("SHARED") readonly v: string) {}
  }

  @Module({ imports: [ProviderModule] })
  class ModuleA {}
  @Module({ imports: [ProviderModule] })
  class ModuleB {}

  @Module({ imports: [ModuleA, ModuleB] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [a] = nest.resolveDependencies(ConsumerA, ModuleA);
  const [b] = nest.resolveDependencies(ConsumerB, ModuleB);
  assert.equal(a, "singleton-value");
  assert.strictEqual(a, b); // 同一份值：单例归属声明方，不裂
  assert.equal(calls, 1); // factory 只执行一次
});

test("铁律①扩展：导出未登记的 token，启动即报", async () => {
  @Module({ providers: [], exports: ["GHOST"] })
  class BadModule {}

  @Module({ imports: [BadModule] })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /BadModule 导出了 token "GHOST"，但它不在自身 providers 中/,
  );
});

// ── 类作 token（类只当键用，本身不被实例化）─────────────────────────────────

test("类作 token：类形态导出 + 跨模块 @Inject 可注入", async () => {
  class ConfigToken {}

  @Module({
    providers: [{ provide: ConfigToken, useValue: "v" }],
    exports: [ConfigToken], // 类形态导出：走铁律① 的类条目分支
  })
  class ProviderModule {}

  @Injectable()
  class Consumer {
    constructor(@Inject(ConfigToken) readonly v: string) {}
  }

  @Module({ imports: [ProviderModule], providers: [Consumer] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [v] = nest.resolveDependencies(Consumer, Root);
  assert.equal(v, "v");
});

test("类作 token：定义四形态的 provide 均可为类，@Inject 全链路可注入", async () => {
  class VToken {}
  class FToken {}
  class CToken {}
  class Impl {}
  class EToken {}
  class Origin {}
  class Target {}

  @Module({
    providers: [
      { provide: VToken, useValue: "val" },
      { provide: FToken, useFactory: () => "factory" },
      { provide: CToken, useClass: Impl },
      { provide: Origin, useValue: "origin" },
      { provide: EToken, useExisting: Origin },
    ],
    exports: [VToken, FToken, CToken, EToken],
  })
  class ProviderModule {}

  @Injectable()
  class Consumer {
    constructor(
      @Inject(VToken) readonly v: any,
      @Inject(FToken) readonly f: any,
      @Inject(CToken) readonly c: any,
      @Inject(EToken) readonly e: any,
    ) {}
  }

  @Module({ imports: [ProviderModule], providers: [Consumer] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [v, f, c, e] = nest.resolveDependencies(Consumer, Root);
  assert.equal(v, "val");
  assert.equal(f, "factory");
  assert.ok(c instanceof Impl); // useClass：值是实现类实例
  assert.equal(e, "origin"); // useExisting：与目标共享同一份值
});

test("类作 token：paramtype 即 token（无 @Inject）同模块直查", async () => {
  class ConfigToken {}

  @Injectable()
  class Consumer {
    constructor(readonly cfg: ConfigToken) {} // 参数类型即 token，无 @Inject
  }

  @Module({
    providers: [Consumer, { provide: ConfigToken, useValue: "typed" }],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [cfg] = nest.resolveDependencies(Consumer, Root);
  assert.equal(cfg, "typed");
});

test("类作 token：useExisting 指向类 token（定义条目 provide）共享同一份值", async () => {
  class Origin {}
  class Alias {}

  @Module({
    providers: [
      { provide: Origin, useValue: "origin-value" },
      { provide: Alias, useExisting: Origin }, // 目标是类形态的 token
    ],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const container = ((nest as any).resolver as any).moduleContainers.get(Root);
  assert.equal(container.get(Alias), "origin-value");
  assert.strictEqual(container.get(Alias), container.get(Origin));
});

test("铁律①回归：导出未登记的类（类形态），启动即报", async () => {
  class Ghost {}
  @Module({ providers: [], exports: [Ghost] })
  class BadModule {}

  @Module({ imports: [BadModule] })
  class Root {}

  const app = new Koa();
  await assert.rejects(
    () => Nest.create(app).execute(Root),
    /BadModule 导出了 Ghost，但它不在自身 providers 中/,
  );
});

// ── AOP：守卫（启动期 DI 解析 + 请求期短路织入）────────────────────────────

test("guard：class 守卫走 DI 链路（依赖注入 + 单例复用），放行后 handler 执行", async () => {
  const GUARD_DEP = "GUARD_DEP";
  const seen: string[] = [];
  let handlerRan = 0;

  @Injectable()
  class AllowGuard implements CanActivate {
    constructor(@Inject(GUARD_DEP) readonly dep: string) {}
    canActivate(context: ExecutionContext) {
      seen.push(`${this.dep}:${context.handler}`);
      return true;
    }
  }

  @Injectable()
  class Ctrl {
    @UseGuards(AllowGuard)
    @Get("/locked")
    locked() {
      handlerRan++;
      return { ok: true };
    }
  }

  @Module({
    providers: [Ctrl, AllowGuard, { provide: GUARD_DEP, useValue: "dep-value" }],
    controllers: [Ctrl],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  // DI 链路：守卫经 resolveClassInstance 解析——依赖注入成功、模块容器单例
  const [e1] = nest.registerRoutes([Ctrl], Root);
  const [e2] = nest.registerRoutes([Ctrl], Root);
  assert.ok(e1.guards[0] instanceof AllowGuard);
  assert.equal((e1.guards[0] as AllowGuard).dep, "dep-value");
  assert.strictEqual(e1.guards[0], e2.guards[0]);

  // 请求期：守卫跑在 handler 之前，放行后正常返回
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/locked`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
  assert.deepEqual(seen, ["dep-value:locked"]);
  assert.equal(handlerRan, 1);
});

test("guard：拒绝短路返回 403（后续守卫与 handler 均不执行）+ 实例形态守卫", async () => {
  let handlerRan = 0;

  @Injectable()
  class DenyGuard implements CanActivate {
    canActivate() {
      return false;
    }
  }

  // 实例形态：直接传入现成实例（DI 依赖不解析，适合带配置参数的场景）
  @Injectable()
  class PingGuard implements CanActivate {
    ran = 0;
    canActivate() {
      this.ran++;
      return true;
    }
  }
  const ping = new PingGuard();

  @Injectable()
  class Ctrl {
    // 单装饰器多守卫：书写顺序即执行顺序（Deny 在前）
    @UseGuards(DenyGuard, ping)
    @Get("/locked")
    locked() {
      handlerRan++;
      return {};
    }
  }

  @Module({ providers: [Ctrl, DenyGuard], controllers: [Ctrl] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const [entry] = nest.registerRoutes([Ctrl], Root);
  assert.equal(entry.guards.length, 2); // class 与实例混排合并
  assert.ok(entry.guards[1] === ping); // 实例形态原样使用

  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/locked`);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { code: 403, message: "禁止访问" });
  });
  assert.equal(ping.ran, 0); // 短路：Deny 之后的守卫没跑
  assert.equal(handlerRan, 0); // handler 没执行
});

test("guard：类级与方法级叠加，类级在前方法级在后；类级须登记 providers", async () => {
  const order: string[] = [];

  @Injectable()
  class ClassGuard implements CanActivate {
    canActivate() {
      order.push("class");
      return true;
    }
  }
  @Injectable()
  class MethodGuard implements CanActivate {
    canActivate() {
      order.push("method");
      return true;
    }
  }

  @Injectable()
  class Ctrl {
    @UseGuards(MethodGuard)
    @Get("/pass")
    pass() {
      return { ok: true };
    }
  }

  @Controller("/admin") // 加前缀避免与 Ctrl 的 /pass 路由撞车（分发命中第一条）
  @UseGuards(ClassGuard)
  class GuardedCtrl {
    @Get("/pass")
    pass() {
      return { ok: true };
    }
  }

  @Module({
    providers: [Ctrl, GuardedCtrl, ClassGuard, MethodGuard],
    controllers: [Ctrl, GuardedCtrl],
  })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  const entries = nest.registerRoutes([Ctrl, GuardedCtrl], Root);
  assert.equal(entries[0].guards.length, 1); // 仅方法级
  assert.equal(entries[1].guards.length, 1); // 仅类级

  await withServer(app, async (port) => {
    await fetch(`http://localhost:${port}/pass`);
    await fetch(`http://localhost:${port}/admin/pass`);
  });
  assert.deepEqual(order, ["method", "class"]);
});

// ── 请求体校验（validateBody：ArgMeta 定位 body 位 + plainToInstance + 400 抛出）──

test("body 校验：DTO 字段非法 → 400，提示聚合各 constraints 文案", async () => {
  class LoginDto {
    @IsNotEmpty({ message: "phoneNumber 不能为空" })
    @IsString()
    phoneNumber!: string;
  }

  @Controller("/v")
  class ValidatedCtrl {
    @Post("/login")
    login(@Body() body: LoginDto) {
      return { ok: true };
    }
  }
  @Module({ controllers: [ValidatedCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/v/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: "" }),
    });
    assert.equal(res.status, 400);
    const json: any = await res.json();
    assert.equal(json.code, 400);
    assert.match(json.message, /phoneNumber 不能为空/);
  });
});

test("body 校验：合法 body → 200 放行（@ValidateIf 二选一语义）", async () => {
  class LoginDto {
    @IsNotEmpty()
    @IsString()
    phoneNumber!: string;
    @ValidateIf((o: LoginDto) => !o.validCode)
    @IsString()
    @IsNotEmpty()
    password?: string;
    @ValidateIf((o: LoginDto) => !o.password)
    @IsString()
    @IsNotEmpty()
    validCode?: string;
  }

  @Controller("/v")
  class ValidatedCtrl {
    @Post("/login")
    login(@Body() body: LoginDto) {
      return { ok: true };
    }
  }
  @Module({ controllers: [ValidatedCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    // password / validCode 二选一：只给 validCode 应放行
    const res = await fetch(`http://localhost:${port}/v/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: "13800138000", validCode: "8888" }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

test("body 校验：password 与 validCode 双缺 → 400", async () => {
  class LoginDto {
    @IsNotEmpty()
    @IsString()
    phoneNumber!: string;
    @ValidateIf((o: LoginDto) => !o.validCode)
    @IsString()
    @IsNotEmpty()
    password?: string;
    @ValidateIf((o: LoginDto) => !o.password)
    @IsString()
    @IsNotEmpty()
    validCode?: string;
  }

  @Controller("/v")
  class ValidatedCtrl {
    @Post("/login")
    login(@Body() body: LoginDto) {
      return { ok: true };
    }
  }
  @Module({ controllers: [ValidatedCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/v/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: "13800138000" }),
    });
    assert.equal(res.status, 400);
    const json: any = await res.json();
    // 两个字段的双缺都会报，文案聚合后同时出现
    assert.match(json.message, /password/);
    assert.match(json.message, /validCode/);
  });
});

test("参数装饰器无 key 形态：@Param() / @Query() 取整体对象（对齐 Nest）", async () => {
  @Controller("/a")
  class AllArgsCtrl {
    @Get("/items/:cat/:id")
    items(
      @Param() params: Record<string, string>,
      @Query() query: Record<string, string>,
    ) {
      return { params, query };
    }
  }
  @Module({ controllers: [AllArgsCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    const res = await fetch(
      `http://localhost:${port}/a/items/books/42?page=2&tag=x`,
    );
    assert.equal(res.status, 200);
    const json: any = await res.json();
    assert.deepEqual(json.params, { cat: "books", id: "42" });
    assert.deepEqual(json.query, { page: "2", tag: "x" });
  });
});

test("参数统一校验：QueryDto @Type 转换生效，ParamDto 拦截非法路径参数", async () => {
  class PageDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number;
  }
  class ParamDto {
    @Type(() => Number)
    @IsInt()
    id!: number;
  }

  @Controller("/m")
  class MergedCtrl {
    @Get("/items/:id")
    items(@Param() p: ParamDto, @Query() q: PageDto) {
      return { ok: true };
    }
  }
  @Module({ controllers: [MergedCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    // 合法：param "3" 转 3 通过，query 缺 page 走 @IsOptional 放行
    const ok = await fetch(`http://localhost:${port}/m/items/3`);
    assert.equal(ok.status, 200);

    // param 非法："abc" 转 Number 后 NaN，@IsInt 拦截 → 400
    const badParam = await fetch(`http://localhost:${port}/m/items/abc`);
    assert.equal(badParam.status, 400);
    const badParamJson: any = await badParam.json();
    assert.match(badParamJson.message, /id/);

    // query 非法：page=0 转 0 后 @Min(1) 拦截 → 400
    const badQuery = await fetch(`http://localhost:${port}/m/items/3?page=0`);
    assert.equal(badQuery.status, 400);
    const badQueryJson: any = await badQuery.json();
    assert.match(badQueryJson.message, /page/);
  });
});

// ── 参数级管道（转换先于校验：resolveArg → applyPipes → validateArgs）──

test("参数级 pipe：keyed 位转换生效 handler 收到 number，非法输入 400", async () => {
  class ToNumPipe {
    transform(v: any) {
      const n = Number(v);
      if (Number.isNaN(n)) throw new HttpError(400, `非法数字：${v}`);
      return n;
    }
  }

  @Controller("/pv")
  class PipeCtrl {
    @Get("/item")
    item(@Query("id", new ToNumPipe()) id: number) {
      return { type: typeof id, id };
    }
  }
  @Module({ controllers: [PipeCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    // 合法："2" 经管道转 2，handler 收到 number
    const ok = await fetch(`http://localhost:${port}/pv/item?id=2`);
    assert.equal(ok.status, 200);
    const okJson: any = await ok.json();
    assert.equal(okJson.type, "number");
    assert.equal(okJson.id, 2);

    // 非法："abc" 管道抛 HttpError(400)，落分发循环 catch
    const bad = await fetch(`http://localhost:${port}/pv/item?id=abc`);
    assert.equal(bad.status, 400);
    const badJson: any = await bad.json();
    assert.match(badJson.message, /非法数字/);
  });
});

test("转换先于校验：无 key DTO 位的管道先跑，校验基于转换后的值", async () => {
  class PageDto {
    @IsInt()
    @Min(1)
    page!: number;
  }
  // 整体归一管道：把 query 里的 page 字符串转 number（等价于 DTO @Type 的职责）
  class NormalizePipe {
    transform(q: any) {
      return { ...q, page: Number(q.page) };
    }
  }

  @Controller("/pv")
  class PipeValidCtrl {
    @Get("/list")
    list(@Query(new NormalizePipe()) q: PageDto) {
      return { ok: true, page: q.page };
    }
  }
  @Module({ controllers: [PipeValidCtrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    // page=3 原始值是 "3"（string），若校验先于管道会误拦；
    // 实际顺序管道先转 3 → @IsInt 通过 → 200，证明校验吃的是转换后的值
    const ok = await fetch(`http://localhost:${port}/pv/list?page=3`);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ok: true, page: 3 });

    // 转换后仍非法（NaN）：校验照样拦 → 400，证明校验没有因为管道而被跳过
    const bad = await fetch(`http://localhost:${port}/pv/list?page=abc`);
    assert.equal(bad.status, 400);
    const badJson: any = await bad.json();
    assert.match(badJson.message, /page/);
  });
});

// ── 应用生命周期钩子 ────────────────────────────────────────────────────────

test("生命周期：onModuleInit 按模块图序触发，close 逆序触发 destroy 序列", async () => {
  const events: string[] = [];

  @Injectable()
  class A implements OnModuleInit, OnModuleDestroy {
    async onModuleInit() {
      events.push("init:A");
    }
    onModuleDestroy() {
      events.push("destroy:A");
    }
  }
  @Injectable()
  class B implements OnModuleInit, OnModuleDestroy {
    async onModuleInit() {
      events.push("init:B");
    }
    onModuleDestroy() {
      events.push("destroy:B");
    }
  }
  @Module({ providers: [A, B] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);
  assert.deepEqual(events, ["init:A", "init:B"]); // 启动序：扫描图深度序 / provider 登记序

  await nest.close();
  assert.deepEqual(events, ["init:A", "init:B", "destroy:B", "destroy:A"]); // 终止序：启动的镜像
});

test("生命周期：onApplicationBootstrap 在全部 onModuleInit 之后触发", async () => {
  const events: string[] = [];

  @Injectable()
  class SlowService implements OnModuleInit {
    async onModuleInit() {
      events.push("init");
    }
  }
  @Injectable()
  class ReadyService implements OnApplicationBootstrap {
    onApplicationBootstrap() {
      events.push("bootstrap");
    }
  }
  @Module({ providers: [SlowService, ReadyService] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  assert.deepEqual(events, ["init", "bootstrap"]); // 就绪钩子晚于全部模块 init
});

test("生命周期：无人注入的 provider 也被强制实例化以触发钩子", async () => {
  let initialized = false;

  @Injectable()
  class Lonely implements OnModuleInit {
    onModuleInit() {
      initialized = true; // 容器惰性：若不强制物化，这里永远不会跑
    }
  }
  @Module({ providers: [Lonely] }) // 没有任何 controller / provider 注入它
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  assert.ok(initialized);
});

test("应用形态：Nest.create(根模块) 内部建底座，listen 完成装配与监听", async () => {
  @Injectable()
  class Svc {
    hello() {
      return { hi: "hi" };
    }
  }
  @Controller
  class Ctrl {
    constructor(private readonly svc: Svc) {}
    @Get("/hi")
    hi() {
      return this.svc.hello();
    }
  }
  @Module({ providers: [Svc], controllers: [Ctrl] })
  class Root {}

  const app = Nest.create(Root); // 不传 Koa：底座由框架内部创建
  const server = await app.listen(0); // 装配 + 生命周期 + 监听一步到位
  const port = (server.address() as any).port as number;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/hi`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { hi: "hi" });
  } finally {
    await app.close();
  }

  await assert.rejects(() => app.listen(0), /listen 已调用/); // 防重复监听
});

// ── 异常过滤器（exception filters）─────────────────────────────────────────

class UserNotFoundError extends Error {
  constructor(readonly userId: number) {
    super(`用户 ${userId} 不存在`);
  }
}

test("filter：方法级专项 filter 把领域异常翻译成响应（instanceof 匹配）", async () => {
  @Injectable()
  class UserNotFoundFilter {
    catch(exception: unknown, ctx: any): void {
      const e = exception as UserNotFoundError;
      ctx.status = 404;
      ctx.body = { code: 404, message: e.message, userId: e.userId };
    }
  }
  @Injectable()
  class Repo {
    find() {
      throw new UserNotFoundError(999);
    }
  }
  @Controller
  class Ctrl {
    constructor(private readonly repo: Repo) {}
    @UseFilters(UserNotFoundFilter) // 类引用：走 DI 物化
    @Get("/u/:id")
    find() {
      return this.repo.find(); // 抛领域异常，handler 一行不写
    }
  }
  @Module({ providers: [Repo, UserNotFoundFilter], controllers: [Ctrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/u/999`);
    assert.equal(res.status, 404);
    const body: any = await res.json();
    assert.equal(body.code, 404);
    assert.equal(body.userId, 999); // 领域异常的上下文透传到响应
  });
});

test("filter：类级 filter 覆盖该控制器全部路由；不匹配的异常穿透到内置兜底", async () => {
  @Injectable()
  @Catch(UserNotFoundError) // 只接这一类：HttpError(400) 不匹配 → 穿透到内置兜底
  class UserNotFoundFilter {
    catch(_exception: unknown, ctx: any): void {
      ctx.status = 404;
      ctx.body = { code: 404, message: "资源不存在" };
    }
  }
  @Injectable()
  class Repo {
    boom() {
      throw new UserNotFoundError(1);
    }
    ok() {
      return { fine: true };
    }
  }
  @Controller
  @UseFilters(UserNotFoundFilter) // 类级：全部路由
  class Ctrl {
    constructor(private readonly repo: Repo) {}
    @Get("/hit")
    hit() {
      this.repo.boom(); // UserNotFoundError → 类级 filter 接 → 404
    }
    @Get("/miss")
    miss() {
      throw new HttpError(400, "参数坏"); // instanceof 不匹配 → 穿透 → 内置兜底 400
    }
    @Get("/clean")
    clean() {
      return this.repo.ok(); // 不抛错：filter 不参与正常路径
    }
  }
  @Module({ providers: [Repo, UserNotFoundFilter], controllers: [Ctrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    const hit = await fetch(`http://127.0.0.1:${port}/hit`);
    assert.equal(hit.status, 404);
    assert.deepEqual(await hit.json(), { code: 404, message: "资源不存在" });

    const miss = await fetch(`http://127.0.0.1:${port}/miss`);
    assert.equal(miss.status, 400); // 穿透：内置兜底（HttpError → status）
    assert.deepEqual(await miss.json(), { code: 400, message: "参数坏" });

    const clean = await fetch(`http://127.0.0.1:${port}/clean`);
    assert.equal(clean.status, 200);
    assert.deepEqual(await clean.json(), { fine: true });
  });
});

test("filter：全局 catch-all 殿后——局部未命中的未知异常由它接住", async () => {
  @Injectable()
  @Catch(UserNotFoundError) // 只接领域异常：未知 Error 不匹配 → 穿透给全局 catch-all
  class DomainFilter {
    catch(_exception: UserNotFoundError, _ctx: any): void {} // 故意空实现：命中即终结
  }
  @Injectable()
  class AllExceptionsFilter {
    caught: unknown = null; // DI 单例：断言直接读实例字段
    catch(exception: unknown, ctx: any): void {
      this.caught = exception;
      ctx.status = 503;
      ctx.body = { code: 503, message: "服务暂时不可用" };
    }
  }
  @Injectable()
  class Repo {
    explode() {
      throw new Error("内部炸了"); // 非领域异常：局部 filter 不匹配
    }
  }
  @Controller
  @UseFilters(DomainFilter)
  class Ctrl {
    constructor(private readonly repo: Repo) {}
    @Get("/x")
    x() {
      this.repo.explode();
    }
  }
  @Module({ providers: [Repo, DomainFilter, AllExceptionsFilter], controllers: [Ctrl] })
  class Root {}

  const app = new Koa();
  const nest = Nest.create(app, { globalFilters: [AllExceptionsFilter] });
  await nest.execute(Root);
  await withServer(app, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/x`);
    assert.equal(res.status, 503); // 全局 catch-all 接住 → 503
    assert.deepEqual(await res.json(), { code: 503, message: "服务暂时不可用" });

    // 全局 filter 走 DI（单例在根容器）：取到的就是请求期被调用的同一实例
    const inst = nest.resolver.resolveClassInstance(
      AllExceptionsFilter,
      Root,
      nest.resolver.collectRosters(Root),
      new Set(),
    ) as InstanceType<typeof AllExceptionsFilter>;
    assert.ok(inst.caught instanceof Error);
  });
});

test("filter：守卫与拦截器抛的异常同样汇入 filter 层", async () => {
  class GateError extends Error {}
  @Injectable()
  class GateFilter {
    catch(exception: unknown, ctx: any): void {
      ctx.status = 429;
      ctx.body = { code: 429, message: "触发限流" };
    }
  }
  @Injectable()
  class Guard implements CanActivate {
    canActivate(): boolean {
      throw new GateError("限流器触发");
    }
  }
  @Injectable()
  class Ic implements MiniNestInterceptor {
    intercept(_ctx: any, _next: () => Promise<any>): Promise<any> {
      throw new GateError("拦截器前置炸了");
    }
  }
  @Controller
  class Ctrl {
    @UseGuards(Guard)
    @Get("/g")
    g() {}
    @UseFilters(GateFilter)
    @UseInterceptors(Ic)
    @Get("/i")
    i() {}
  }
  @Module({ providers: [Guard, Ic, GateFilter], controllers: [Ctrl] })
  class Root {}

  const app = new Koa();
  await Nest.create(app).execute(Root);
  await withServer(app, async (port) => {
    // 守卫抛错同样走 catch 块：/g 路由没有 filter → GateError 非 HttpError → 内置兜底 500
    const g = await fetch(`http://127.0.0.1:${port}/g`);
    assert.equal(g.status, 500);
    const i = await fetch(`http://127.0.0.1:${port}/i`);
    assert.equal(i.status, 429); // 拦截器抛错被方法级 filter 接住
  });
});
