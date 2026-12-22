import { Constructor, InterceptorRef, METADATA_KEYS } from "../types";

/**
 * 注册拦截器（类 / 方法双形态装饰器），与 UseGuards 同构。
 *
 * 登记是数组追加——多次标注不覆盖（先后顺序即洋葱层级：先注册的在外层）；
 * 元数据挂载位置：方法级按「原型 + 方法名」四参定位挂载、类级在类上，
 * 消费在 router.ts 的 registerRoutes（启动期 DI 解析）与 mountRoutes（请求期织入）。
 *
 * 拦截器形态二选一：
 * - class 引用（推荐）：启动期经 DI 容器实例化，构造器依赖可注入，单例复用；
 *   须登记在 controller 所属模块的 providers（可见性校验与守卫同一铁律）
 * - 实例：需要携带配置参数时，DI 依赖不解析
 */
export function UseInterceptors(
  ...interceptors: InterceptorRef[]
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
        (Reflect.getMetadata(METADATA_KEYS.interceptors, target, name) as
          | InterceptorRef[]
          | undefined) ?? [];
      Reflect.defineMetadata(
        METADATA_KEYS.interceptors,
        [...existing, ...interceptors],
        target,
        name,
      );
      return descriptor;
    }
    // 1 参数 = 类装饰器：元数据挂在类上
    const existing =
      (Reflect.getMetadata(METADATA_KEYS.interceptors, target) as
        | InterceptorRef[]
        | undefined) ?? [];
    Reflect.defineMetadata(
      METADATA_KEYS.interceptors,
      [...existing, ...interceptors],
      target,
    );
    return target;
  };
}
