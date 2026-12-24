import { MiniNestModule, Module } from "../../libs/nest";
import { ImportContext } from "./import-context.provider";
import { ImportService } from "./import.service";
import { TransientController } from "./transient.controller";

/**
 * TRANSIENT scope 使用样本模块：瞬态依赖的完整 API 层示例。
 *
 * 成员清单：
 * - ImportContext    TRANSIENT scope，可变状态容器（每注入点一个新实例）
 * - ImportService    REQUEST scope，第二个瞬态注入点（证明不共享）
 * - TransientController  两条演示路由（见 controller 内的 curl 验证脚本）
 *
 * 注意：瞬态 provider 只能被【请求期物化的消费方】注入——单例在启动期
 * 构造一次，字段里钉死的实例会让"每次注入新建"失效，框架在此组合上
 * 启动期 fail-fast（见 resolver 的 TRANSIENT 分支错误信息）。
 */
@Module({
  controllers: [TransientController],
  providers: [ImportContext, ImportService],
})
export class TransientModule implements MiniNestModule {}
