import { Body, Controller, Get, Post, Inject, UseInterceptors } from "../../libs/nest";
import { IsNotEmpty, IsString } from "class-validator";
import { CacheInterceptor } from "./cache.interceptor";
import { CacheKey, CacheTTL } from "./cache.decorators";
import { RedisCacheRepo } from "./redis.providers";

/** POST 查询的请求体（演示用最小 DTO）。必须定义在 controller 之前——
 * design:paramtypes 元数据在类装饰时就要引用它，放后面会踩 TDZ（Cannot access before initialization） */
export class SearchDto {
  @IsNotEmpty()
  @IsString()
  keyword!: string;
}

/**
 * 声明式缓存演示（对照实验设计）：
 *
 * ① GET /cache/time —— @UseInterceptors(CacheInterceptor) + @CacheKey + @CacheTTL(10)
 *    首次 x-cache: MISS（执行 handler），10 秒内重复请求 x-cache: HIT 且值不变；
 * ② GET /cache/raw —— 无任何缓存标记，每次都执行 handler（对照组）；
 * ③ GET /cache/raw —— 有 key 但无 TTL：走默认 60s，演示 TTL 缺省；
 * ④ POST /cache/search —— POST 查询缓存（声明制压过方法缺省，对齐 @nestjs/cache-manager）：
 *    key 必须把 body 拼进去，否则所有查询条件撞进同一份缓存；
 *    注意 JSON.stringify 对 key 顺序敏感——等价但字段顺序不同的 body 各自 miss（浪费一次回写，不算错误）；
 * ⑤ POST /cache/evict —— 手动注入 RedisCacheRepo 主动失效（写路径清缓存的范式），
 *    之后 GET /cache/time 回到 MISS + 新值。
 *
 * 验证脚本：
 * curl -i http://localhost:3000/cache/time        # MISS，记下 now 值
 * curl -i http://localhost:3000/cache/time        # HIT，now 与上次相同
 * curl http://localhost:3000/cache/raw            # 60s 内重复请求也命中
 * curl -X POST http://localhost:3000/cache/search -H "content-type: application/json" \
 *      -d '{"keyword":"手机"}'                    # MISS，记下 servedAt
 * curl -X POST http://localhost:3000/cache/search -H "content-type: application/json" \
 *      -d '{"keyword":"手机"}'                    # HIT，servedAt 不变（handler 未执行）
 * curl -X POST http://localhost:3000/cache/search -H "content-type: application/json" \
 *      -d '{"keyword":"电脑"}'                    # MISS（body 不同 → key 不同）
 * curl http://localhost:3000/cache/raw            # 未声明 + GET：URL 缺省 key 也缓存
 * curl -X POST http://localhost:3000/cache/evict  # 主动失效
 * curl -i http://localhost:3000/cache/time        # 回到 MISS，now 是新值
 */
@Controller("/cache")
@UseInterceptors(CacheInterceptor)
export class CacheController {
  constructor(private readonly repo: RedisCacheRepo) {}  @Get("/time")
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

  /**
   * 只声明 TTL 不声明 key：GET 走 URL 缺省 key（含 query，不同 query 各自独立）。
   * 对齐 Nest 语义：@CacheTTL 可以单独使用，key 缺省为请求 URL。
   */
  @Get("/url-default")
  @CacheTTL(10)
  urlDefault() {
    return { now: Date.now(), note: "key = 完整 URL（含 query）" };
  }

  /**
   * POST 查询缓存样本：@CacheKey 声明在，方法判断就让位（对齐 trackBy 的短路顺序）。
   * key 强制含 body——不同查询条件各自独立缓存；servedAt 是命中后 handler 未执行的铁证。
   */
  @Post("/search")
  @CacheKey((ctx) => `search:${JSON.stringify(ctx.request.body)}`)
  @CacheTTL(10)
  search(@Body() body: SearchDto) {
    return { keyword: body.keyword, servedAt: Date.now() };
  }

  @Post("/evict")
  async evict() {
    // 手动失效：写路径更新数据后清对应缓存 key（Spring @CacheEvict 的命令式对应物）
    await this.repo.del("mini:cache:time", "mini:cache:raw");
    return { evicted: ["mini:cache:time", "mini:cache:raw"] };
  }
}
