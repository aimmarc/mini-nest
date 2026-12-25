import { Context } from "koa";

/**
 * 缓存元数据装饰器（@CacheKey / @CacheTTL）——路线一：拦截器承载的声明式缓存。
 *
 * 传递机制：拦截器的 intercept(ctx, next) 只收 ctx、拿不到 handler 引用，
 * 而且执行在 handler 链之前——所以"包装方法、请求期打标 ctx.state"行不通
 * （打标发生在 next() 内部，晚于拦截器的读取时机）。
 * 正确姿势与 @Param 同构：**声明期往 prototype 记元数据**，请求期拦截器
 * 经 ctx.state.route（框架分发期转投的 { controller, handler }）回查本方法的元数据。
 */

/** 元数据 key：应用层自有 Symbol，不进框架 METADATA_KEYS（能力在应用层，框架保持无知） */
const CACHE_META_KEY = Symbol("mini:cache:meta");

interface CacheMeta {
  key?: string | ((ctx: Context) => string);
  ttl?: number;
}

/** 按"方法名 → 元数据"记账进 prototype（数组/对象追加，多方法互不覆盖） */
function collect(target: object, name: string, patch: Partial<CacheMeta>): void {
  const table =
    (Reflect.getMetadata(CACHE_META_KEY, target) as
      | Record<string, CacheMeta>
      | undefined) ?? {};
  table[name] = { ...table[name], ...patch };
  Reflect.defineMetadata(CACHE_META_KEY, table, target);
}

/**
 * 缓存键：字符串或 `(ctx) => string`（请求期动态拼装，可取 params / query / headers）。
 * 最终存入 Redis 的 key 会加统一前缀（见 CacheInterceptor）。
 */
export function CacheKey(key: string | ((ctx: Context) => string)) {
  return (target: object, name: string) => {
    collect(target, name, { key });
  };
}

/** 缓存时长（秒），缺省由 CacheInterceptor 兜底（60s） */
export function CacheTTL(seconds: number) {
  return (target: object, name: string) => {
    collect(target, name, { ttl: seconds });
  };
}

/** 拦截器侧读取入口：按路由上下文取该方法的缓存元数据（未标记返回 undefined） */
export function readCacheMeta(
  controller: Function,
  handler: string,
): CacheMeta | undefined {
  // 方法装饰器的 target 是 prototype——元数据记在原型上；类引用取 .prototype 回查
  const proto = (controller as any).prototype ?? controller;
  const table = Reflect.getMetadata(CACHE_META_KEY, proto) as
    | Record<string, CacheMeta>
    | undefined;
  return table?.[handler];
}
