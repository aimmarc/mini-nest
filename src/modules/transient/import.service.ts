import { Injectable, Scope } from "../../libs/nest";
import { ImportContext } from "./import-context.provider";

/**
 * 第二个瞬态注入点：请求级服务自己注入一份 ImportContext。
 *
 * 它与 TransientController 注入的那份是【两个不同实例】——
 * controller 往自己的缓冲区写数据，这个服务看不到；反之亦然。
 * 这正是 TRANSIENT 与 REQUEST 的分水岭：REQUEST scope 下
 * controller 与服务共享同一份（见 request 模块的 /request/count），
 * TRANSIENT 下即使同一请求内也各是各的。
 */
@Injectable({ scope: Scope.REQUEST })
export class ImportService {
  constructor(private readonly context: ImportContext) {}

  /** 自己那份瞬态实例的身份证 */
  get batchId(): string {
    return this.context.batchId;
  }

  /** 自己那份缓冲区的行数（controller 的写入不影响这里） */
  get size(): number {
    return this.context.size;
  }
}
