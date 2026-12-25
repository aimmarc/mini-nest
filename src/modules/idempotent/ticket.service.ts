import { HttpError, Injectable } from "../../libs/nest";

export interface Ticket {
  id: string;
  title: string;
  status: "open";
  createdAt: number;
}

/**
 * 工单内存仓（演示用，替代真库）。
 * 刻意保持纯业务——防重逻辑在 IdempotencyService 和 controller 的编排里，
 * 这里对幂等一无所知：这正是"防重"与"业务"分离的意义（业务实现换真库时防重层一行不动）。
 */
@Injectable()
export class TicketService {
  private seq = 0;
  private readonly store = new Map<string, Ticket>();

  async create(title: string, delayMs = 0, simulateError = false): Promise<Ticket> {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs)); // 拉长处理窗口，便于观察"处理中"
    if (simulateError) throw new HttpError(500, "模拟业务失败（占位已释放，同一 requestId 可重试）");
    const ticket: Ticket = {
      id: `T${++this.seq}`,
      title,
      status: "open",
      createdAt: Date.now(),
    };
    this.store.set(ticket.id, ticket);
    return ticket;
  }

  findAll(): Ticket[] {
    return [...this.store.values()];
  }
}
