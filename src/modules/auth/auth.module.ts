/**
 * 认证模块：登记动态守卫类与认证控制器。
 *
 * 注意 JwtAuthGuard 是 AuthGuard("jwt") 工厂的产物（动态类），
 * 必须登记进 providers 才能被路由装配期 DI 实例化；
 * 策略本身走注册表（import jwt.strategy 即注册），不经 DI。
 */
import { Module } from "../../libs/nest";
import { AuthController } from "./auth.controller";
import { JwtAuthGuard, SessionAuthGuard } from "./auth.guard";
import { RolesGuard } from "./roles.guard";
import "./jwt.strategy"; // import 副作用：注册 "jwt" 策略进全局注册表
import "./session.strategy"; // import 副作用：注册 "session" 策略进全局注册表

@Module({
  controllers: [AuthController],
  providers: [JwtAuthGuard, SessionAuthGuard, RolesGuard],
  exports: [JwtAuthGuard, SessionAuthGuard, RolesGuard], // 供外部模块（AppController / SessionModule 的守卫）可见性使用
})
export class AuthModule {}
