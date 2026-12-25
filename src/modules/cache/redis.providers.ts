import Redis from "ioredis";
import { Inject, Injectable } from "../../libs/nest";

/**
 * Redis 缓存层（应用层能力包）：
 * - REDIS_OPTION → REDIS_CLIENT（useFactory 真实连接）→ RedisCacheRepo（useClass 门面）
 * - 消费方有两个形态：手动注入 RedisCacheRepo（见 CacheController 的 evict），
 *   或经 CacheInterceptor + @CacheKey/@CacheTTL 声明式缓存（见 cache.controller.ts）
 */

export interface RedisOption {
  host: string;
  port: number;
  password?: string;
}

/**
 * async useFactory：创建 ioredis 客户端。
 * error 事件必须监听——ioredis 断连时 error 无人接会以未捕获异常炸掉进程；
 * 容错策略：连接故障只打警告，缓存层静默降级为"永远 miss"，业务请求不受影响。
 */
export async function createRedisClient(option: RedisOption): Promise<Redis> {
  const client = new Redis({ ...option, maxRetriesPerRequest: 2 });
  client.on("error", (err) => {
    console.warn(`[redis] 连接异常（缓存降级为直查）：${err.message}`);
  });
  return client;
}

/**
 * 缓存门面：JSON 序列化 + 全链路容错。
 * get/set/del 任何失败都只打警告、按 miss 处理——缓存是加速层，不是正确性依赖。
 */
@Injectable()
export class RedisCacheRepo {
  constructor(@Inject("REDIS_CLIENT") private readonly client: Redis) {}

  async get(key: string): Promise<string | null> {
    try {
      return await this.client.get(key);
    } catch (err: any) {
      console.warn(`[redis] get ${key} 失败（按 miss 处理）：${err.message}`);
      return null;
    }
  }

  async setex(key: string, seconds: number, value: string): Promise<void> {
    try {
      await this.client.setex(key, seconds, value);
    } catch (err: any) {
      console.warn(`[redis] setex ${key} 失败（跳过回写）：${err.message}`);
    }
  }

  async del(...keys: string[]): Promise<void> {
    try {
      if (keys.length > 0) await this.client.del(...keys);
    } catch (err: any) {
      console.warn(`[redis] del ${keys.join(",")} 失败：${err.message}`);
    }
  }
}

/** 类作 token 的装配样本（AppController 演示用，与缓存层无关联） */
export class TestClassToken {}
