import {
  Body,
  Controller,
  Get,
  HttpError,
  Post,
  UseInterceptors,
} from "../../libs/nest";
import { TransformInterceptor } from "../interceptor/transform.interceptor";
import {
  IDEM_PROCESSING,
  IDEMPOTENT_PREFIX,
  IdempotencyService,
} from "./idempotent.service";
import { CreateTicketDto } from "./ticket.dto";
import { TicketService } from "./ticket.service";

/** 幂等窗口：占位 key 的存活时间（秒）——即"短时间内"的具体化 */
const IDEM_TTL = 30;

/**
 * 工单创建 + Redis 幂等防重（写路径，与声明式缓存互补的命令式场景）：
 *
 * 状态机：acquire(NX 原子占位) → 业务执行 → confirm(覆写为结果) / release(失败释放)
 * 重复请求两分支：占位还在 processing → 409 拒绝；已有结果 → 200 回放（replayed: true）。
 *
 * 响应形状（{ code, data } 包装）交给类级 TransformInterceptor——handler 只返回业务载荷；
 * 409/500 走 HttpError 异常链（过滤器直写），不经过拦截器的包装切点。
 *
 * 验证脚本：
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r1","title":"网络抖动导致的第一次提交"}'
 *   → { code:200, data:{ ticket:T-1, replayed:false } } 创建成功
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r1","title":"用户手抖又点了一次"}'
 *   → replayed:true，还是 T-1（回放上次结果，没有重复创建）
 *
 * # 并发重复提交（观察到"处理中"409）：A 拉长 3 秒窗口后在途，B 带同一 requestId 进来
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r2","title":"A","delayMs":3000}' &
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r2","title":"B"}'    → 409 正在处理中，请勿重复提交
 *
 * # 业务失败可重试：失败自动 release 占位，重试不被幂等锁拦住
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r3","title":"会失败的","simulateError":true}'   → 500
 * curl -X POST http://localhost:3000/tickets -H "content-type: application/json" \
 *      -d '{"requestId":"r3","title":"重试"}'   → 创建成功
 */
@Controller()
@UseInterceptors(TransformInterceptor) // 响应统一 { code, data } 包装（类引用需在本模块 providers 登记，可见性铁律）
export class TicketController {
  constructor(
    private readonly tickets: TicketService,
    private readonly idem: IdempotencyService,
  ) {}

  @Post("/tickets")
  async create(@Body() dto: CreateTicketDto) {
    const key = `${IDEMPOTENT_PREFIX}tickets:${dto.requestId}`;

    // 第一道闸：NX 原子占位。拿到 = 本次是"首次提交"；拿不到 = 短时间内已有同 requestId 进来
    const acquired = await this.idem.acquire(key, IDEM_TTL);
    if (!acquired) {
      const prev = await this.idem.lookup(key);
      if (prev === IDEM_PROCESSING) {
        // 占位还没 confirm/release → 上一个请求仍在途，属并发重复提交，直接拒绝
        throw new HttpError(409, `请求 ${dto.requestId} 正在处理中，请勿重复提交`);
      }
      // 已有结果 → TTL 窗口内的重复提交，回放上次结果（replayed: true 是"没重复创建"的铁证）
      return { ticket: JSON.parse(prev as string), replayed: true };
    }

    try {
      const ticket = await this.tickets.create(
        dto.title,
        dto.delayMs ?? 0,
        dto.simulateError ?? false,
      );
      await this.idem.confirm(key, ticket, IDEM_TTL);
      return { ticket, replayed: false };
    } catch (err) {
      // 业务失败 → 释放占位再上抛：不让"一次失败"把客户端锁死在幂等窗口里
      await this.idem.release(key);
      throw err;
    }
  }

  @Get("/tickets")
  list() {
    return this.tickets.findAll();
  }
}
