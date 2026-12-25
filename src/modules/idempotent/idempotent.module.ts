import { MiniNestModule, Module } from "../../libs/nest";
import { CacheModule } from "../cache/cache.module";
import { TransformInterceptor } from "../interceptor/transform.interceptor";
import { IdempotencyService } from "./idempotent.service";
import { TicketController } from "./ticket.controller";
import { TicketService } from "./ticket.service";

/**
 * 幂等防重模块（写路径）：imports CacheModule 复用 REDIS_CLIENT（exports 第三形态——
 * 原生客户端 token），演示"同一 Redis 实例、两种相反的容错策略"：
 * 缓存 fail-open（挂了降级直查），幂等 fail-closed（挂了宁可 500 也不放行重复）。
 */
@Module({
  imports: [CacheModule],
  controllers: [TicketController],
  // TransformInterceptor 是类引用，走 DI 物化——可见性铁律要求登记在消费方模块
  // （根模块那份服务于 AppController，本模块自己登记一份；拦截器无状态，双实例无副作用）
  providers: [IdempotencyService, TicketService, TransformInterceptor],
})
export class IdempotentModule implements MiniNestModule {}
