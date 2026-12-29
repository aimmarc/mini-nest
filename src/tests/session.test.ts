/**
 * koa-session 集成全链路自动化测试：
 * 底座挂载（session 在路由挂载前 use）→ @Ctx 门面存取 → cookie 续存 →
 * 登录/登出 → 篡改 cookie 失效。验证框架三处生态口（app.koa / @Ctx / @types 增强）。
 * 运行：npm test（构建后 node --test dist/tests/）
 *
 * 与 nest.test.ts 同一约定：每用例独立类集合（隔离静态状态 +
 * 带装饰器的类 tsc 才会 emit design:paramtypes）。
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import session from "koa-session";
import { Controller, Ctx, Get, Module, Nest, Post } from "../libs/nest";
import type { Context } from "koa";

/** 启动一个测试用 Koa（随机端口）并在断言后关闭 */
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

// ── 测试专用模块（与 auth.test.ts 同款隔离约定）──────────────────────────

@Controller("/t")
class SessionTestController {
  @Get("/view")
  view(@Ctx() ctx: Context) {
    ctx.session!.views = (ctx.session!.views ?? 0) + 1;
    return { views: ctx.session!.views };
  }

  @Post("/login")
  login(@Ctx() ctx: Context) {
    ctx.session!.userId = "u-1001";
    return { userId: ctx.session!.userId };
  }

  @Get("/whoami")
  whoami(@Ctx() ctx: Context) {
    return { userId: ctx.session?.userId ?? null };
  }

  @Post("/logout")
  logout(@Ctx() ctx: Context) {
    ctx.session = null;
    return { destroyed: true };
  }
}

@Module({ controllers: [SessionTestController], providers: [] })
class SessionTestModule {}

/**
 * 组装：底座先挂 session（外层），路由后挂载（execute）——时序与 index.ts 一致。
 * 显式给外部 store（生产对应 Redis）：koa-session 默认把数据整个编码在 cookie 里
 * （签名防篡改但客户端持有），登出销毁/服务端过期的语义只有外部 store 才成立。
 */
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
  const nest = Nest.create(koa);
  await nest.execute(SessionTestModule);
  return koa;
}

/** 提取 Set-Cookie 里的可回传 Cookie 头（sess + 签名对） */
function cookieFrom(res: Response): string {
  const raw = res.headers.getSetCookie();
  const pairs = raw.map((c) => c.split(";")[0]);
  return pairs.join("; ");
}

// ── 全链路用例 ───────────────────────────────────────────────────────────

test("session：首次请求发 cookie，@Ctx 写入的 session 计数从 1 开始", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/t/view`);
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.views, 1);
    // 签名 cookie 成对下发（t:s 值 + t:s.sig 签名）
    const setCookies = res.headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith("t:s=")));
    assert.ok(setCookies.some((c) => c.startsWith("t:s.sig=")));
  });
});

test("session：带 cookie 回访 → 惰性写回生效，计数持久化递增", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const first = await fetch(`http://localhost:${port}/t/view`);
    const cookie = cookieFrom(first);
    assert.ok(cookie.length > 0);

    const second = await fetch(`http://localhost:${port}/t/view`, {
      headers: { cookie },
    });
    const body: any = await second.json();
    assert.equal(body.views, 2); // 同一会话：内存 store 里取回上次的 views
  });
});

test("session：登录写 userId → 同 cookie 查 whoami 有值，新会话为 null", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const login = await fetch(`http://localhost:${port}/t/login`, {
      method: "POST",
    });
    const cookie = cookieFrom(login);
    assert.equal((await login.json() as any).userId, "u-1001");

    const me = await fetch(`http://localhost:${port}/t/whoami`, {
      headers: { cookie },
    });
    assert.equal((await me.json() as any).userId, "u-1001");

    // 不带 cookie 的独立会话：登录态不可见
    const stranger = await fetch(`http://localhost:${port}/t/whoami`);
    assert.equal((await stranger.json() as any).userId, null);
  });
});

test("session：篡改 cookie 值 → 签名校验不过，退化为全新会话（不信任客户端）", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const first = await fetch(`http://localhost:${port}/t/view`);
    const cookie = cookieFrom(first);

    const [name, value] = cookie.split("; ")[0].split("=");
    const evil = Buffer.from(JSON.stringify({ views: 999999 })).toString(
      "base64url",
    );
    // 值改掉、签名对原样照搬 → base64 解码即失败（值结构被破坏）
    const evilCookie = `${name}=${evil}; ${cookie.split("; ").slice(1).join("; ")}`;

    const res = await fetch(`http://localhost:${port}/t/view`, {
      headers: { cookie: evilCookie },
    });
    const body: any = await res.json();
    assert.equal(body.views, 1); // 全新会话从 1 重新计数，篡改值未被采信
    void value;
  });
});

test("session：登出销毁 → 原 cookie 再访 whoami 为空", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const login = await fetch(`http://localhost:${port}/t/login`, {
      method: "POST",
    });
    const cookie = cookieFrom(login);

    await fetch(`http://localhost:${port}/t/logout`, {
      method: "POST",
      headers: { cookie },
    });

    const me = await fetch(`http://localhost:${port}/t/whoami`, {
      headers: { cookie },
    });
    assert.equal((await me.json() as any).userId, null);
  });
});

// ── RedisSessionStore 单元用例（FakeRedis 模拟 ioredis，不依赖真实 Redis）──

import { RedisSessionStore } from "../modules/session/redis-session.store";

/** ioredis 子集模拟：get / set k v [EX ttl] / del */
class FakeRedis {
  data = new Map<string, string>();
  async get(k: string): Promise<string | null> {
    return this.data.get(k) ?? null;
  }
  async set(k: string, v: string, ...rest: any[]): Promise<any> {
    // 简化：EX ttl 只记录不真计时（fake 无需真实过期）
    if (rest[0] === "EX" && typeof rest[1] === "number" && rest[1] <= 0) {
      throw new Error("invalid expire"); // 边界校验样本
    }
    this.data.set(k, v);
    return "OK";
  }
  async del(k: string): Promise<any> {
    return this.data.delete(k) ? 1 : 0;
  }
}

test("RedisSessionStore：set/get 往返——JSON 序列化落 Redis，键带 sess: 前缀", async () => {
  const fake = new FakeRedis();
  const store = new RedisSessionStore(() => fake as any);
  await store.set("abc123", { userId: "u-1001", _expire: 999 }, 86400000);

  // 键空间：sess: 前缀与缓存键隔离
  assert.ok(fake.data.has("sess:abc123"));
  // 值是合法 JSON，解析后数据保真
  const raw = fake.data.get("sess:abc123")!;
  assert.deepEqual(JSON.parse(raw), { userId: "u-1001", _expire: 999 });

  const back = await store.get("abc123");
  assert.deepEqual(back, { userId: "u-1001", _expire: 999 });
});

test("RedisSessionStore：get miss → undefined（新会话）；destroy 后 → miss", async () => {
  const fake = new FakeRedis();
  const store = new RedisSessionStore(() => fake as any);

  assert.equal(await store.get("no-such"), undefined); // miss 即新会话语义

  await store.set("s1", { views: 1 }, 60000);
  await store.destroy("s1");
  assert.equal(await store.get("s1"), undefined); // 登出即失效的存储层前提
});

test("RedisSessionStore：Redis 故障降级——get 返回 undefined 不抛、set 静默跳过", async () => {
  const broken = {
    async get(): Promise<string | null> {
      throw new Error("connection refused");
    },
    async set(): Promise<any> {
      throw new Error("connection refused");
    },
    async del(): Promise<any> {
      throw new Error("connection refused");
    },
  };
  const store = new RedisSessionStore(() => broken as any);

  // 会话是登录态依赖，但 Redis 抖动时降级为"全员重新登录"好过整站 500
  assert.equal(await store.get("any"), undefined);
  await assert.doesNotReject(() => store.set("any", { a: 1 }, 60000));
  await assert.doesNotReject(() => store.destroy("any"));
});
