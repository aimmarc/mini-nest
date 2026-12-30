/**
 * TrafficInterceptor：流量采集拦截器——配 globalInterceptors / useGlobalInterceptors
 * 全站生效，QPS / 耗时 / 状态码分布在此一个切点全部落账。
 *
 * 关键时序：为什么不用「await next() 之后读 ctx.status」——
 * 框架分发器在 runInterceptors 返回**之后**才写 ctx.body（resolveResponseBody），
 * Koa 对 status=404 + body 非空才自动置 200——此刻读到的还是默认 404，必然错。
 * 改用 res 的 finish 事件：响应真正写出后触发，ctx.res.statusCode 是终态
 * （handler 正常返回 → 200；下游抛错被 filter 兜底 → 对应状态码），耗时也
 * 顺带覆盖到序列化与传输段——比「handler 执行时间」更贴近用户体感。
 *
 * 错误计数走 catch 通道：http_errors_total 与状态无关地记一次「该路由出过错」，
 * 供告警按错误率阈值触发；同时异常原样 rethrow——拦截器只观测不吞错。
 *
 * 前置语义：拦截器位于守卫之后（框架请求生命周期）——被中间件短路 / 守卫
 * 拒绝的请求不经过本拦截器，统计口径天然是「通过准入的请求」。
 */
import type { Context } from "koa";
import { Injectable } from "../../libs/nest";
import { MiniNestInterceptor } from "../../libs/nest";
import { MetricsRegistry } from "./metrics.registry";

/** 采集标签：路由模板（ctx.state.route.url，:param 未展开）兜底真实路径（404 等无路由请求） */
function labelsOf(ctx: Context): Record<string, string> {
  const route = (ctx.state as any).route as { url?: string } | undefined;
  return { method: ctx.method, path: route?.url ?? ctx.path };
}

@Injectable()
export class TrafficInterceptor implements MiniNestInterceptor {
  constructor(private readonly registry: MetricsRegistry) {}

  async intercept(ctx: Context, next: () => Promise<any>): Promise<any> {
    const start = performance.now();
    const labels = labelsOf(ctx);
    // finish 每请求一次性触发；同请求重复注册不可能（拦截器链只走一遍）
    ctx.res.once("finish", () => {
      const durationMs = performance.now() - start;
      this.registry.increment("http_requests_total", {
        ...labels,
        status: String(ctx.res.statusCode),
      });
      this.registry.observe("http_request_duration_ms", labels, durationMs);
    });
    try {
      // await 而非 .catch：下游 handler 可能是同步返回（框架洋葱靠 await 兜平），
      // next() 的返回值不保证是 Promise
      return await next();
    } catch (err) {
      this.registry.increment("http_errors_total", labels);
      throw err; // 只观测不吞错：异常继续穿透到 filter 兜底链
    }
  }
}
