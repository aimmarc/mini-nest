import Redis from "ioredis";
import { Inject, Injectable } from "../../libs/nest";

/**
 * Redis 幂等控制器（写路径防重复提交）——与缓存模块刻意形成一组对照：
 *
 * 容错策略相反：缓存是加速层，挂了按 miss 降级直查（fail-open，见 redis.providers.ts）；
 * 幂等是**正确性依赖**，Redis 挂了宁可让请求失败，也不能放行重复创建（fail-closed），
 * 所以这里直接用 REDIS_CLIENT 原生客户端、不做任何容错包装——异常上抛落 500。
 *
 * 核心机制：SET key value EX ttl NX（原子命令，无 get-then-set 竞态窗口）。
 * 生命周期三态：acquire 占位（processing）→ confirm 覆写为业务结果 / release 释放占位；
 * 就算进程在占位后崩溃，EX 到期自动释放——TTL 就是兜底的"死亡仪式"。
 */

/** 幂等键统一前缀（与缓存 mini:cache: 平行的第二命名空间） */
export const IDEMPOTENT_PREFIX = "mini:idempotent:";

/** 占位值：key 存在且等于此值 = 业务正在处理中 */
export const IDEM_PROCESSING = "__processing__";

@Injectable()
export class IdempotencyService {
  constructor(@Inject("REDIS_CLIENT") private readonly client: Redis) {}

  /**
   * 原子占位：只在 key 不存在时写入（NX）。
   * 返回 true = 本次请求是首次提交；false = 短时间内已有同 requestId 的请求进来。
   * 并发打到同一 requestId 的多个请求，只有一个能拿到 true——防重就靠这一步。
   */
  async acquire(key: string, ttlSeconds: number): Promise<boolean> {
    const ok = await this.client.set(key, IDEM_PROCESSING, "EX", ttlSeconds, "NX");
    return ok === "OK";
  }

  /** 业务成功后调用：占位值覆写为业务结果，TTL 窗口内的重复请求直接回放这个结果 */
  async confirm(key: string, result: unknown, ttlSeconds: number): Promise<void> {
    await this.client.set(key, JSON.stringify(result), "EX", ttlSeconds);
  }

  /** 业务失败后调用：释放占位，允许客户端用同一 requestId 重试 */
  async release(key: string): Promise<void> {
    await this.client.del(key);
  }

  /** 查询占位当前值（processing / 业务结果 JSON） */
  async lookup(key: string): Promise<string | null> {
    return this.client.get(key);
  }
}
