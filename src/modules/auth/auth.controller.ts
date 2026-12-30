/**
 * 认证控制器：登录签发 token + 查询当前用户。
 *
 * 类级 @UseGuards(JwtAuthGuard) + 方法级 @Public() 组合演示"默认全保护、
 * 逐路由豁免"的对标用法（真 Nest 全局守卫的微缩版：守卫挂类 = 该控制器
 * 全路由默认受保护，@Public 是唯一的豁免出口）。
 */
import { Body, Controller, Get, HttpError, Post, UseGuards } from "../../libs/nest";
import { JwtAuthGuard } from "./auth.guard";
import { Public } from "./public.decorator";
import { Roles } from "./roles.decorator";
import { RolesGuard } from "./roles.guard";
import { signJwt } from "./jwt.util";
import { getRequestUser } from "../logger/trace.context";

/** 教学演示账号；接库后此处替换为 Prisma 查询 + bcrypt 比对 */
const DEMO_USER = {
  username: "aimmarc",
  password: "123456",
  sub: "u_1",
  role: "admin", // RBAC 演示：签发进 token，RolesGuard 按此比对
};

@Controller
@UseGuards(JwtAuthGuard)
export class AuthController {
  @Public()
  @Post("/auth/login")
  login(@Body() body: { username?: string; password?: string }) {
    if (
      body?.username !== DEMO_USER.username ||
      body?.password !== DEMO_USER.password
    ) {
      throw new HttpError(401, "用户名或密码错误");
    }
    return {
      token: signJwt(
        {
          sub: DEMO_USER.sub,
          username: DEMO_USER.username,
          role: DEMO_USER.role,
        },
        3600,
      ),
      tokenType: "Bearer",
      expiresIn: 3600,
    };
  }

  @Get("/auth/me")
  me() {
    return { user: getRequestUser() };
  }

  /**
   * RBAC 演示：类级 JwtAuthGuard（认证）先于方法级 RolesGuard（授权）执行——
   * 401（未认证）与 403（已认证但角色不符）两级语义分层。
   */
  @UseGuards(RolesGuard)
  @Roles("admin")
  @Get("/auth/admin/stats")
  adminStats() {
    return {
      secret: "仅 admin 角色可见",
      requestedBy: getRequestUser<{ username?: string }>()?.username,
    };
  }
}
