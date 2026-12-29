import type Redis from "ioredis";

/**
 * koa-session 外部 store 的 Redis 实现（生产形态）。
 *
 * 关键认知：外部 store 模式下 cookie 里只放 session id，数据全在服务端——
 * 这是"登出即失效 / 服务端过期 / 多实例共享会话"三个语义成立的前提
 * （默认 cookie-embedded 模式数据在客户端，旧 cookie 永远能还原）。
 *
 * 构造参数是惰性工厂而非实例：koa-session 的 store 挂载在 listen() 之前
 * （路由挂载前），但 Redis 客户端是装配产物——store 方法只在请求期被调用
 * （listen 之后），惰性解析正好卡在两者之间，还能与缓存模块共用同一连接。
 *
 * 容错策略：session 是登录态的正确性依赖，但 Redis 抖动时按"会话丢失"
 * 降级（get 失败 → 全员重新登录）仍好过整站 500——与缓存层 fail-open
 * 同一哲学，降级日志必须打。
 */
export class RedisSessionStore {
  private redis?: Redis;

  constructor(private readonly resolveClient: () => Redis) {}

  /** 惰性取客户端：首次请求时才从 DI 解析（组合根的鸡生蛋取舍） */
  private client(): Redis {
    return (this.redis ??= this.resolveClient());
  }

  /** 键空间前缀：与缓存键隔离，防 session flushall 之外的误删 */
  private key(id: string): string {
    return `sess:${id}`;
  }

  /** 请求期取会话：miss/故障 都返回 undefined → koa-session 建新会话 */
  async get(id: string): Promise<Record<string, any> | undefined> {
    try {
      const raw = await this.client().get(this.key(id));
      return raw ? (JSON.parse(raw) as Record<string, any>) : undefined;
    } catch (err: any) {
      console.warn(`[session] redis get 失败（按新会话处理）：${err.message}`);
      return undefined;
    }
  }

  /** 写回：JSON 落 Redis，TTL 对齐 maxAge（koa-session 已加 10s 余量） */
  async set(id: string, sess: Record<string, any>, maxAge: number): Promise<void> {
    const ttl = Math.ceil(maxAge / 1000);
    try {
      if (ttl > 0) {
        await this.client().set(this.key(id), JSON.stringify(sess), "EX", ttl);
      } else {
        await this.client().set(this.key(id), JSON.stringify(sess));
      }
    } catch (err: any) {
      console.warn(`[session] redis set 失败（本次写回跳过）：${err.message}`);
    }
  }

  /** 登出销毁：删 key 即失效——外部 store 模式下旧 cookie 只剩无效 id */
  async destroy(id: string): Promise<void> {
    try {
      await this.client().del(this.key(id));
    } catch (err: any) {
      console.warn(`[session] redis destroy 失败：${err.message}`);
    }
  }
}
