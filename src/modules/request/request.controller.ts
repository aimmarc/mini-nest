import { Body, Controller, Get, Param, Post } from "../../libs/nest";
import { RequestCache } from "./request-cache.provider";
import { RequestContextService } from "./request-context.service";
import { RequestProvider } from "./request.provider";

/**
 * scope 使用样本控制器：三条路由分别演示 REQUEST scope 的三种可观察行为。
 *
 * 验证方式（服务启动后）：
 *   curl -H "x-trace-id: abc-123" http://localhost:3000/request/trace
 *     → traceId 回显 abc-123（REQUEST token 注入的是活 ctx 引用）
 *
 *   curl http://localhost:3000/request/count          # → count: 1, viaService: 1
 *   curl http://localhost:3000/request/count          # → 仍然是 1（跨请求归零）
 *     → 同一请求内 controller 与 RequestContextService 读到同一个
 *       RequestCache（viaService 证明「请求内同一」）；连续两次请求
 *       都是 1 证明「每请求重建」
 *
 *   curl -X POST http://localhost:3000/request/cache \
 *        -H "content-type: application/json" -d '{"key":"k","value":"v"}'
 *     → 写入本请求的缓存，配合 GET /request/cache/:key 在同一请求内……
 *       注意 HTTP 是无状态的：每次 curl 都是新请求，缓存必然已清空
 *       （返回 { exists: false } 恰好又是「每请求重建」的证明）
 */
@Controller("request")
export class RequestController {
  constructor(
    /** REQUEST token 注入：拿到本次请求的 Koa ctx */
    private readonly requestProvider: RequestProvider,
    /** 无 ctx 的请求级依赖：本请求的临时状态容器 */
    private readonly requestCache: RequestCache,
    /** 第二个请求级消费方：验证与 controller 注入的是同一个 RequestCache */
    private readonly contextService: RequestContextService,
  ) {}

  /** REQUEST token：请求头经 ctx 回显 */
  @Get("/trace")
  trace() {
    return {
      traceId: this.requestProvider.traceId,
      path: this.requestProvider.path,
    };
  }

  /** 请求内同一 + 每请求重建：计数经两条注入路径读写同一个缓存 */
  @Get("/count")
  count() {
    const next = Number(this.requestCache.get("count") ?? 0) + 1;
    this.requestCache.set("count", next);
    return {
      count: next,
      viaService: this.contextService.read("count"), // 请求内同一 → 与 count 相等
    };
  }

  /** 每请求重建：跨请求写入必然丢失 */
  @Post("/cache")
  write(@Body("key") key: string, @Body("value") value: string) {
    this.requestCache.set(key, value);
    return { written: key };
  }

  @Get("/cache/:key")
  read(@Param("key") key: string) {
    return { key, exists: this.requestCache.get(key) !== undefined };
  }
}
