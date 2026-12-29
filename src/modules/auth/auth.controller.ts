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
import { signJwt } from "./jwt.util";
import { getRequestUser } from "../logger/trace.context";

/** 教学演示账号；接库后此处替换为 Prisma 查询 + bcrypt 比对 */
const DEMO_USER = {
  username: "aimmarc",
  password: "123456",
  sub: "u_1",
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
        { sub: DEMO_USER.sub, username: DEMO_USER.username },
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
}
