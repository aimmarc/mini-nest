import Koa, { Context } from "koa";
import bodyParser from "koa-bodyparser";
import {
  CanActivate,
  Constructor,
  ExceptionFilter,
  FilterRef,
  GuardRef,
  InterceptorRef,
  MiddlewareHandler,
  MiddlewareRegistration,
  MiniNestInterceptor,
  ModuleRosters,
  RouteEntry,
  RouteInfo,
  METADATA_KEYS,
  Scope,
} from "../types";
import { Resolver } from "./resolver";
import { effectiveScope, readList } from "./metadata";
import { HttpError } from "./validator";
import { forwardMiddleware, MiddlewareBucket } from "./middleware";

// ── view 分发：@Render 元数据 → ctx.render（C/V 分界的框架落点）──────────

/**
 * 依据 @Render 元数据决定响应体形态（方法级，对齐真 Nest）：
 * - 方法上有元数据 → view 模式：返回值作为模板 locals 转投 ctx.render
 * - 无元数据 → 原样 JSON
 *
 * 渲染动作本身委托底座 ctx.render（koa-views 挂载）——框架只认元数据，
 * 不绑任何模板引擎；ctx.render 不存在（底座没挂 view 中间件）时报
 * 带指引的错误，而不是静默空响应。
 */
async function resolveResponseBody(
  target: any,
  route: RouteInfo,
  ctx: Context,
  result: unknown,
): Promise<unknown> {
  const proto = target.constructor?.prototype ?? target;
  const view = Reflect.getMetadata(METADATA_KEYS.render, proto, route.name) as
    | string
    | undefined;
  if (view === undefined) return result ?? {};

  const render = (ctx as any).render;
  if (typeof render !== "function") {
    throw new HttpError(
      500,
      `[nest] @Render 需要挂载模板引擎提供 ctx.render——见启动入口的 app.setViewEngine("ejs")`,
    );
  }
  ctx.response.type = "html";
  return render.call(ctx, view, result ?? {});
}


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
 * 拦截器链解析（启动期一次性）：类级在前、方法级在后，数组顺序 = 洋葱从外到内。
 * 与守卫完全同一套 DI 链路：类引用走 resolveClassInstance（可见性校验 + 注入 + 单例缓存），
 * 实例形态直接使用。
 */
function resolveInterceptors(
  controller: Constructor<any>,
  routeInfo: RouteInfo,
  module: Constructor<any>,
  resolver: Resolver,
  rosters: ModuleRosters,
  classInterceptors: InterceptorRef[],
): MiniNestInterceptor[] {
  const methodInterceptors =
    (Reflect.getMetadata(
      METADATA_KEYS.interceptors,
      controller.prototype,
      routeInfo.name,
    ) as InterceptorRef[] | undefined) ?? [];
  return [...classInterceptors, ...methodInterceptors].map((ref) =>
    typeof ref === "function"
      ? (resolver.resolveClassInstance(
          ref,
          module,
          rosters,
          new Set(),
        ) as MiniNestInterceptor)
      : ref,
  );
}

/**
 * 过滤器链解析（启动期一次性）：**方法级在前、类级在后**——与守卫/拦截器的
 * 「类级在前」相反，因为 filter 的数组顺序即异常询问顺序，真 Nest 语义是
 * 离业务近的先问（方法 → 类 → 全局殿后），专项 filter 优先于类级/全局兜底。
 * 与守卫完全同一套 DI 链路：类引用走 resolveClassInstance（可见性校验 +
 * 注入 + 单例缓存），实例形态直接使用。
 */
function resolveFilters(
  controller: Constructor<any>,
  routeInfo: RouteInfo,
  module: Constructor<any>,
  resolver: Resolver,
  rosters: ModuleRosters,
  classFilters: FilterRef[],
): ExceptionFilter[] {
  const methodFilters =
    (Reflect.getMetadata(
      METADATA_KEYS.filter,
      controller.prototype,
      routeInfo.name,
    ) as FilterRef[] | undefined) ?? [];
  const materialize = (ref: FilterRef) =>
    typeof ref === "function"
      ? (resolver.resolveClassInstance(
          ref,
          module,
          rosters,
          new Set(),
        ) as ExceptionFilter)
      : ref;
  return [...methodFilters, ...classFilters].map(materialize);
}

/**
 * 实例化控制器，并把原型上登记的路由数组拍平成 RouteEntry（含前缀拼接后的完整路径）。
 * 守卫引用同时在此解析成实例（走 resolver 的完整 DI 链），请求期零解析开销。
 *
 * scope 分流（探测先于物化——先 new 再回退会留下构造器副作用）：
 * - effectiveScope 为 DEFAULT：现有路径，启动期物化实例进路由表；
 * - 子树传染出 REQUEST：deferred——路由表只存配方（类引用 + 归属模块），
 *   请求期由 mountRoutes 调 resolveForRequest 现场建树，实例随请求帧生灭。
 *   守卫/拦截器/过滤器仍是启动期解析（请求级 AOP 会在 resolveClassInstance
 *   处 fail-fast，见 resolver 的错误信息）。
 */
export function registerRoutes(
  controllers: Constructor<any>[] = [],
  module: Constructor<any>,
  resolver: Resolver,
  middlewares: {
    global: MiddlewareBucket[];
    local: MiddlewareBucket[];
  },
): RouteEntry[] {
  const rosters = resolver.collectRosters(module);
  // global 先行、local 后补：与真 Nest「全局中间件先于模块中间件」的执行顺序一致。
  // cache 让同一条登记记录跨路由只物化一次（DI 单例语义由容器保证，缓存省重复解析）
  const buckets = [...middlewares.global, ...middlewares.local];
  const materialized = new Map<MiddlewareRegistration, MiddlewareHandler[]>();
  return controllers.flatMap((controller) => {
    const deferred = effectiveScope(controller) !== Scope.DEFAULT;
    const target = deferred
      ? undefined
      : new controller(...resolver.resolveDependencies(controller, module));
    const classGuards = readList<GuardRef>(controller, METADATA_KEYS.guards);
    const classInterceptors = readList(controller, METADATA_KEYS.interceptors);
    const classFilters = readList<FilterRef>(controller, METADATA_KEYS.filter);
    const prefix =
      (Reflect.getMetadata(METADATA_KEYS.controller, controller) as
        | string
        | undefined) ?? "";
    const routeInfos =
      (Reflect.getMetadata(METADATA_KEYS.method, controller.prototype) as
        | RouteInfo[]
        | undefined) ?? [];
    return routeInfos.map((routeInfo) => {
      const url = joinPath(prefix, routeInfo.url);
      return {
        target,
        deferred,
        controllerClass: controller,
        ownerModule: module,
        routeInfo,
        url,
        guards: resolveGuards(
          controller,
          routeInfo,
          module,
          resolver,
          rosters,
          classGuards,
        ),
        middleware: forwardMiddleware(
          routeInfo,
          url,
          buckets,
          resolver,
          materialized,
        ),
        interceptors: resolveInterceptors(
          controller,
          routeInfo,
          module,
          resolver,
          rosters,
          classInterceptors,
        ),
        filters: resolveFilters(
          controller,
          routeInfo,
          module,
          resolver,
          rosters,
          classFilters,
        ),
      };
    });
  });
}

// ── 请求分发（请求期）─────────────────────────────────────────────────────

/**
 * 执行单个中间件，返回是否"响应已被终结"（短路信号）。
 * 落定条件三选一：next() 被调用（false，链路继续）/ 响应已结束（true，链路终止）/
 * next(err) 报错（reject，进异常兜底）。中间件既不 next 也不终结响应 → 永挂起
 * （Express 同款语义：中间件必须放行或应答）。
 */
function runMiddleware(
  middleware: MiddlewareHandler,
  ctx: Context,
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let settled = false;
    const settle = (stopped: boolean) => {
      if (!settled) {
        settled = true;
        resolve(stopped);
      }
    };
    // 中间件直接 res.end() 的场景：finish 事件异步触发，作为 next 的替代落定信号
    const onFinished = () => settle(true);
    if (ctx.res.writableEnded) return settle(true);
    ctx.res.once("finish", onFinished);
    middleware(ctx, (err?: unknown) => {
      ctx.res.off("finish", onFinished);
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(false);
    });
  });
}

/**
 * 拦截器链执行（请求期）：reduceRight 把 handler 闭包逐层包进各拦截器的 next——
 * 数组第一个元素最后包、落在最外层（注册顺序 = 执行顺序，与守卫链直觉一致）。
 *
 * next 的契约：调用它 = 启动下游（内层拦截器 → 管道 → handler），返回的 Promise
 * 由下游的 async 函数自己管理，pending 到 handler return 才落定——所以
 * `await next()` 的求值结果就是下游返回值，拦截器可改写后再交回外层。
 *
 * once 防呆：next() 是"放行并等待一次下游"的原子操作，重复调用会重复执行
 * handler（副作用翻倍）——第二次调用直接抛错，fail-fast 而非静默重放。
 */
function runInterceptors(
  interceptors: MiniNestInterceptor[],
  ctx: Context,
  handler: () => Promise<any>,
): Promise<any> {
  return interceptors.reduceRight(
    (downstream, ic) => () => ic.intercept(ctx, once(downstream)),
    handler,
  )();
}

function once(fn: () => Promise<any>): () => Promise<any> {
  let called = false;
  return () => {
    if (called) {
      throw new Error(
        "next() 只能调用一次：重复调用会重复执行 handler（副作用翻倍）。复用结果请存变量；重试请显式封装并确保幂等",
      );
    }
    called = true;
    return fn();
  };
}

/**
 * 异常分类兜底（请求期）：按「方法级 → 类级 → 全局」询问 filter 链——
 * 离业务近的先问（真 Nest 同款语义），@Catch 类型列表用 instanceof 匹配，
 * 无参 @Catch() = catch-all 必命中。命中即执行并终结（一个异常只被一个 filter 处理）；
 * 全链未命中落内置兜底——HttpError 自带语义化状态码（校验失败 400 等），其余 500。
 */
function handleException(
  err: unknown,
  ctx: Context,
  filters: ExceptionFilter[],
): void {
  for (const filter of filters) {
    const caught =
      (Reflect.getMetadata(METADATA_KEYS.catch, filter.constructor) as
        | Constructor<Error>[]
        | undefined) ?? [];
    if (caught.length === 0 || caught.some((t) => err instanceof t)) {
      filter.catch(err, ctx);
      return;
    }
  }
  const status = err instanceof HttpError ? err.status : 500;
  ctx.status = status;
  ctx.body = {
    code: status,
    message: err instanceof Error ? err.message : String(err),
  };
}

/**
 * 把路由表挂载为 Koa 中间件：解析 body → 按 method + path（含 :param）匹配分发。
 * handler 支持 async（await 后写入 ctx.body）；方法抛错走 filter 链分类兜底。
 *
 * 守卫织入点：分发循环里、handler 调用前——框架独占调用权，无需任何代理。
 * 守卫实例已在启动期 resolveGuards 解析进 RouteEntry，请求期只做顺序检查。
 *
 * 请求级物化切点：deferred 条目（请求级 controller）在此现场建树——
 * 此刻 Koa 的 ctx 早已创建完毕，「ctx 存在早于请求级物化」天然成立；
 * per-request cache 由 resolveForRequest 局部持有，请求结束引用丢弃。
 *
 * 执行顺序：中间件 → 守卫 → 拦截器（前置）→ 管道/DTO → handler → 拦截器（后置），
 * 异常沿 Promise 链穿透汇入 filter 层（方法 → 类 → 全局）→ 内置兜底。
 * 中间件自行终结响应（如 CORS 预检 204）时短路：守卫与 handler 不执行。
 */
export function mountRoutes(
  app: Koa,
  routes: RouteEntry[],
  resolver: Resolver,
  globalFilters: ExceptionFilter[] = [],
  globalGuards: CanActivate[] = [],
  globalInterceptors: MiniNestInterceptor[] = [],
): void {
  app.use(bodyParser());
  app.use(async (ctx) => {
    // CORS 预检（OPTIONS + Access-Control-Request-Method）没有登记的 OPTIONS 路由，
    // 忽略 method 借道命中同路径 entry，把应答权交给中间件
    const isPreflight =
      ctx.method === "OPTIONS" &&
      Boolean(ctx.headers["access-control-request-method"]);
    for (const entry of routes) {
      if (!isPreflight && entry.routeInfo.type !== ctx.method) continue;
      const params = matchPath(entry.url, ctx.path);
      if (!params) continue;
      // 与 @koa/router 同一约定：路径参数挂到 ctx.params 供 @Param 取用
      (ctx as any).params = params;
      // 请求级 controller：deferred 配方在此兑现——per-request cache 随本次
      // 分发的局部作用域生灭；单例 controller 直接用启动期物化的实例
      const target =
        entry.target ??
        resolver.resolveForRequest(
          entry.controllerClass!,
          entry.ownerModule!,
          ctx,
        );
      // 路由上下文转投 ctx.state：拦截器签名只收 ctx、拿不到 handler 引用，
      // 应用层拦截器（如缓存）靠它回查目标方法的元数据——对齐真 Nest
      // ExecutionContext 自带 handler 的语义，且不改变 intercept 签名
      ctx.state.route = {
        controller: target.constructor,
        handler: entry.routeInfo.name,
        url: entry.url, // 路由模板（:param 未展开）——流量采集按模板打标签，防真实路径高基数
      };
      try {
        // 中间件链：顺序执行；中间件终结响应即短路
        let terminated = false;
        for (const middleware of entry.middleware) {
          terminated = await runMiddleware(middleware, ctx);
          if (terminated) break;
        }
        if (terminated || ctx.res.writableEnded) return;
        // 借道命中的预检没被任何中间件应答（该路径无 CORS 覆盖）：404 兜底
        if (isPreflight) {
          ctx.status = 404;
          ctx.body = { code: 404, message: "Not Found" };
          return;
        }
        // 守卫链：顺序执行 + 短路——任一拒绝立即 403，后续守卫与 handler 不执行；
        // 抛异常的守卫同样拒绝，落进下方 catch 统一格式化。
        // 全局守卫最先（对齐真 Nest global → class → method 的执行顺序）
        for (const guard of [...globalGuards, ...entry.guards]) {
          const ok = await guard.canActivate({
            ctx,
            controller: target,
            handler: entry.routeInfo.name,
          });
          if (!ok) {
            ctx.status = 403;
            ctx.body = { code: 403, message: "禁止访问" };
            return;
          }
        }
        // 拦截器链：环绕"管道/DTO 校验 → handler"整段——前置段在守卫之后、
        // 参数装配之前执行；await next() 的落定值是 handler 返回值，可改写。
        // 全局拦截器在最外层（global → class → method，对齐真 Nest 生命周期），
        // 流量采集等全站横切因此只记「通过准入的请求」——守卫/中间件短路的
        // 请求在进入拦截器链之前就已返回
        // 返回值（可能已被变换）直接写响应；下游抛错穿透到下方 catch 统一兜底
        const result = await runInterceptors(
          [...globalInterceptors, ...entry.interceptors],
          ctx,
          () => target[entry.routeInfo.name](ctx),
        );
        ctx.body = await resolveResponseBody(target, entry.routeInfo, ctx, result);
      } catch (err) {
        // 异常分类兜底：本路由的 filter 链（方法 → 类）在前，全局 filter 殿后，
        // 全穿透才落内置兜底（HttpError → status、其余 → 500）
        handleException(err, ctx, [...entry.filters, ...globalFilters]);
      }
      return;
    }
  });
}
