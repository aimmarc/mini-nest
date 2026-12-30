/**
 * MetricsModule：可观测性能力包（对齐 @nestjs/metrics / prom-client 装配形态）。
 *
 * 三件套：MetricsRegistry（进程内聚合）+ TrafficInterceptor（采集切点）+
 * MetricsController（/metrics 暴露）。导出 TrafficInterceptor 与 MetricsRegistry——
 * 前者经 Nest.create 的 globalInterceptors 注册为全站横切（类引用走根模块
 * 语境 DI，必须可从根模块可见），后者供业务做自定义业务指标（缓存命中率等）。
 */
import { Module } from "../../libs/nest";
import { MetricsController } from "./metrics.controller";
import { MetricsRegistry } from "./metrics.registry";
import { TrafficInterceptor } from "./metrics.interceptor";

@Module({
  controllers: [MetricsController],
  providers: [MetricsRegistry, TrafficInterceptor],
  exports: [MetricsRegistry, TrafficInterceptor],
})
export class MetricsModule {}
