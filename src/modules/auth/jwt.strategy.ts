/**
 * JwtStrategy：从 Authorization 头提取 Bearer token 并验签。
 * 对标 passport-jwt 的 ExtractJwt.fromAuthHeaderAsBearerToken + verify 回调。
 */
import { ExecutionContext, HttpError } from "../../libs/nest";
import { verifyJwt } from "./jwt.util";
import { AuthStrategy, registerStrategy } from "./strategy";

export class JwtStrategy implements AuthStrategy {
  readonly name = "jwt";

  authenticate(ec: ExecutionContext): unknown {
    const auth = ec.ctx.headers.authorization;
    if (!auth?.startsWith("Bearer ")) {
      throw new HttpError(401, "缺少 Bearer token");
    }
    return verifyJwt(auth.slice(7).trim());
  }
}

// 对标 passport.use(new JwtStrategy(...))：import 本文件即完成注册，
// AuthGuard("jwt") 运行时按名取用。策略无构造依赖，走注册表副作用注册；
// 待 globalGuards / createParamDecorator 框架演进后可完全 DI 化。
registerStrategy(new JwtStrategy());
