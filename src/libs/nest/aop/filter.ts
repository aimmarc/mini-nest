import { Constructor, FilterRef, METADATA_KEYS } from "../types";

/**
 * 声明过滤器接管的异常类型（@Catch(UserNotFoundError)）。
 *
 * 类型列表写在 filter 类的元数据上，请求期用 instanceof 逐个匹配；
 * 无参形态 @Catch() = catch-all（接住所有类型，一般只放询问链尾当全局兜底）。
 * 声明顺序与询问顺序无关——匹配靠元数据而非位置。
 */
export function Catch(...exceptions: Constructor<Error>[]): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.catch, exceptions, target);
  };
}

/**
 * 注册过滤器（类 / 方法双形态装饰器），与 UseGuards / UseInterceptors 同构。
 *
 * 登记是数组追加——多次标注不覆盖；消费在 router.ts：启动期 resolveFilters
 * 把类引用经 DI 物化进 RouteEntry.filters（方法级在前、类级在后 = 询问顺序），
 * 请求期 catch 块按链询问，instanceof 命中即执行并短路。
 *
 * 过滤器形态二选一：
 * - class 引用（推荐）：启动期经 DI 容器实例化，构造器依赖可注入，单例复用；
 *   须登记在 controller 所属模块的 providers（可见性校验与守卫同一铁律）
 * - 实例：需要携带配置参数时，DI 依赖不解析
 */
export function UseFilters(
  ...filters: FilterRef[]
): MethodDecorator & ClassDecorator {
  return function (
    target: any,
    name?: string | symbol,
    descriptor?: PropertyDescriptor,
  ) {
    // 3 参数 = 方法装饰器：元数据按「原型 + 方法名」四参定位挂载——
    // 不挂方法函数对象本身，route.ts 替换 descriptor.value（包装参数解析）时
    // 元数据才不会跟着旧函数一起丢失
    if (name !== undefined && descriptor !== undefined) {
      const existing =
        (Reflect.getMetadata(METADATA_KEYS.filter, target, name) as
          | FilterRef[]
          | undefined) ?? [];
      Reflect.defineMetadata(
        METADATA_KEYS.filter,
        [...existing, ...filters],
        target,
        name,
      );
      return descriptor;
    }
    // 1 参数 = 类装饰器：元数据挂在类上
    const existing =
      (Reflect.getMetadata(METADATA_KEYS.filter, target) as
        | FilterRef[]
        | undefined) ?? [];
    Reflect.defineMetadata(
      METADATA_KEYS.filter,
      [...existing, ...filters],
      target,
    );
    return target;
  };
}
