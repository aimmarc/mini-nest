import type { Context } from "koa";
import { Controller, Ctx, Get, Post, UseGuards } from "../../libs/nest";
import { SessionAuthGuard } from "../auth/auth.guard";
import { getRequestUser } from "../logger/trace.context";

/**
 * koa-session 集成演示：session 机制（cookie 签名/TTL/惰性写回）全部
 * 交给底座生态包，业务层只通过 @Ctx() 拿 ctx.session 存取——
 * 对齐真 Nest "@Req() req → req.session" 的生态门户用法。
 *
 * 挂载前置条件（见 index.ts）：app.koa.keys 已设 + session(opts, app.koa)
 * 在 listen()（路由挂载）之前 use()。
 */
@Controller("/session")
export class SessionController {
  /** 访问计数：session 惰性写回的直接验证——同一 cookie 连续请求 views 递增 */
  @Get("/view")
  view(@Ctx() ctx: Context) {
    ctx.session!.views = (ctx.session!.views ?? 0) + 1;
    return { code: 200, views: ctx.session!.views };
  }

  /** 登录：往 session 写 userId（koa-session 默认内存 store；生产换 Redis store 即可） */
  @Post("/login")
  login(@Ctx() ctx: Context) {
    ctx.session!.userId = "u-1001";
    ctx.session!.username = "aimmarc";
    ctx.session!.role = "admin"; // RBAC 演示：session 方案的角色随登录态下发
    return { code: 200, userId: ctx.session!.userId };
  }

  /** 当前登录态：没登录时 session 为空对象，userId undefined */
  @Get("/whoami")
  whoami(@Ctx() ctx: Context) {
    return {
      code: 200,
      userId: ctx.session?.userId ?? null,
      username: ctx.session?.username ?? null,
    };
  }

  /** 登出：置 null 即销毁（koa-session 约定），cookie 同步失效 */
  @Post("/logout")
  logout(@Ctx() ctx: Context) {
    ctx.session = null;
    return { code: 200, message: "session destroyed" };
  }

  /**
   * session 策略受保护端点：@UseGuards(SessionAuthGuard) 与 JWT 侧
   * @UseGuards(JwtAuthGuard) 同构——同一个 AuthGuard 工厂按名取策略，
   * 未登录 401，登录态产物进 ctx.state.user + ALS（getSessionUser 同源）。
   */
  @UseGuards(SessionAuthGuard)
  @Get("/me")
  me() {
    return { code: 200, user: getRequestUser() };
  }
}
