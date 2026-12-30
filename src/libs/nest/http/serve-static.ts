import "reflect-metadata";
import serve from "koa-static";
import type { Context, Middleware, Next } from "koa";
import { METADATA_KEYS, ServeStaticConfig } from "../types";

/**
 * ServeStaticModule —— 声明式静态资源托管（对齐真 Nest @nestjs/serve-static）。
 *
 * 真正的 Nest 有两条静态托管路线，本框架同样都提供：
 * - 声明式（本类）：ServeStaticModule.forRoot() 挂进任意模块的 imports，
 *   走模块元数据体系，装配期由 executor 收集挂载；
 * - 命令式：app.useStaticAssets(rootPath)， executor 门面方法（同步挂洋葱层）。
 * 两者底层同一个 buildServeStaticMiddleware——写死 koa-static（Koa 生态），
 * 与真 Nest 适配器钉死 express.static 同构。
 *
 * 为什么挂 substrate 层而不是 configure()/forRoutes 体系：
 * 中间件登记体系只在「命中已注册路由」时执行，而静态路径不是路由——
 * 它必须在路由分发器（mountRoutes 的 catch-all）外侧，靠 URL 前缀自证命中。
 *
 * forRoot 一次调用产出一个独立模块类（子类 + 配置元数据）：
 * - 与真 Nest 语义一致：每处 forRoot 互不影响，可多个并存（多个静态目录）；
 * - 配置隔离在类元数据上，测试间无共享状态泄漏。
 */
export class ServeStaticModule {
  static forRoot(config: ServeStaticConfig) {
    // 每次调用新建一个模块类：配置元数据落在子类上，天然隔离多次 forRoot
    const target = class extends ServeStaticModule {};
    // 打 @Module 同款身份标记（对齐 ioc/module.ts）——isDynamicModule 依赖
    // isModule(module 字段) 验明正身，漏打会被启动校验当非法 imports 条目误杀
    Reflect.defineMetadata(METADATA_KEYS.module, true, target);
    Reflect.defineMetadata(METADATA_KEYS.serveStatic, [config], target);
    return { module: target };
  }
}

/**
 * 把 ServeStaticConfig 编译成 Koa 中间件（useStaticAssets 与装配期共用）。
 * serveRoot 语义：koa-static 按 ctx.path 找文件、不支持挂载前缀，
 * 这里剥前缀再转投、finally 恢复——koa-static 内部读的就是 ctx.path。
 */
export function buildServeStaticMiddleware(config: ServeStaticConfig): Middleware {
  const serveFiles = serve(config.rootPath, config.options as any);
  if (!config.serveRoot) return serveFiles;

  const prefix = config.serveRoot.replace(/\/+$/, "");
  return async (ctx: Context, next: Next) => {
    if (!ctx.path.startsWith(prefix)) return next();
    const originalPath = ctx.path;
    ctx.path = ctx.path.slice(prefix.length) || "/";
    try {
      await serveFiles(ctx, next);
    } finally {
      ctx.path = originalPath;
    }
  };
}
