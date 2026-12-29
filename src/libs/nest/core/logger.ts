import { LoggerService } from "../types";

/**
 * 框架内置兜底 logger（日志槽位的默认值，自举铁律的载体）：
 *
 * 1. 零依赖：只用语言原生 console，不 import 任何被框架管理的东西——
 *    装配期恰恰是故障高发时刻（模块找不到、构造器抛异常），此时
 *    用户的 logger 可能本身 new 不出来，报错基础设施必须比一切
 *    被管理的东西更底层（故障报告系统不依赖它要报告的对象）
 * 2. 横切层契约：自身永不抛——emit 全程 try/catch，console 挂了就降级
 * 3. console 原生安全打印循环引用对象，无需手动序列化
 */
export class ConsoleLogger implements LoggerService {
  log(data: unknown, context?: string): void {
    this.emit("log", data, context);
  }

  debug(data: unknown, context?: string): void {
    this.emit("debug", data, context);
  }

  info(data: unknown, context?: string): void {
    this.emit("info", data, context);
  }

  warn(data: unknown, context?: string): void {
    this.emit("warn", data, context);
  }

  error(data: unknown, context?: string): void {
    this.emit("error", data, context);
  }

  private emit(
    method: "log" | "debug" | "info" | "warn" | "error",
    data: unknown,
    context?: string,
  ) {
    try {
      const prefix = context ? `[${context}]` : "";
      if (data instanceof Error) {
        console[method](prefix, data.stack ?? data.message);
        return;
      }
      console[method](prefix, data);
    } catch (e) {
      // 日志系统自身故障绝不升级为业务故障
      console.error("[console-logger 自身故障，降级]", e);
    }
  }
}
