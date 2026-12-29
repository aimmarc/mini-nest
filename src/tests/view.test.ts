/**
 * view 层（@Render + koa-views + ejs）全链路自动化测试：
 * 方法级 @Render 指定模板 / 返回值 = 模板 locals / 静态资源托管 /
 * 无 @Render 的路由照走 JSON。
 * 运行：npm test（构建后 node --test dist/tests/）
 *
 * 与 session/auth 测试同一约定：每用例独立类集合（隔离静态状态 +
 * 带装饰器的类 tsc 才会 emit design:paramtypes）。
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import views from "koa-views";
import serve from "koa-static";
import { Controller, Get, Module, Nest, Render } from "../libs/nest";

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

@Controller("/mv")
class MethodViewController {
  @Get("/home")
  @Render("home")
  home() {
    return { title: "方法级首页", slogan: "render by method decorator" };
  }

  @Get("/list")
  @Render("user/list")
  list() {
    return {
      title: "列表页",
      users: [{ id: 7, name: "alice", role: "admin" }],
    };
  }
}

@Controller("/plain")
class PlainController {
  @Get("/json")
  json() {
    return { code: 200, data: "json path" };
  }
}

@Module({ controllers: [MethodViewController, PlainController] })
class ViewTestModule {}

/** 组装：底座先挂 static + views（外层），路由后挂载（execute）——时序与 index.ts 一致 */
async function setup() {
  const koa = new Koa();
  koa.use(serve("./public"));
  koa.use(views("./src/views", { extension: "ejs" }));
  const nest = Nest.create(koa);
  await nest.execute(ViewTestModule);
  return koa;
}

test("方法级 @Render：返回值作为模板 locals 渲染成 HTML", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/mv/home`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/html/);
    const html = await res.text();
    assert.match(html, /<title>方法级首页<\/title>/); // locals.title 填进模板
    assert.match(html, /render by method decorator/); // locals.slogan 渲染
    assert.match(html, /<nav/); // include("parts/nav") 子模板拼进来了
  });
});

test("@Render 子目录模板：集合数据循环渲染", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const res = await fetch(`http://localhost:${port}/mv/list`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>列表页<\/title>/);
    assert.match(html, /#7 alice（admin）/);
  });
});

test("无 @Render 的路由照走 JSON；静态资源经 koa-static 托管", async () => {
  const app = await setup();
  await withServer(app, async (port) => {
    const json = await fetch(`http://localhost:${port}/plain/json`);
    assert.equal((await json.json() as any).data, "json path"); // JSON 路径不受影响
    const css = await fetch(`http://localhost:${port}/assets/style.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type") ?? "", /text\/css/);
  });
});
