import { ArgMeta, HttpMethod, METADATA_KEYS, RouteInfo } from "../types";

/**
 * 路由装饰器工厂：由 Get/Post/Put/Delete/Patch 复用，
 * 路由信息以数组形式追加登记（同一控制器多方法互不覆盖），
 * 同时包装原方法：请求时按参数装饰器的元数据从 ctx 拼装实参
 */
function createRouteDecorator(type: HttpMethod) {
  return (url: string, message?: string): MethodDecorator => {
    return function (target, name, descriptor) {
      collectRoute(target, { type, url, name: String(name), message });
      // TypedPropertyDescriptor 精确到原方法签名，包装后的签名不同，
      // 因此放宽为 any 以完成对 descriptor.value 的替换
      const desc = descriptor as TypedPropertyDescriptor<any>;
      const originFn: (...args: any[]) => any = desc.value;
      desc.value = function (this: any, ctx: any) {
        const bindFn = originFn.bind(this);
        const metas = ((Reflect.getMetadata(METADATA_KEYS.args, target) as
          | ArgMeta[]
          | undefined) ?? []).filter((m) => m.propertyKey === String(name));
        // 无参数装饰器：保持原样，把整个 ctx 交给方法
        if (metas.length === 0) return bindFn(ctx);
        const args: any[] = [];
        metas.forEach((m) => {
          args[m.index] = resolveArg(m, ctx);
        });
        return bindFn(...args);
      };
      return desc;
    };
  };
}

/** 按装饰器声明的 source 从 ctx 取值；四类来源全覆盖，返回 any（取值动态） */
function resolveArg(m: ArgMeta, ctx: any): any {
  switch (m.source) {
    case "param":
      return ctx.params?.[m.key ?? ""] ?? "";
    case "query":
      return ctx.query?.[m.key ?? ""] ?? "";
    case "body":
      return m.key ? ctx.request?.body?.[m.key] : ctx.request?.body;
    case "headers":
      return ctx.headers?.[(m.key ?? "").toLowerCase()] ?? "";
  }
}

/** 追加一条路由到原型元数据（数组形式，避免多方法互相覆盖） */
function collectRoute(target: Object, info: RouteInfo) {
  const existing =
    (Reflect.getMetadata(METADATA_KEYS.method, target) as
      | RouteInfo[]
      | undefined) ?? [];
  existing.push(info);
  Reflect.defineMetadata(METADATA_KEYS.method, existing, target);
}

export const Get = createRouteDecorator("GET");
export const Post = createRouteDecorator("POST");
export const Put = createRouteDecorator("PUT");
export const Delete = createRouteDecorator("DELETE");
export const Patch = createRouteDecorator("PATCH");
