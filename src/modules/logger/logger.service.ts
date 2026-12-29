/**
 * 统一日志服务（升级版）：
 *
 * 1. 四级方法 debug / info / warn / error；log 保留为 info 别名（向后兼容旧调用）
 * 2. 自动附加 traceId —— 请求经 runWithTrace 包裹后，链路内所有层打的日志
 *    都带同一个 traceId（AsyncLocalStorage 提供，无需逐层传参）
 * 3. 第二参数 context 为日志来源组件名（pino child 落到 module 字段）——
 *    对应"框架层"组件（Guard / Interceptor / Filter）打日志时标识自己
 * 4. Error 对象自动展平为 name + message + stack，避免 JSON 序列化丢栈
 * 5. 日志级别由 LOG_LEVEL 环境变量控制（默认 info），输出 stdout JSON
 *    → 容器化部署后 docker logs 直接可见，可被 Promtail/Loki 采集
 *
 * 注意：构造函数仍注入 Logger2Service —— 这条 DI 依赖链是教学样本，保持不动。
 */
import pino from "pino";
import { Injectable, LoggerService as LoggerContract } from "../../libs/nest";
import { Logger2Service } from "./logger2.service";
import { getTraceId } from "./trace.context";

type Level = "debug" | "info" | "warn" | "error";

@Injectable()
export class LoggerService implements LoggerContract {
  /** 内部 pino 实例。public：测试时可替换 sink 捕获输出（生产不用碰） */
  root: pino.Logger;

  constructor(readonly logger2Service: Logger2Service) {
    this.root = pino({ level: process.env.LOG_LEVEL ?? "info" });
  }

  /** 兼容旧签名：log(data)。现扩展第二参数 context（组件名） */
  log(data: unknown, context?: string) {
    this.emit("info", data, context);
  }

  debug(data: unknown, context?: string) {
    this.emit("debug", data, context);
  }

  info(data: unknown, context?: string) {
    this.emit("info", data, context);
  }

  warn(data: unknown, context?: string) {
    this.emit("warn", data, context);
  }

  error(data: unknown, context?: string) {
    this.emit("error", data, context);
  }

  private emit(level: Level, data: unknown, context?: string) {
    const target = context ? this.root.child({ module: context }) : this.root;
    target[level](this.buildPayload(data));
  }

  /** 组装最终 JSON：业务字段 + traceId + Error 展平 */
  private buildPayload(data: unknown): Record<string, any> {
    let payload: Record<string, any>;

    if (data instanceof Error) {
      payload = { name: data.name, message: data.message, stack: data.stack };
    } else if (data && typeof data === "object") {
      payload = { ...(data as Record<string, any>) };
      // 字段里藏了 Error 也顺手展平（如 catch 后 { err } 传进来）
      for (const key of Object.keys(payload)) {
        if (payload[key] instanceof Error) {
          const e = payload[key] as Error;
          payload[key] = {
            name: e.name,
            message: e.message,
            stack: e.stack,
          };
        }
      }
    } else {
      payload = { value: data }; // 字符串/数字等裸值包一层，保持结构化
    }

    const traceId = getTraceId();
    if (traceId) payload.traceId = traceId;
    return payload;
  }
}
