/**
 * 请求级链路追踪上下文（AsyncLocalStorage）。
 *
 * 在请求入口用 runWithTrace 包住整个处理链后，链路内任何层
 * （Middleware / Guard / Interceptor / Controller / Service）调用
 * LoggerService 打日志都会自动带上同一个 traceId —— 无需逐层传参。
 *
 * 这是"统一 Logger"的最后一块拼图：出口统一（pino JSON）+ 关联统一（traceId）。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface TraceStore {
  traceId: string;
  /** 当前用户：守卫（JWT/Session）认证成功后写入，任意层可读 */
  user?: unknown;
}

const storage = new AsyncLocalStorage<TraceStore>();

/**
 * 在新的 trace 上下文中执行 fn。
 * @param preset 可选：透传上游传来的 traceId（如网关/上游服务注入的 X-Request-Id），
 *               不传则自动生成 uuid。
 */
export function runWithTrace<T>(
  fn: () => Promise<T>,
  preset?: { traceId?: string },
): Promise<T> {
  const store: TraceStore = { traceId: preset?.traceId ?? randomUUID() };
  return storage.run(store, fn);
}

/** 取当前上下文的 traceId；不在任何 trace 上下文中（如启动期）返回 undefined */
export function getTraceId(): string | undefined {
  return storage.getStore()?.traceId;
}

/** 守卫认证成功后写入当前用户（请求级，请求结束随 ALS 上下文销毁） */
export function setRequestUser(user: unknown): void {
  const store = storage.getStore();
  if (store) store.user = user;
}

/** 任意层读取当前用户（对齐 @CurrentUser 的人体工学，待框架支持装饰器后可平移） */
export function getRequestUser<T = unknown>(): T | undefined {
  return storage.getStore()?.user as T | undefined;
}
