import { ArgMeta, ArgSource, METADATA_KEYS, PipeTransform } from "../types";

/**
 * 参数装饰器工厂：Param/Query/Body/Headers 共用同一套「标记 + 登记」，
 * 只差 source（从 ctx 哪里取值）。消费逻辑在 route.ts 的包装方法里。
 */
function createArgDecorator(source: ArgSource) {
  // key 可省略且可直接传 pipe（对齐 Nest：@Query(pipe) 与 @Query("key", pipe) 双形态），
  // 靠第一个实参的类型判别：string = key，对象 = pipe
  return (
    key?: string | PipeTransform,
    ...pipes: PipeTransform[]
  ): ParameterDecorator =>
    (target, propertyKey, index) => {
      const realKey = typeof key === "string" ? key : undefined;
      const realPipes =
        typeof key === "string"
          ? pipes
          : [key, ...pipes].filter((p): p is PipeTransform => Boolean(p));
      collectArg(target, {
        propertyKey: String(propertyKey),
        index,
        source,
        key: realKey,
        pipes: realPipes,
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

/** 整个 Koa 上下文（对齐真 Nest @Req 的生态门户）：@Ctx() ctx → ctx.session 等
 *  底座生态挂载物原样可达。key/pipes 对 ctx 无意义，声明为 () 形态即可 */
export const Ctx = createArgDecorator("ctx");
