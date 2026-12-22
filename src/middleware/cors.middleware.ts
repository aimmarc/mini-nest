import { IncomingMessage, ServerResponse } from "node:http";
import { Injectable, MiniNestMiddleware } from "../libs/nest";

/**
 * CORS 中间件（完整逻辑）：
 * - 无 Origin 头 → 同源请求或非浏览器环境（curl / 服务间调用），CORS 无意义，直接放行
 * - 简单请求 → 回显 Origin + 允许 credentials + Vary: Origin
 * - 预检请求（OPTIONS + Access-Control-Request-Method）→ 就地 204 应答，刻意不调 next：
 *   响应已终结，框架检测到 finish 事件即短路，守卫与 handler 不执行
 */
@Injectable()
export class CorsMiddleware implements MiniNestMiddleware {
  /** 预检结果可被浏览器缓存的秒数：一天内同源跨域不再重复发 OPTIONS */
  private static readonly MAX_AGE_SECONDS = 86400;

  /** 允许的 HTTP 方法（与框架路由支持的方法对齐） */
  private static readonly ALLOWED_METHODS = "GET,POST,PUT,DELETE,PATCH,OPTIONS";

  use(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ): void {
    const origin = req.headers.origin;

    // 无 Origin：CORS 只对跨域浏览器请求有意义，其余直接放行
    if (!origin) return next();

    // 回显具体 Origin 而非 *：* 与 Allow-Credentials 在浏览器侧互斥
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    // Origin 参与了响应决策，代理/CDN 缓存必须按 Origin 区分版本
    res.setHeader("Vary", "Origin");

    const requestMethod = req.headers["access-control-request-method"];
    const isPreflight = req.method === "OPTIONS" && Boolean(requestMethod);
    if (isPreflight) {
      res.setHeader("Access-Control-Allow-Methods", CorsMiddleware.ALLOWED_METHODS);
      // 按预检实际申请的头部白名单放行，不预设过宽集合
      const requestHeaders = req.headers["access-control-request-headers"];
      const allowHeaders = Array.isArray(requestHeaders)
        ? requestHeaders.join(",")
        : (requestHeaders ?? "");
      res.setHeader("Access-Control-Allow-Headers", allowHeaders);
      res.setHeader("Access-Control-Max-Age", String(CorsMiddleware.MAX_AGE_SECONDS));
      res.statusCode = 204; // 204 No Content：预检只关心头部，无响应体
      res.end();
      return; // 刻意不调 next：短路信号由框架从响应终结状态推断
    }

    next();
  }
}
