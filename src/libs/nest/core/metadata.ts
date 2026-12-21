import {
  Constructor,
  ProviderDefinition,
  Providers,
  METADATA_KEYS,
  Token,
} from "../types";

// ── 元数据读取辅助：魔法字符串与 undefined 兜底收口在这 ─────────────────────

/**
 * 读取类上的数组型元数据，未登记时兜底为空数组。
 * providers / imports / exports / controllers 均允许缺省。
 * 泛型按调用点声明元素形态：imports/controllers 是纯类名单，exports 是 Exportable。
 */
export function readList<T = Constructor<any>>(
  target: Constructor<any>,
  key: string,
): T[] {
  return (Reflect.getMetadata(key, target) as T[] | undefined) || [];
}

/**
 * 读取 providers 名册：类条目与 useValue 定义条目混合（readList 是纯类名单的收口，
 * providers 需要单独读，供 token 查找使用）。
 */
export function readProviders(target: Constructor<any>): Providers {
  return (
    (Reflect.getMetadata(METADATA_KEYS.providers, target) as
      | Providers
      | undefined) || []
  );
}

/**
 * 在模块自有 providers 中查找 token 的定义条目（useValue / useFactory / useClass / useExisting 共用）。
 * providers 只含类与定义条目（Providers 类型收口），typeof 过滤类后即为定义。
 */
export function findDefinition(
  module: Constructor<any>,
  token: Token,
): ProviderDefinition | undefined {
  return readProviders(module).find(
    (entry): entry is ProviderDefinition =>
      typeof entry !== "function" && entry.provide === token,
  );
}

/** 条目是否为模块类（模块条目 = re-export 转发）。
 *  参数放宽为 unknown：非函数（token 等）直接返回 false，
 *  绝不把原始类型递给 Reflect.getMetadata（它只接受 object，传原始类型即 TypeError） */
export function isModule(target: unknown): target is Constructor<any> {
  return (
    typeof target === "function" &&
    Boolean(Reflect.getMetadata(METADATA_KEYS.module, target))
  );
}

/** 模块是否标记为 @Global（全局可见性豁免的依据） */
export function isGlobal(target: Constructor<any>): boolean {
  return Boolean(Reflect.getMetadata(METADATA_KEYS.global, target));
}

/**
 * 构造器参数类型守卫：undefined（循环 import 写坏元数据）与
 * Object（interface / any / 联合类型编译产物）都不是可实例化的依赖，直接抛错。
 */
export function assertParamType(
  target: Constructor<any>,
  provider: Constructor<any> | undefined,
): asserts provider is Constructor<any> {
  if (provider === undefined)
    throw new Error(
      `${target.name} 的构造器参数类型在运行时丢失（undefined）——` +
        `通常是模块循环 import 导致元数据在加载期被写坏，` +
        `请断开 import 环，或改用惰性引用（forwardRef 思路）`,
    );
  if (provider === Object)
    throw new Error(
      `${target.name} 的参数类型无法在运行时解析（用了 interface / any / 联合类型，` +
        `它们会被编译为 Object），请改用类引用`,
    );
}
