/**
 * 入口：统一 import reflect-metadata（必须放最顶部，全局打一次补丁）。
 *
 * serve 模式对齐真 Nest 的启动形态——
 * 框架内部建 Koa 底座（用户碰不到 Koa 实例），装配、生命周期、监听、
 * 优雅下线全部收在 Nest 的 use/listen/close 里：
 *   Nest.create(根模块) → app.use(底座中间件) → app.listen(端口)
 *
 * 单独运行某个示例：npm run build && node dist/examples/04-parameter-decorator.js
 * （单独跑示例文件没有本入口的补丁，需要 reflect-metadata 的示例已在文件内自行 import）
 */
import "reflect-metadata";

import { Nest } from "./libs/nest";
import { AppModule } from "./app.module";
import { AllExceptionsFilter } from "./modules/filter/all-exceptions.filter";

async function bootstrap() {
  const app = Nest.create(AppModule, {
    shutdownHooks: true,
    globalFilters: [AllExceptionsFilter], // 全局 catch-all：整站异常统一出口
  });

  // 底座层中间件（Koa 洋葱最外层）经 use() 透传给框架内部实例——
  // 与 configure() 登记的路由级中间件的分界：app.use = 框架外，configure = 框架内
  app.use(async (ctx, next) => {
    const start = Date.now();
    await next();
    console.log(
      `[koa] ${ctx.method} ${ctx.path} -> ${ctx.status}，耗时 ${Date.now() - start}ms`,
    );
  });

  const PORT = Number(process.env.PORT ?? 3000);
  await app.listen(PORT); // 装配 + onModuleInit/onApplicationBootstrap + 监听
  console.log(`[mini-nest] serving at http://localhost:${PORT}`);
  console.log(
    "[mini-nest] SIGTERM/SIGINT → 优雅下线（onModuleDestroy → server.close()）",
  );
}

if (process.argv[2] === "serve") {
  bootstrap().catch((err) => {
    console.error("[nest] 启动失败：", err);
    process.exit(1);
  });
}
