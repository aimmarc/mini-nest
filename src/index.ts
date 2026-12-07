/**
 * 入口：统一 import reflect-metadata（必须放最顶部，全局打一次补丁），
 * 然后按学习路径逐个执行示例。
 *
 * 单独运行某个示例：npm run build && node dist/examples/04-parameter-decorator.js
 * 注意：单独运行示例文件时没有本入口的补丁，需要 reflect-metadata 的示例
 * 已在文件内自行 import，可放心单跑。
 */

import "reflect-metadata";

// import "./examples/01-class-decorator";
// console.log("---\n");
// import "./examples/02-method-decorator";
// console.log("---\n");
// import "./examples/03-property-decorator";
// console.log("---\n");
// import "./examples/04-parameter-decorator";
// console.log("---\n");
// import "./examples/05-metadata";
// console.log("---\n");
// import "./examples/06-simple-di";
// console.log("---\n");
// import "./examples/07-native-router";

/**
 * Koa 实例：npm run serve 时启动（argv 带 serve 标记才监听端口，
 * 普通 npm start 跑完示例即退出，不会被服务器挂住）。
 */
import Koa from "koa";
import { Nest } from "./libs/nest";
import { AppModule } from "./app.module";
import { UserModule } from "./user.module";
import { MenuModule } from "./menu.module";
import { LoggerModule } from "./logger.module";

if (process.argv[2] === "serve") {
  const app = new Koa();
  const PORT = Number(process.env.PORT ?? 3000);

  // 最简中间件：记录请求 + 提供两个探活路由，方便你测自己的装饰器路由
  app.use(async (ctx, next) => {
    const start = Date.now();
    await next();
    console.log(
      `[koa] ${ctx.method} ${ctx.path} -> ${ctx.status}，耗时 ${Date.now() - start}ms`,
    );
  });

  const nestApp = Nest.create(app);

  nestApp.execute([AppModule, UserModule, MenuModule, LoggerModule]);

  app.listen(PORT, () => {
    console.log(`[koa] serving at http://localhost:${PORT}`);
  });
}
