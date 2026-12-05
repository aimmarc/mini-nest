import { ArgMeta, ArgSource, METADATA_KEYS } from "../types";

/**
 * 参数装饰器工厂：Param/Query/Body/Headers 共用同一套「标记 + 登记」，
 * 只差 source（从 ctx 哪里取值）。消费逻辑在 route.ts 的包装方法里。
 */
function createArgDecorator(source: ArgSource) {
  return (key?: string): ParameterDecorator =>
    (target, propertyKey, index) => {
      collectArg(target, {
        propertyKey: String(propertyKey),
        index,
        source,
        key,
      });
    };
}

/** 追加一条参数元数据（数组形式，多个参数互不覆盖） */
function collectArg(target: Object, meta: ArgMeta) {
  const existing =
    (Reflect.getMetadata(METADATA_KEYS.args, target) as
      | ArgMeta[]
      | undefined) ?? [];
  existing.push(meta);
  Reflect.defineMetadata(METADATA_KEYS.args, existing, target);
}

/** 路径参数：取路由 :xxx 段（executor 匹配后挂到 ctx.params 上） */
export const Param = createArgDecorator("param");

/** 查询参数：ctx.query[key] */
export const Query = createArgDecorator("query");

/** 请求体：key 省略时取整个 body */
export const Body = createArgDecorator("body");

/** 请求头：ctx.headers[key] */
export const Headers = createArgDecorator("headers");
