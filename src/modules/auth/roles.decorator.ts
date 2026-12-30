/**
 * @Roles(...) 装饰器：声明访问某路由（方法级）或某控制器（类级）所需的角色。
 *
 * 与 @Public 同构的双档装饰器：方法级挂「原型 + 方法名」，类级挂类；
 * RolesGuard 读取时方法级优先、类级兜底。未打 @Roles 的路由不受角色约束
 * （守卫对无元数据路由直接放行——授权是增量收紧，不是默认拒绝）。
 *
 * 对齐真 Nest 的 RolesGuard 教学用法：@Roles('admin') + @UseGuards(RolesGuard)；
 * Reflector.getAllAndOverride 的双级取值语义在这里手动实现（框架层
 * Reflector 是后续演进项，见 executor 待办）。
 */
export const METADATA_ROLES = "__auth_roles__";

export function Roles(
  ...roles: string[]
): MethodDecorator & ClassDecorator {
  return function (
    target: any,
    name?: string | symbol,
    descriptor?: PropertyDescriptor,
  ) {
    if (name !== undefined && descriptor !== undefined) {
      Reflect.defineMetadata(METADATA_ROLES, roles, target, name);
      return descriptor;
    }
    Reflect.defineMetadata(METADATA_ROLES, roles, target);
    return target;
  };
}
