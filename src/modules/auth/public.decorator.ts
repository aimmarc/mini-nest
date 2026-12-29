/**
 * @Public() 装饰器：声明某路由（方法级）或某控制器（类级）跳过认证。
 *
 * 对齐真 Nest 的 @nestjs/passport + Reflector 模式，但不引 Reflector——
 * 元数据读写直接用 Reflect API，守卫里手动查（框架层 Reflector 是后续演进）。
 * 元数据挂载位置与 UseGuards 同构：方法级挂「原型 + 方法名」，类级挂类。
 */
export const METADATA_PUBLIC = "__auth_public__";

export function Public(): MethodDecorator & ClassDecorator {
  return function (
    target: any,
    name?: string | symbol,
    descriptor?: PropertyDescriptor,
  ) {
    if (name !== undefined && descriptor !== undefined) {
      Reflect.defineMetadata(METADATA_PUBLIC, true, target, name);
      return descriptor;
    }
    Reflect.defineMetadata(METADATA_PUBLIC, true, target);
    return target;
  };
}
