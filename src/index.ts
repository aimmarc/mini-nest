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
import { LoggerService } from "./modules/logger/logger.service";
import { Logger2Service } from "./modules/logger/logger2.service";
import { runWithTrace } from "./modules/logger/trace.context";
import session from "koa-session";
import { join } from "path";
import { RedisSessionStore } from "./modules/session/redis-session.store";
import { TrafficInterceptor } from "./modules/metrics/metrics.interceptor";

async function bootstrap() {
  const app = Nest.create(AppModule, {
    shutdownHooks: true,
    errorHooks: true, // uncaughtException/unhandledRejection → fatal 日志（uncaught 走优雅下线后退出）
    globalFilters: [AllExceptionsFilter], // 全局 catch-all：整站异常统一出口
    globalInterceptors: [TrafficInterceptor], // 全站流量采集（QPS/耗时/状态码 → /metrics）
  });

  // 底座层中间件（Koa 洋葱最外层）经 use() 透传给框架内部实例——
  // 与 configure() 登记的路由级中间件的分界：app.use = 框架外，configure = 框架内
  //
  // 职责升级（对齐"统一 Logger"方案）：
  // 1. runWithTrace 包住整个请求链 —— 链路内所有层打的日志自动带同一 traceId
  // 2. 请求访问日志走统一 LoggerService（结构化 JSON），不再是裸 console.log
  //
  // logger 是手动 new 的（DI 容器尚未装配，属"启动期/底座层"路径），
  // 但实现与业务层注入的是同一个 LoggerService —— 出口统一
  const logger = new LoggerService(new Logger2Service());

  // ── Koa 生态挂载（对齐真 Nest app.use(express-session(...)) 的姿势）──
  // koa-session 需要真实例：session(opts, app.koa) 挂 app.context，签名 cookie 要 app.keys。
  // 必须在 listen() 之前 use —— 路由挂载在 listen 内，外层才能包住全部路由。
  // 外部 store 模式：cookie 只放 session id，数据在 Redis（登录失效/多实例共享的前提）。
  // store 用惰性工厂——session 中间件挂在装配前，但 store 方法只在请求期被调用
  // （listen 之后），届时再从 DI 解析 REDIS_CLIENT，与缓存模块共用同一连接。
  app.koa.keys = ["mini-nest-secret-key"];

  app.use(
    session(
      {
        key: "koa.sess", // Cookie 名称（此时只承载 session id）
        maxAge: 86400000, // 有效期：1天（毫秒）
        httpOnly: true,
        signed: true, // 签名 cookie：防伪造 id
        store: new RedisSessionStore(() => app.get("REDIS_CLIENT")),
      },
      app.koa, // 官方出口 getter（app.app 裸字段不再用）
    ),
  );

  // ── view 层挂载（Nest 风格门面 API：实现细节收编进框架，用户只声明意图）──
  // 底层写死 Koa 生态（koa-views + ejs），对齐真 Nest 适配器钉死 express 生态的同构。
  // ① 静态资源：声明式走 AppModule 的 ServeStaticModule.forRoot（装配期统一挂载）；
  //    命令式等价写法：app.useStaticAssets("./public")
  // ② 模板引擎：引擎名即默认扩展名（koa-views 的坑被框架内部消化，用户不再
  //    需要知道 extension: "ejs" 这种实现细节）。root 用 dist 相对路径，
  //    与 AppModule 的 rootPath 同一惯例：不受进程 cwd 影响
  app.setViewEngine({
    engine: "ejs",
    root: join(__dirname, "..", "src/views"),
  });

  app.use(async (ctx, next) => {
    const start = Date.now();
    // Koa 的 async 链会被 ALS 完整追踪，后续每层取到的 traceId 一致
    await runWithTrace(async () => {
      await next();
      logger.info(
        {
          http: {
            method: ctx.method,
            path: ctx.path,
            status: ctx.status,
            durationMs: Date.now() - start,
          },
        },
        "http.access", // context：底座访问日志的组件名
      );
    });
  });

  const PORT = Number(process.env.PORT ?? 3000);
  await app.listen(PORT); // 装配 + onModuleInit/onApplicationBootstrap + 监听
  logger.info({ msg: `serving at http://localhost:${PORT}` }, "bootstrap");
  logger.info(
    { msg: "SIGTERM/SIGINT → 优雅下线（onModuleDestroy → server.close()）" },
    "bootstrap",
  );

  // 换日志槽：此后框架消费点（nest.assemble 装配日志等）走 DI 里的同一份实现。
  // 必须在 listen 之后——LoggerService 实例是装配的产物（execute 内物化），
  // 装配期日志结构上只能走 ConsoleLogger 兜底（鸡生蛋：不能用还没出生的实例报它的出生过程）
  app.useLogger(app.get(LoggerService));
}

if (process.argv[2] === "serve") {
  bootstrap().catch((err) => {
    console.error("[nest] 启动失败：", err);
    process.exit(1);
  });
}
