/**
 * SessionStrategy：从 koa-session 的登录态（userId）认证，与 JwtStrategy
 * 同构接入策略注册表——@UseGuards(AuthGuard("session")) 与 AuthGuard("jwt")
 * 按名切换，同一套 @Public / ALS 语义，双方案正式合一。
 *
 * 认证产物：session 里存的是登录会话（userId/username），这里还原成与
 * JwtStrategy 同形态的 user 对象（sub 对齐 RFC 7519），下游 RolesGuard /
 * 业务层无需感知认证方式差异。
 */
import { ExecutionContext, HttpError } from "../../libs/nest";
import { AuthStrategy, registerStrategy } from "./strategy";

export class SessionStrategy implements AuthStrategy {
  readonly name = "session";

  authenticate(ec: ExecutionContext): unknown {
    const userId = ec.ctx.session?.userId;
    if (!userId) {
      throw new HttpError(401, "未登录（session 无效）");
    }
    return {
      sub: userId,
      username: ec.ctx.session?.username,
      role: ec.ctx.session?.role,
    };
  }
}

// 对标 passport.use(...)：import 本文件即完成注册，AuthGuard("session") 按名取用
registerStrategy(new SessionStrategy());
