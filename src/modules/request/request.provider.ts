import { Context } from "koa";
import { Inject, Injectable, REQUEST, Scope } from "../../libs/nest";

/**
 * 请求上下文提供者：REQUEST token 的使用样本。
 *
 * - scope: Scope.REQUEST → 每个请求物化一个新实例，请求结束引用丢弃（GC 回收）
 * - @Inject(REQUEST)      → 参数位由框架在请求期注入当前 Koa Context（引用，
 *                           注入后 handler 对 ctx 的后续修改本实例全部可见）
 *
 * 注意两个概念的正交性：REQUEST scope 管「实例什么时候出生/死亡」，
 * REQUEST token 管「实例怎么拿到请求对象」——本类两者都用了，但它们互不依赖：
 * 一个请求级 provider 完全可以不注入 REQUEST（见 request-cache.provider.ts）。
 */
@Injectable({ scope: Scope.REQUEST })
export class RequestProvider {
  constructor(@Inject(REQUEST) private readonly ctx: Context) {}

  /** 链路追踪：客户端带 x-trace-id 就回显，没带归为 anonymous */
  get traceId(): string {
    return (this.ctx.headers["x-trace-id"] as string) ?? "anonymous";
  }

  /** 本次请求的路径（演示 ctx 是活的引用，不只是构造瞬间的快照） */
  get path(): string {
    return this.ctx.path;
  }
}
