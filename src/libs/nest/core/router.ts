import Koa from "koa";
import bodyParser from "koa-bodyparser";
import {
  CanActivate,
  Constructor,
  GuardRef,
  ModuleRosters,
  RouteEntry,
  RouteInfo,
  METADATA_KEYS,
} from "../types";
import { Resolver } from "./resolver";
import { readList } from "./metadata";
import { HttpError } from "./validator";

// ── 路径工具 ──────────────────────────────────────────────────────────────

/** 拼接控制器前缀与路由路径：@Controller('/api') + @Get('/ping') → /api/ping */
export function joinPath(prefix: string, url: string): string {
  const p = prefix.replace(/\/+$/, "");
  const u = url.startsWith("/") ? url : `/${url}`;
  return p + u || "/";
}

/**
 * 路径匹配：逐段比对，:xxx 段捕获为路径参数。
 * 命中返回 { id: '42' } 这样的参数表，不命中返回 null
 */
export function matchPath(
  routeUrl: string,
  reqPath: string,
): Record<string, string> | null {
  const routeSegs = routeUrl.split("/").filter(Boolean);
  const reqSegs = reqPath.split("/").filter(Boolean);
  if (routeSegs.length !== reqSegs.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < routeSegs.length; i++) {
    if (routeSegs[i].startsWith(":")) {
      params[routeSegs[i].slice(1)] = decodeURIComponent(reqSegs[i]);
    } else if (routeSegs[i] !== reqSegs[i]) {
      return null;
    }
  }
  return params;
}

// ── 路由注册与守卫解析（启动期）────────────────────────────────────────────

/**
 * 守卫链解析（启动期一次性）：类级守卫在前、方法级在后，顺序即执行顺序。
 *
 * - class 引用走 resolveClassInstance——与普通 provider 完全同一套 DI 链路：
 *   可见性校验（守卫类须登记在 controller 所属模块的 providers）→
 *   构造器依赖注入 → 单例缓存进模块容器
 * - 实例形态直接使用（DI 依赖不解析，适合带配置参数的守卫）
 */
function resolveGuards(
  controller: Constructor<any>,
  routeInfo: RouteInfo,
  module: Constructor<any>,
  resolver: Resolver,
  rosters: ModuleRosters,
  classGuards: GuardRef[],
): CanActivate[] {
  const methodGuards =
    (Reflect.getMetadata(
      METADATA_KEYS.guards,
      controller.prototype,
      routeInfo.name,
    ) as GuardRef[] | undefined) ?? [];
  return [...classGuards, ...methodGuards].map((ref) =>
    typeof ref === "function"
      ? (resolver.resolveClassInstance(
          ref,
          module,
          rosters,
          new Set(),
        ) as CanActivate)
      : ref,
  );
}

/**
 * 实例化控制器，并把原型上登记的路由数组拍平成 RouteEntry（含前缀拼接后的完整路径）。
 * 守卫引用同时在此解析成实例（走 resolver 的完整 DI 链），请求期零解析开销。
 */
export function registerRoutes(
  controllers: Constructor<any>[] = [],
  module: Constructor<any>,
  resolver: Resolver,
): RouteEntry[] {
  const rosters = resolver.collectRosters(module);
  return controllers.flatMap((controller) => {
    const target = new controller(
      ...resolver.resolveDependencies(controller, module),
    );
    const classGuards = readList<GuardRef>(controller, METADATA_KEYS.guards);
    const prefix =
      (Reflect.getMetadata(METADATA_KEYS.controller, controller) as
        | string
        | undefined) ?? "";
    const routeInfos =
      (Reflect.getMetadata(METADATA_KEYS.method, controller.prototype) as
        | RouteInfo[]
        | undefined) ?? [];
    return routeInfos.map((routeInfo) => ({
      target,
      routeInfo,
      url: joinPath(prefix, routeInfo.url),
      guards: resolveGuards(
        controller,
        routeInfo,
        module,
        resolver,
        rosters,
        classGuards,
      ),
    }));
  });
}

// ── 请求分发（请求期）─────────────────────────────────────────────────────

/**
 * 把路由表挂载为 Koa 中间件：解析 body → 按 method + path（含 :param）匹配分发。
 * handler 支持 async（await 后写入 ctx.body）；方法抛错统一兜底为 500 JSON。
 *
 * 守卫织入点：分发循环里、handler 调用前——框架独占调用权，无需任何代理。
 * 守卫实例已在启动期 resolveGuards 解析进 RouteEntry，请求期只做顺序检查。
 */
export function mountRoutes(app: Koa, routes: RouteEntry[]): void {
  app.use(bodyParser());
  app.use(async (ctx) => {
    for (const entry of routes) {
      if (entry.routeInfo.type !== ctx.method) continue;
      const params = matchPath(entry.url, ctx.path);
      if (!params) continue;
      // 与 @koa/router 同一约定：路径参数挂到 ctx.params 供 @Param 取用
      (ctx as any).params = params;
      try {
        // 守卫链：顺序执行 + 短路——任一拒绝立即 403，后续守卫与 handler 不执行；
        // 抛异常的守卫同样拒绝，落进下方 catch 统一格式化
        for (const guard of entry.guards) {
          const ok = await guard.canActivate({
            ctx,
            controller: entry.target,
            handler: entry.routeInfo.name,
          });
          if (!ok) {
            ctx.status = 403;
            ctx.body = { code: 403, message: "禁止访问" };
            return;
          }
        }
        // 参数级处理（取值 → 管道转换 → DTO 校验）在 route.ts 的包装方法里
        // （handler 的调用现场），失败抛 HttpError(400) 落下方 catch
        const result = await entry.target[entry.routeInfo.name](ctx);
        ctx.body = result ?? {};
      } catch (err) {
        // HttpError 自带语义化状态码（校验失败 400 等），其余兜底 500
        const status = err instanceof HttpError ? err.status : 500;
        ctx.status = status;
        ctx.body = {
          code: status,
          message: err instanceof Error ? err.message : String(err),
        };
      }
      return;
    }
  });
}
