import { Body, Controller, Get, Post, Inject, UseInterceptors } from "../../libs/nest";
import { CacheInterceptor } from "./cache.interceptor";
import { CacheKey, CacheTTL } from "./cache.decorators";
import { RedisCacheRepo } from "./redis.providers";

/**
 * 声明式缓存演示（对照实验设计）：
 *
 * ① GET /cache/time —— @UseInterceptors(CacheInterceptor) + @CacheKey + @CacheTTL(10)
 *    首次 x-cache: MISS（执行 handler），10 秒内重复请求 x-cache: HIT 且值不变；
 * ② GET /cache/raw —— 无任何缓存标记，每次都执行 handler（对照组）；
 * ③ POST /cache/evict —— 手动注入 RedisCacheRepo 主动失效（写路径清缓存的范式），
 *    之后 GET /cache/time 回到 MISS + 新值。
 *
 * 验证脚本：
 * curl -i http://localhost:3000/cache/time        # MISS，记下 now 值
 * curl -i http://localhost:3000/cache/time        # HIT，now 与上次相同
 * curl http://localhost:3000/cache/raw            # 每次都不同
 * curl -X POST http://localhost:3000/cache/evict  # 主动失效
 * curl -i http://localhost:3000/cache/time        # 回到 MISS，now 是新值
 */
@Controller("/cache")
@UseInterceptors(CacheInterceptor)
export class CacheController {
  constructor(private readonly repo: RedisCacheRepo) {}

  @Get("/time")
  @CacheKey("time")
  @CacheTTL(10)
  time() {
    // 每次调用都产出新值——若响应值不变，只能是缓存命中，证明 handler 没执行
    return { now: Date.now(), ttl: "10s" };
  }

  @Get("/raw")
  @CacheKey("raw") // 有 key 但无 TTL：走默认 60s，演示 TTL 缺省
  raw() {
    return { now: Date.now(), note: "60s 内重复请求也会命中" };
  }

  @Post("/evict")
  async evict() {
    // 手动失效：写路径更新数据后清对应缓存 key（Spring @CacheEvict 的命令式对应物）
    await this.repo.del("mini:cache:time", "mini:cache:raw");
    return { evicted: ["mini:cache:time", "mini:cache:raw"] };
  }
}
