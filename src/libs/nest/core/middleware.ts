import {
  Constructor,
  MiddlewareConfigurator,
  MiddlewareConsumer,
  MiddlewareHandler,
  MiddlewareRef,
  MiddlewareRegistration,
  MiddlewareRoute,
  MiddlewareRouteInfo,
  RouteInfo,
} from "../types";
import { Resolver } from "./resolver";
import { ModuleRosters } from "../types";

// ── 收集器（启动期 configure() 消费）─────────────────────────────────────

/** string → { path, method: "ALL" }；收集期归一化，装配期只认 MiddlewareRouteInfo */
function normalizeRoute(route: MiddlewareRoute): MiddlewareRouteInfo {
  if (typeof route === "string") {
    // "*" 是全站通配约定 → 归一化为根路径（前缀匹配天然覆盖所有路由）
    if (route === "*") return { path: "/", method: "ALL" };
    const path = route.startsWith("/") ? route : `/${route}`;
    return { path, method: "ALL" };
  }
  return { path: route.path, method: route.method ?? "ALL" };
}

/**
 * 中间件登记收集器：纯记录器，零实例化、零路由匹配。
 *
 * 链式成立的机制是三个返回值的分工——
 * apply() 返回收窄后的 configurator（不是 this，锁死 apply(A).apply(B)）；
 * exclude() 返回自身（可连续挖洞）；
 * forRoutes() 返回外层 consumer（终点，支持再起一段）。
 */
export class MiddlewareConsumerImpl implements MiddlewareConsumer {
  /** 装配期消费的唯一产物：按 apply 调用顺序累积 */
  readonly registrations: MiddlewareRegistration[] = [];

  apply(...middleware: MiddlewareRef[]): MiddlewareConfigurator {
    if (middleware.length === 0) {
      throw new Error("apply() 至少需要一个中间件（类引用或函数）");
    }
    const registration: MiddlewareRegistration = {
      middleware,
      excluded: [],
      routes: [],
    };
    // 登记在 apply 时即入列：后续链式调用都是对它的原地填充；
    // 忘调 forRoutes 的死记录由 collectMiddleware 的装配前校验兜底
    this.registrations.push(registration);

    const self = this;
    const configurator: MiddlewareConfigurator = {
      exclude(...routes) {
        if (registration.routes.length > 0) {
          throw new Error("exclude() 必须在 forRoutes() 之前调用");
        }
        registration.excluded.push(...routes.map(normalizeRoute));
        return this;
      },
      forRoutes(...routes) {
        if (routes.length === 0) {
          throw new Error("forRoutes() 至少需要一个路由表达式");
        }
        registration.routes.push(...routes.map(normalizeRoute));
        return self;
      },
    };
    return configurator;
  }
}

// ── 路径匹配（装配期）────────────────────────────────────────────────────

/**
 * 前缀语义匹配（与真 Nest 一致）：forRoutes("app") 命中 /app 与 /app/*，
 * 不命中 /application；exclude 共用同一匹配器，挖洞粒度与正集对齐。
 */
export function matchMiddlewarePath(pattern: string, url: string): boolean {
  const p = pattern.replace(/\/+$/, "") || "/";
  return url === p || url.startsWith(p === "/" ? "/" : `${p}/`);
}

/** method + path 双轴判定：登记的 method 为 ALL 或与路由方法相等才可能命中 */
function matchesRoute(info: MiddlewareRouteInfo, route: RouteInfo, url: string): boolean {
  const methodOk = info.method === "ALL" || info.method === route.type;
  return methodOk && matchMiddlewarePath(info.path, url);
}

// ── 物化与装配（路由注册期消费）──────────────────────────────────────────

/** 一条登记记录 + 它的声明模块：物化语境（容器归属）随记录走 */
export interface MiddlewareBucket {
  registration: MiddlewareRegistration;
  owner: Constructor<any>;
}

/**
 * 类引用 → DI 实例（与守卫同一 resolveClassInstance 链路：可见性校验 + 单例缓存）；
 * 函数式 → 直接使用。返回统一适配成 (ctx, next(err)) 形态的路由层调用约定。
 */
function materializeMiddleware(
  ref: MiddlewareRef,
  owner: Constructor<any>,
  rosters: ModuleRosters,
  resolver: Resolver,
): MiddlewareHandler {
  // 箭头函数没有 prototype 属性——判类的依据是 prototype.use 存在，
  // 不能写 "use" in middleware.prototype（对箭头函数直接 TypeError）
  const isClass =
    typeof ref === "function" &&
    (ref as Constructor<any>).prototype?.use !== undefined;

  if (!isClass) {
    const fn = ref as (req: any, res: any, next: (err?: unknown) => void) => void;
    return (ctx, next) => fn(ctx.req, ctx.res, next);
  }
  const inst = resolver.resolveClassInstance(
    ref as Constructor<any>,
    owner,
    rosters,
    new Set(),
  ) as { use: (req: any, res: any, next: (err?: unknown) => void) => void };
  return (ctx, next) => inst.use(ctx.req, ctx.res, next);
}

/**
 * 装配单条路由的中间件链：
 * ① 双桶合并（global 先行，与真 Nest「全局中间件先于路由中间件」一致）
 * ② routes 正集匹配 → exclude 挖洞，双轴（method + 前缀路径）判定
 * ③ 命中的记录按声明顺序物化；同一记录跨路由只物化一次（cache 按记录对象缓存）
 */
export function forwardMiddleware(
  route: RouteInfo,
  url: string,
  buckets: MiddlewareBucket[],
  resolver: Resolver,
  cache: Map<MiddlewareRegistration, MiddlewareHandler[]>,
): MiddlewareHandler[] {
  const hit = buckets.filter(
    (bucket) =>
      bucket.registration.routes.some((r) => matchesRoute(r, route, url)) &&
      !bucket.registration.excluded.some((r) => matchesRoute(r, route, url)),
  );

  return hit.flatMap((bucket) => {
    let handlers = cache.get(bucket.registration);
    if (!handlers) {
      const rosters = resolver.collectRosters(bucket.owner);
      handlers = bucket.registration.middleware.map((ref) =>
        materializeMiddleware(ref, bucket.owner, rosters, resolver),
      );
      cache.set(bucket.registration, handlers);
    }
    return handlers;
  });
}
