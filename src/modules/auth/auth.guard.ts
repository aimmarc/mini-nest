/**
 * AuthGuard(name)：对标 @nestjs/passport 的 AuthGuard('jwt') 工厂。
 *
 * 返回一个守卫类（可直接进 @UseGuards / providers），canActivate 三步：
 * 1. 查 @Public() 元数据（方法级优先，类级兜底）→ 公开路由直接放行
 * 2. 按名取策略并 authenticate（失败由策略抛 HttpError(401)，走统一异常出口）
 * 3. 认证产物挂 ctx.state.user + ALS 请求上下文（getRequestUser() 可在任意层取）
 *
 * 动态类为什么不能走 DI 注入策略：守卫类是运行时生成的，
 * emitDecoratorMetadata 不会为它产出 design:paramtypes，构造器依赖
 * 无法解析——所以策略按名查注册表（passport 同款设计）。
 */
import { CanActivate, ExecutionContext, Injectable } from "../../libs/nest";
import { getStrategy } from "./strategy";
import { METADATA_PUBLIC } from "./public.decorator";
import { setRequestUser } from "../logger/trace.context";

function isMarkedPublic(ec: ExecutionContext): boolean {
  const proto = (ec.controller as any).constructor.prototype;
  // 方法级优先（@Public() 在方法上），类级兜底（@Public() 在 controller 上）
  return (
    Reflect.getMetadata(METADATA_PUBLIC, proto, ec.handler) === true ||
    Reflect.getMetadata(METADATA_PUBLIC, (ec.controller as any).constructor) ===
      true
  );
}

export function AuthGuard(strategyName: string) {
  @Injectable()
  class AuthGuardImpl implements CanActivate {
    canActivate(ec: ExecutionContext): boolean {
      if (isMarkedPublic(ec)) {
        return true;
      }
      const user = getStrategy(strategyName).authenticate(ec);
      ec.ctx.state.user = user;
      setRequestUser(user); // ALS：让 Service/Logger 等任意层都能拿到当前用户
      return true;
    }
  }
  return AuthGuardImpl;
}

/** 项目内共享同一实例：多处 @UseGuards(JwtAuthGuard) 引用同一个类，DI 单例不裂 */
export const JwtAuthGuard = AuthGuard("jwt");

/** session 侧同构出口：与 JwtAuthGuard 用法完全一致，按名切换认证方案 */
export const SessionAuthGuard = AuthGuard("session");
