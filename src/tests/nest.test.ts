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
  METADATA_KEYS,
} from "../libs/nest";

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

  const app = new Koa();
  const nest = Nest.create(app);
  await nest.execute(Root);

  assert.throws(
    () => nest.resolveDependencies(MissingConsumer, Root),
    /token "MISSING" 未在 Root 的 providers 中注册/,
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
    /useFactory\("BAD"\) 启动期解析失败：连接超时/,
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
    /factory 循环依赖: A → B → A/,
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
    /token "GHOST" 未在 Root 的 providers 中注册/,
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
