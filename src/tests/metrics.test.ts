/**
 * MetricsModule 测试：TrafficInterceptor 全站采集（QPS/耗时/状态码）+
 * /metrics 端点 Prometheus 文本暴露 + registry 单元语义。
 * 运行：npm test（构建后 node --test dist/tests/）
 */
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Controller, Get, HttpError, Module, Nest } from "../libs/nest";
import { MetricsRegistry, DURATION_BUCKETS } from "../modules/metrics/metrics.registry";
import { TrafficInterceptor } from "../modules/metrics/metrics.interceptor";
import { MetricsController } from "../modules/metrics/metrics.controller";

async function withServer(
  app: { listen(port: number): Promise<import("node:http").Server> },
  fn: (port: number) => Promise<void>,
) {
  const server = await app.listen(0);
  await new Promise<void>((r) => server.once("listening", r));
  const port = (server.address() as any).port as number;
  try {
    await fn(port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

@Controller("/m")
class MetricsTestController {
  @Get("/ok")
  ok() {
    return { ok: true };
  }

  @Get("/param/:id")
  param() {
    return { ok: true };
  }

  /** 抛 HttpError：异常穿透拦截器（错误计数）→ filter 兜底出 418 */
  @Get("/boom")
  boom() {
    throw new HttpError(418, "teapot");
  }
}

@Module({
  controllers: [MetricsTestController, MetricsController],
  providers: [MetricsRegistry, TrafficInterceptor],
})
class MetricsRoot {}

test("TrafficInterceptor 全站采集：成功/参数路由/错误路径全部落账", async () => {
  const app = Nest.create(MetricsRoot, {
    globalInterceptors: [TrafficInterceptor],
  });
  await withServer(app, async (port) => {
    const base = `http://127.0.0.1:${port}`;

    await (await fetch(`${base}/m/ok`)).json();
    await (await fetch(`${base}/m/param/42`)).json();
    const boom = await fetch(`${base}/m/boom`);
    assert.equal(boom.status, 418);

    // finish 事件在响应写出后触发（异步）——留一个事件循环拍让落账完成
    await new Promise((r) => setTimeout(r, 50));

    // 经 /metrics 端点读回（顺带验证暴露链路；本请求自身的计数在渲染之后，不在本次响应内）
    const text = await (await fetch(`${base}/metrics`)).text();

    // 计数器：状态码是终态（200/200/418），路径是路由模板（:id 未展开——基数防线）
    assert.match(text, /mini_http_requests_total\{.*method="GET".*path="\/m\/ok".*status="200"\} 1/);
    assert.match(text, /mini_http_requests_total\{.*path="\/m\/param\/:id".*status="200"\} 1/);
    assert.match(text, /mini_http_requests_total\{.*path="\/m\/boom".*status="418"\} 1/);
    // 错误计数：只记路径不加状态（告警按错误率算）
    assert.match(text, /mini_http_errors_total\{.*path="\/m\/boom"\} 1/);
    // 直方图：三请求各一条系列，sum/count 结构完整
    assert.match(text, /mini_http_request_duration_ms_count\{.*path="\/m\/ok"\} 1/);
    assert.match(text, /mini_http_request_duration_ms_bucket\{.*le="\+Inf"\} /);
    // TYPE 声明齐全
    assert.match(text, /# TYPE mini_http_requests_total counter/);
    assert.match(text, /# TYPE mini_http_errors_total counter/);
    assert.match(text, /# TYPE mini_http_request_duration_ms histogram/);
  });
});

test("MetricsRegistry 单元语义：同标签集聚合、le 累计桶、输出排序确定", () => {
  const registry = new MetricsRegistry();

  registry.increment("demo_total", { route: "/a" });
  registry.increment("demo_total", { route: "/a" });
  registry.increment("demo_total", { route: "/a" }); // 同标签集 ×3
  registry.increment("demo_total", { route: "/b" }); // 不同标签集独立系列
  assert.equal(registry.counterValue("demo_total", { route: "/a" }), 3);
  assert.equal(registry.counterValue("demo_total", { route: "/b" }), 1);

  // 直方图：le 语义「小于等于」——值 v 落入所有 bucket >= v 的累计桶
  registry.observe("demo_ms", { route: "/a" }, 30); // 落 50/100/... 桶，不落 5/10/25
  registry.observe("demo_ms", { route: "/a" }, 7); //  落 10/25/50/... 桶
  const summary = registry.histogramSummary("demo_ms", { route: "/a" })!;
  assert.equal(summary.count, 2);
  assert.equal(summary.sum, 37);

  const text = registry.render();
  // 桶计数正确：le=25 → 1（只有 7），le=50 → 2
  assert.match(text, /mini_demo_ms_bucket\{.*le="25"\} 1/);
  assert.match(text, /mini_demo_ms_bucket\{.*le="50"\} 2/);
  // 输出确定性：按指标名与标签键排序，重复渲染逐字节一致
  assert.equal(text, registry.render());
  assert.equal(DURATION_BUCKETS.length, 10);
});

test("空注册表渲染为空串（/metrics 在零流量时不产生伪输出）", () => {
  const registry = new MetricsRegistry();
  assert.equal(registry.render(), "");
});
