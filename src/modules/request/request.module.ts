import { MiniNestModule, Module } from "../../libs/nest";
import { RequestCache } from "./request-cache.provider";
import { RequestController } from "./request.controller";
import { RequestContextService } from "./request-context.service";
import { RequestProvider } from "./request.provider";

/**
 * scope 使用样本模块：REQUEST scope 与 REQUEST token 的完整 API 层示例。
 *
 * 成员清单：
 * - RequestProvider        REQUEST scope + @Inject(REQUEST)（token 与 scope 同用）
 * - RequestCache           REQUEST scope，不碰 ctx（scope 与 token 正交的证明）
 * - RequestContextService  REQUEST scope，第二个消费方（验证「请求内同一」）
 * - RequestController      三条演示路由（见 controller 内的 curl 验证脚本）
 */
@Module({
  controllers: [RequestController],
  providers: [RequestProvider, RequestCache, RequestContextService],
})
export class RequestModule implements MiniNestModule {}
