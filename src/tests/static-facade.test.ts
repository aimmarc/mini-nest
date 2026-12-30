/**
 * 平台门面（useStaticAssets / setViewEngine / ServeStaticModule）自动化测试：
 * - 命令式门面：新形态 Nest.create(根模块) 上挂静态资源 + 模板引擎，全链路渲染
 * - 声明式：ServeStaticModule.forRoot 挂 imports，装配期统一收集挂载
 * - serveRoot 前缀挂载语义
 * - 时序防线：execute 后调用 fail-fast；setViewEngine 重复挂载 fail-fast
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import Koa from "koa";
import {
  Controller,
  Get,
  Module,
  Nest,
  Render,
  ServeStaticModule,
} from "../libs/nest";

// ── 测试专用模块（与 view.test.ts 同款隔离约定）──────────────────────────

@Controller("/facade")
class FacadeViewController {
  @Get("/home")
  @Render("home")
  home() {
    return { title: "门面首页", slogan: "render via setViewEngine" };
  }
}

// html 后缀模板：引擎由 map 指定（.html → ejs），扩展名只负责引擎解析不负责语法
@Controller("/mapped")
class MappedViewController {
  @Get("/page")
  @Render("html/plain.html")
  page() {
    return { title: "HTML 后缀页", slogan: "render .html via map to ejs" };
  }
}

@Module({ controllers: [FacadeViewController] })
class FacadeModule {}

@Module({
  controllers: [FacadeViewController],
  imports: [ServeStaticModule.forRoot({ rootPath: "./public" })],
})
class DeclarativeModule {}

@Module({
  controllers: [FacadeViewController],
  imports: [
    ServeStaticModule.forRoot({ rootPath: "./public", serveRoot: "/static" }),
  ],
})
class PrefixedModule {}

@Module({ controllers: [FacadeViewController] })
class PlainModule {}

@Module({ controllers: [MappedViewController] })
class MappedModule {}

/** 启动测试应用（随机端口）并在断言后关闭——裸 Koa 返回 Server，Nest 新形态返回 Promise<Server> */
async function withServer(
  app: {
    listen(port: number): Promise<import("node:http").Server> | import("node:http").Server;
  },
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

test("命令式门面：useStaticAssets + setViewEngine 支撑 @Render 全链路", async () => {
  const app = Nest.create(FacadeModule);
  app.useStaticAssets("./public");
  app.setViewEngine("ejs");
  await withServer(app, async (port) => {
    const css = await fetch(`http://localhost:${port}/assets/style.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type") ?? "", /text\/css/);

    const page = await fetch(`http://localhost:${port}/facade/home`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    const html = await page.text();
    assert.match(html, /<title>门面首页<\/title>/); // ejs 引擎经门面生效
    assert.match(html, /<nav/); // include 子模板正常解析
  });
});

test("声明式 ServeStaticModule.forRoot：装配期从 imports 图收集挂载", async () => {
  const app = Nest.create(DeclarativeModule);
  app.setViewEngine("ejs"); // 静态资源走声明式，view 引擎仍由门面挂
  await withServer(app, async (port) => {
    const css = await fetch(`http://localhost:${port}/assets/style.css`);
    assert.equal(css.status, 200); // 静态资源经模块声明生效
    const page = await fetch(`http://localhost:${port}/facade/home`);
    assert.equal(page.status, 200);
  });
});

test("serveRoot 前缀挂载：前缀内命中文件、前缀外落空", async () => {
  const app = Nest.create(PrefixedModule);
  await withServer(app, async (port) => {
    const css = await fetch(`http://localhost:${port}/static/assets/style.css`);
    assert.equal(css.status, 200); // /static 剥掉后命中 public/assets/style.css
    const outside = await fetch(`http://localhost:${port}/assets/style.css`);
    assert.equal(outside.status, 404); // 未声明前缀的路径不托管
  });
});

test("时序防线：execute 后挂静态资源 / 视图引擎 fail-fast", async () => {
  const koa = new Koa();
  const app = Nest.create(koa);
  await app.execute(PlainModule);
  assert.throws(() => app.useStaticAssets("./public"), /listen\(\)\/execute\(\) 之前/);
  assert.throws(() => app.setViewEngine("ejs"), /listen\(\)\/execute\(\) 之前/);
  await withServer(koa, async (port) => {
    const res = await fetch(`http://localhost:${port}/facade/home`);
    assert.equal(res.status, 500); // 没挂引擎 → @Render 的带指引错误
  });
});

test("setViewEngine 重复挂载 fail-fast：一个应用只允许一个引擎", async () => {
  const app = Nest.create(FacadeModule);
  app.setViewEngine("ejs");
  assert.throws(() => app.setViewEngine("pug"), /重复挂载/);
});

test("html 后缀模板经 map 映射到 ejs 引擎渲染", async () => {
  const app = Nest.create(MappedModule);
  app.setViewEngine({ engine: "ejs", map: { html: "ejs" } });
  await withServer(app, async (port) => {
    const page = await fetch(`http://localhost:${port}/mapped/page`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    const html = await page.text();
    assert.match(html, /<title>HTML 后缀页<\/title>/); // ejs 语法在 .html 文件里生效
    assert.match(html, /<nav/); // include("../parts/nav") 相对路径正常解析
  });
});
