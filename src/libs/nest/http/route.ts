import { applyPipes } from "../core/pipes";
import { validateArgs } from "../core/validator";
import { ArgMeta, HttpMethod, METADATA_KEYS, RouteInfo } from "../types";

/**
 * 路由装饰器工厂：由 Get/Post/Put/Delete/Patch 复用，
 * 路由信息以数组形式追加登记（同一控制器多方法互不覆盖），
 * 同时包装原方法：请求时按参数装饰器的元数据从 ctx 拼装实参
 */
function createRouteDecorator(type: HttpMethod) {
  return (url: string): MethodDecorator => {
    return function (target, name, descriptor) {
      collectRoute(target, { type, url, name: String(name) });
      // TypedPropertyDescriptor 精确到原方法签名，包装后的签名不同，
      // 因此放宽为 any 以完成对 descriptor.value 的替换
      const desc = descriptor as TypedPropertyDescriptor<any>;
      const originFn: (...args: any[]) => any = desc.value;
      desc.value = function (this: any, ctx: any) {
        const bindFn = originFn.bind(this);
        const metas = (
          (Reflect.getMetadata(METADATA_KEYS.args, target) as
            | ArgMeta[]
            | undefined) ?? []
        ).filter((m) => m.propertyKey === String(name));
        // 无参数装饰器：保持原样，把整个 ctx 交给方法
        if (metas.length === 0) return bindFn(ctx);
        // 参数位流水线：取值（resolveArg）→ 管道转换（applyPipes）→ 校验（validateArgs）
        // 校验吃转换后的值（转换先于校验），失败抛 HttpError(400) 落分发循环 catch
        const args: any[] = [];
        metas.forEach((m) => {
          args[m.index] = applyPipes(resolveArg(m, ctx), m);
        });
        validateArgs(target, name, args);
        return bindFn(...args);
      };
      return desc;
    };
  };
}

/** 按装饰器声明的 source 从 ctx 取值；四类来源全覆盖，返回 any（取值动态）。
 *  key 省略 = 整体取该来源的对象（对齐 Nest：@Param() / @Query() / @Headers()
 *  不带 key 时返回整个参数表，供多参数路由一次取全或接 DTO 校验） */
function resolveArg(m: ArgMeta, ctx: any): any {
  switch (m.source) {
    case "param":
      return m.key ? (ctx.params?.[m.key] ?? "") : (ctx.params ?? {});
    case "query":
      return m.key ? (ctx.query?.[m.key] ?? "") : (ctx.query ?? {});
    case "body":
      return m.key ? ctx.request?.body?.[m.key] : ctx.request?.body;
    case "headers":
      return m.key
        ? (ctx.headers?.[(m.key ?? "").toLowerCase()] ?? "")
        : (ctx.headers ?? {});
    case "ctx":
      // 整个 Koa 上下文：底座生态（koa-session 的 ctx.session 等）的取用门户。
      // key/pipes 对 ctx 无意义，直接原样放行
      return ctx;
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
