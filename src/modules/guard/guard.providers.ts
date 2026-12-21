import { CanActivate, ExecutionContext, Injectable } from "../../libs/nest";

/**
 * 演示守卫：返回 false 时全部路由被拒（403），改成 true 即放行。
 * class 形态 → 启动期经 DI 容器实例化（须登记在模块 providers 中），
 * 构造器里可以 @Inject 任意可见依赖。
 */
@Injectable()
export class ControllerGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    // 拿到 Koa ctx：context.ctx.headers / query / state …，controller 与
    // handler 名也在 context 上（配合元数据反射可做声明式鉴权）
    return true;
  }
}
