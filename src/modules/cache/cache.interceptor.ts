import { Context } from "koa";
import { Injectable, MiniNestInterceptor } from "../../libs/nest";
import { RedisCacheRepo } from "./redis.providers";
import { readCacheMeta } from "./cache.decorators";

/**
 * 缓存拦截器：环绕式两切点的声明式缓存（路线一，Nest 官方 CacheInterceptor 的同构物）。
 *
 * 切点一（await 之前）：GET + 有 @CacheKey 标记 → 查 Redis，命中短路返回（不执行 handler）；
 * 切点二（await 恢复后）：miss → 放行拿 handler 结果 → SETEX 回写 → 返回。
 *
 * 生效条件（三者缺一则直接放行，零缓存开销）：
 * - 请求是 GET（写请求不缓存，避免读脏）；
 * - 当前路由有 @CacheKey 标记（经 ctx.state.route 回查方法元数据）；
 * - Redis 可用（Repo 容错：故障静默降级为永远 miss）。
 *
 * 注意与 TransformInterceptor 的嵌套顺序：本拦截器缓存的是 `await next()` 的
 * 落定值——若外层还有响应包装拦截器，缓存的是原始数据、每次响应仍经外层包装，
 * 语义一致（本项目的 CacheController 不挂包装拦截器，故为直存直取）。
 */
@Injectable()
export class CacheInterceptor implements MiniNestInterceptor {
  constructor(private readonly repo: RedisCacheRepo) {}

  async intercept(ctx: Context, next: () => Promise<any>): Promise<any> {
    // 只缓存读请求：写操作直接放行（命中判断也跳过，避免读到旧值）
    if (ctx.method !== "GET") return next();

    // 经分发期转投的路由上下文回查方法元数据（@CacheKey/@CacheTTL 记账处）
    const route = ctx.state.route as
      | { controller: Function; handler: string }
      | undefined;
    const meta = route
      ? readCacheMeta(route.controller, route.handler)
      : undefined;
    if (!meta?.key) return next();

    const rawKey = typeof meta.key === "function" ? meta.key(ctx) : meta.key;
    const key = `mini:cache:${rawKey}`;
    const cached = await this.repo.get(key);
    if (cached !== null) {
      ctx.set("x-cache", "HIT"); // 命中：响应头可见，handler 未执行
      return JSON.parse(cached);
    }

    ctx.set("x-cache", "MISS");
    const result = await next(); // 放行：这才是 handler 的真实执行
    // 回写失败只打警告（Repo 内部容错），不影响本次响应
    await this.repo.setex(key, meta.ttl ?? 60, JSON.stringify(result));
    return result;
  }
}
