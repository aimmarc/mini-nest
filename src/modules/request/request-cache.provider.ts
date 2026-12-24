import { Injectable, Scope } from "../../libs/nest";

/**
 * 请求级缓存：不注入 REQUEST 的请求级 provider 样本。
 *
 * 演示 scope 与 REQUEST token 的正交性——本类声明为 REQUEST scope
 * 只是为了「每请求一份干净状态」，全程不接触请求对象。
 *
 * 生命周期承诺（由框架 scope 机制兑现）：
 * 1. 每请求重建    → 请求间互不可见，计数/暂存天然归零
 * 2. 请求内同一    → 同一请求内的多个注入点（本模块的 controller 与
 *                    RequestContextService）拿到的是同一个实例
 */
@Injectable({ scope: Scope.REQUEST })
export class RequestCache {
  private store = new Map<string, unknown>();

  set(key: string, value: unknown): void {
    this.store.set(key, value);
  }

  get(key: string): unknown {
    return this.store.get(key);
  }
}
