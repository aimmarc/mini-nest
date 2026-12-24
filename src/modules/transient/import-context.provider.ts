import { Injectable, Scope } from "../../libs/nest";
import { randomUUID } from "node:crypto";

/**
 * 瞬态作用域样本：每个注入点都拿到一个全新的 ImportContext，不进任何仓。
 *
 * 与 REQUEST scope 的对照——
 * - REQUEST：同一请求内多处注入拿到【同一个】实例（请求内同一）
 * - TRANSIENT：同一请求内多处注入拿到【多个独立】实例（各是各的）
 *
 * 典型场景：每个消费方要一份独立的、可变的附属状态（如导入任务的
 * 行缓冲区）——服务 A 导入商品、服务 B 导入订单，各自的批次互不串扰。
 */
@Injectable({ scope: Scope.TRANSIENT })
export class ImportContext {
  /** 实例身份证：验证「不同注入点拿到的是不同实例」的可观察标记 */
  readonly batchId = randomUUID().slice(0, 8);

  private rows: string[] = [];

  add(row: string): void {
    this.rows.push(row);
  }

  get size(): number {
    return this.rows.length;
  }
}
