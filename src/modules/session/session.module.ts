import { Module } from "../../libs/nest";
import { SessionController } from "./session.controller";
import { SessionAuthGuard } from "../auth/auth.guard";
import "../auth/session.strategy"; // import 副作用：注册 "session" 策略进全局注册表

/** session 演示模块：机制在底座（koa-session），本模块只提供路由样本 */
@Module({
  controllers: [SessionController],
  providers: [SessionAuthGuard], // 守卫类引用走 DI 实例化，需登记进 providers
})
export class SessionModule {}
