import { Injectable, Scope } from "../../libs/nest";
import { RequestCache } from "./request-cache.provider";

/**
 * 请求级服务：演示「请求内同一」的第二个消费方。
 *
 * 它与 RequestController 各自注入 RequestCache——scope 机制保证
 * 同一请求内两处拿到同一个实例：controller 写入的值，这里读得到。
 * （跨请求则各是各的实例——这正是 scope 为 REQUEST 的含义）
 */
@Injectable({ scope: Scope.REQUEST })
export class RequestContextService {
  constructor(private readonly cache: RequestCache) {}

  /** 读 controller 通过它自己那个注入点写入的值 */
  read(key: string): unknown {
    return this.cache.get(key);
  }
}
