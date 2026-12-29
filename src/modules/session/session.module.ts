import { Module } from "../../libs/nest";
import { SessionController } from "./session.controller";

/** session 演示模块：机制在底座（koa-session），本模块只提供路由样本 */
@Module({
  controllers: [SessionController],
  providers: [],
})
export class SessionModule {}
