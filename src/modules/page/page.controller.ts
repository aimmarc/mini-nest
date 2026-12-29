import { Controller, Ctx, Get, Render } from "../../libs/nest";
import type { Context } from "koa";

/**
 * PageController —— view 层用法的完整演示（MVC 的 C/V 分界样板）。
 *
 * 每个页面路由用方法级 @Render("模板名") 声明视图：返回值 = 模板 locals，
 * HTML 拼装在模板层完成，Controller 只负责准备数据。
 *
 * session 联动：@Ctx() 读底座 koa-session 的登录态，作为 locals 传给
 * 模板导航栏——机制在底座（session()），取用在 handler，渲染在模板。
 */
@Controller("/pages")
export class PageController {
  /** 首页：静态数据 + 登录态导航栏 */
  @Get("/home")
  @Render("home")
  home(@Ctx() ctx: Context) {
    return {
      title: "mini-nest 首页",
      slogan: "手写迷你 NestJS：装饰器 + IoC/DI + Koa",
      user: ctx.session?.userId ? { name: ctx.session.username } : null,
    };
  }

  /** 用户列表：子目录模板（views/user/list.html）+ 集合数据渲染 */
  @Get("/users")
  @Render("user/list")
  users(@Ctx() ctx: Context) {
    return {
      title: "用户列表",
      user: ctx.session?.userId ? { name: ctx.session.username } : null,
      users: [
        { id: 1, name: "aimmarc", role: "admin" },
        { id: 2, name: "devops", role: "ci-bot" },
        { id: 3, name: "guest", role: "viewer" },
      ],
    };
  }
}
