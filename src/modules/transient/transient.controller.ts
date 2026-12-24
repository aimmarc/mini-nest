import { Body, Controller, Get, Post } from "../../libs/nest";
import { ImportContext } from "./import-context.provider";
import { ImportService } from "./import.service";

/**
 * TRANSIENT scope 使用样本控制器：两条路由演示瞬态语义的可观察行为。
 *
 * 注意本控制器【没有声明任何 scope】——它被框架自动判定为请求级
 * （effectiveScope 沿依赖子树传染：直接依赖 ImportContext 是 TRANSIENT、
 * ImportService 是 REQUEST，消费方必须请求期物化才能合法持有它们），
 * 路由表存配方，每次请求现场建树。
 *
 * 验证方式（服务启动后）：
 *   curl http://localhost:3000/transient/ids
 *     → { direct: "a1b2c3d4", viaService: "e5f6a7b8", same: false }
 *     → 同一请求内两个注入点拿到的是两个不同实例（same 恒为 false）
 *
 *   curl -X POST http://localhost:3000/transient/rows \
 *        -H "content-type: application/json" -d '{"row":"商品A"}'
 *     → { directCount: 1, viaServiceCount: 0 }
 *     → 写入只进了 controller 那份缓冲区，服务的缓冲区独立（0 证明隔离）
 *     → 连续多次请求 directCount 恒为 1：实例随请求帧消亡，每请求重建
 */
@Controller("transient")
export class TransientController {
  constructor(
    /** 注入点一：controller 自己的瞬态批次缓冲 */
    private readonly direct: ImportContext,
    /** 注入点二：经请求级服务持有的【另一份】瞬态批次缓冲 */
    private readonly importService: ImportService,
  ) {}

  /** 两个注入点的实例身份证：same 恒为 false，证明瞬态不共享 */
  @Get("/ids")
  ids() {
    const direct = this.direct.batchId;
    const viaService = this.importService.batchId;
    return { direct, viaService, same: direct === viaService };
  }

  /** 写入隔离：加进 controller 的缓冲区，服务的缓冲区纹丝不动 */
  @Post("/rows")
  add(@Body("row") row: string) {
    this.direct.add(row);
    return {
      directCount: this.direct.size,
      viaServiceCount: this.importService.size,
    };
  }
}
