/**
 * RolesGuard：RBAC 授权守卫——认证（401）之后的授权（403）语义。
 *
 * 前置约定：认证守卫（AuthGuard('jwt'/'session')）先于此守卫执行
 * （类级守卫先于方法级，或全局守卫最先），认证产物 user 挂在
 * ctx.state.user——本守卫只做「角色比对」这一件事：
 *
 * 1. 查 @Roles 元数据（方法级优先，类级兜底）→ 未打 @Roles 直接放行
 * 2. 无认证产物 → 401（未登录就谈不上授权）
 * 3. 用户角色与要求角色无交集 → 403（已登录但权限不足）
 *
 * 用户角色形态：user.role（单角色字符串）或 user.roles（数组）都认——
 * 认证产物来自 JWT payload 或 session，本守卫不感知认证方案差异。
 */
import { CanActivate, ExecutionContext, HttpError, Injectable } from "../../libs/nest";
import { METADATA_ROLES } from "./roles.decorator";

/** 归一化用户角色：单字符串 / 数组 / 都没有 → 空数组 */
function rolesOf(user: any): string[] {
  if (Array.isArray(user?.roles)) return user.roles;
  if (typeof user?.role === "string") return [user.role];
  return [];
}

@Injectable()
export class RolesGuard implements CanActivate {
  canActivate(ec: ExecutionContext): boolean {
    const proto = (ec.controller as any).constructor.prototype;
    // 方法级优先（@Roles 在方法上），类级兜底（@Roles 在 controller 上）
    const required =
      (Reflect.getMetadata(METADATA_ROLES, proto, ec.handler) as
        | string[]
        | undefined) ??
      (Reflect.getMetadata(
        METADATA_ROLES,
        (ec.controller as any).constructor,
      ) as string[] | undefined);
    if (!required || required.length === 0) {
      return true; // 未声明角色约束的路由不受限
    }

    const user = ec.ctx.state.user;
    if (!user) {
      throw new HttpError(401, "未登录（授权检查前须先通过认证守卫）");
    }
    const owned = rolesOf(user);
    if (!required.some((r) => owned.includes(r))) {
      throw new HttpError(
        403,
        `权限不足：需要 ${required.join("/")} 角色` +
          (owned.length ? `，当前 ${owned.join("/")}` : "，当前用户无角色"),
      );
    }
    return true;
  }
}
