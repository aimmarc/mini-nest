import { Context } from "koa";
import { Injectable, MiniNestInterceptor } from "../../libs/nest";
import { RedisCacheRepo } from "./redis.providers";
import { readCacheMeta } from "./cache.decorators";

/**
 * 缓存拦截器：环绕式两切点的声明式缓存（路线一，Nest 官方 CacheInterceptor 的同构物）。
 *
 * key 解析策略对齐 @nestjs/cache-manager 的 trackBy——声明制压过方法缺省：
 * ① 方法声明了 @CacheKey → 用声明的 key（动态 fn(ctx) 或字面量），**不限 HTTP 方法**
 *    （POST 查询缓存合法，前提是把 body 拼进 key，见 cache.controller 的 /cache/search）；
 * ② 未声明 + GET → 缺省 key = 完整 URL（含 query，与 Nest 的 getRequestUrl 同语义）；
 * ③ 未声明 + 写路径 → 放行（方法判断只兜底"什么都没声明"的路由，避免写请求读脏）。
 *
 * 切点一（await 之前）：查 Redis，命中短路返回（不执行 handler）；
 * 切点二（await 恢复后）：miss → 放行拿 handler 结果 → SETEX 回写 → 返回。
 *
 * 注意与 TransformInterceptor 的嵌套顺序：本拦截器缓存的是 `await next()` 的
 * 落定值——若外层还有响应包装拦截器，缓存的是原始数据、每次响应仍经外层包装，
 * 语义一致（本项目的 CacheController 不挂包装拦截器，故为直存直取）。
 */
@Injectable()
export class CacheInterceptor implements MiniNestInterceptor {
  constructor(private readonly repo: RedisCacheRepo) {}

  async intercept(ctx: Context, next: () => Promise<any>): Promise<any> {
    // key 解析：声明制优先（对齐 trackBy：cacheMetadata 短路在方法检查之前）
    const route = ctx.state.route as
      | { controller: Function; handler: string }
      | undefined;
    const meta = route
      ? readCacheMeta(route.controller, route.handler)
      : undefined;

    let rawKey: string;
    if (meta?.key) {
      // ① 声明了 @CacheKey：开发者显式宣告"此方法可缓存"，方法不限（POST 查询合法）
      rawKey = typeof meta.key === "function" ? meta.key(ctx) : meta.key;
    } else if (ctx.method === "GET") {
      // ② 未声明 + GET：缺省 key = 完整 URL（含 query，天然区分不同查询）
      rawKey = `url:${ctx.url}`;
    } else {
      // ③ 未声明 + 写路径：方法判断在这里兜底，写操作直接放行（避免读到旧值）
      return next();
    }

    const key = `mini:cache:${rawKey}`;
    const cached = await this.repo.get(key);
    if (cached !== null) {
      ctx.set("x-cache", "HIT"); // 命中：响应头可见，handler 未执行
      return JSON.parse(cached);
    }

    ctx.set("x-cache", "MISS");
    const result = await next(); // 放行：这才是 handler 的真实执行
    // 回写失败只打警告（Repo 内部容错），不影响本次响应
    await this.repo.setex(key, meta?.ttl ?? 60, JSON.stringify(result));
    return result;
  }
}
