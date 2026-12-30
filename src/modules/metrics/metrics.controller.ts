/**
 * MetricsController：/metrics 端点——Prometheus 文本格式暴露。
 *
 * 真实部署由 Prometheus 定时抓取（pull 模型），端点只读注册表渲染、
 * 不做任何聚合计算（render 是 O(系列数) 的纯拼接，抓取频率 15s 级，零压力）。
 * Content-Type 用 Prometheus 约定的 text/plain（版本参数可省，抓取器兼容）。
 */
import { Controller, Get } from "../../libs/nest";
import { MetricsRegistry } from "./metrics.registry";

@Controller()
export class MetricsController {
  constructor(private readonly registry: MetricsRegistry) {}

  @Get("/metrics")
  expose(): string {
    return this.registry.render();
  }
}
