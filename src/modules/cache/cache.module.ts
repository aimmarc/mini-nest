import { MiniNestModule, Module } from "../../libs/nest";
import { CacheController } from "./cache.controller";
import { CacheInterceptor } from "./cache.interceptor";
import { RedisCacheRepo, createRedisClient } from "./redis.providers";

/**
 * 缓存模块：Redis 装配（useFactory 真实连接）+ 声明式缓存能力（拦截器 + 门面）。
 *
 * token 装配链：REDIS_OPTION（useValue）→ REDIS_CLIENT（useFactory async）→
 * RedisCacheRepo（useClass，@Inject(REDIS_CLIENT) 注入客户端）。
 * host/port 可改由 ConfigService 注入（配置模块已 isGlobal），样本里用字面值保持简单。
 */
@Module({
  controllers: [CacheController],
  providers: [
    CacheInterceptor, // 声明式缓存的执行体（被 @UseInterceptors 引用）
    RedisCacheRepo, // 缓存门面（手动失效路径 + 拦截器内部依赖）
    {
      provide: "REDIS_OPTION",
      useValue: { host: "127.0.0.1", port: 6379 },
    },
    {
      provide: "REDIS_CLIENT",
      inject: ["REDIS_OPTION"],
      useFactory: createRedisClient,
    },
  ],
  exports: [CacheInterceptor, RedisCacheRepo, "REDIS_CLIENT"], // 跨模块复用：拦截器 / 门面 / 原生客户端三种消费形态
})
export class CacheModule implements MiniNestModule {}
