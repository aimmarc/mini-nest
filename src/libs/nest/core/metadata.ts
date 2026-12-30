import {
  Constructor,
  ProviderDefinition,
  Providers,
  METADATA_KEYS,
  Scope,
  Token,
  DynamicModule,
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

/**
 * 收集模块自有 providers 中同 token 的全部定义条目（multi 聚合的素材）。
 * findDefinition 只取首个命中，multi 需要的是「同 token 所有条目 + 声明序」。
 */
export function findDefinitions(
  module: Constructor<any>,
  token: Token,
): ProviderDefinition[] {
  return readProviders(module).filter(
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

/** imports 条目是否为 DynamicModule 工厂产物。
 *  判据锚定接口的唯一必填字段 module（类引用）：编译期它防手滑，运行期它作结构判据；
 *  另要求目标类通过 isModule（带 @Module 标记）——对象路径用元数据验明正身，
 *  拦截「forRoot 写了但模块类忘打 @Module({})」的手滑。 */
export function isDynamicModule(target: unknown): target is DynamicModule {
  if (typeof target !== "object" || target === null) return false;
  const dynamic = target as DynamicModule;
  return typeof dynamic.module === "function" && isModule(dynamic.module);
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

/**
 * DynamicModule 归一化：把工厂产物携带的元数据合并到目标模块类上。
 *
 * - 只搬运数组型元数据（providers / imports / exports），追加不覆盖——
 *   目标类装饰器里已写的静态元数据必须保留，同一类被多次 import 时靠 visited 去重
 * - module 字段跳过：它是定位标识，不是元数据；写回会污染 isModule 依赖的
 *   METADATA_KEYS.module 标记（true → 类引用）
 * - global 是布尔标记，直接写 METADATA_KEYS.global，与 @Global 装饰器同 key，
 *   使动态模块与静态全局模块走同一条豁免链路
 */
export function mergeDynamicMetadata(entry: DynamicModule) {
  const target = entry.module;
  for (const key of [
    "providers",
    "imports",
    "exports",
    "controllers",
  ] as const) {
    const incoming = entry[key];
    if (Array.isArray(incoming) && incoming.length) {
      const existing = Reflect.getMetadata(key, target) ?? [];
      Reflect.defineMetadata(key, [...existing, ...incoming], target);
    }
  }
  if (entry.global) {
    Reflect.defineMetadata(METADATA_KEYS.global, true, target);
  }
}

// ── 作用域探测（纯元数据遍历，零实例化）─────────────────────────────────────

/**
 * 计算类的有效作用域：自身声明优先，未声明则沿 design:paramtypes 递归下钻——
 * 依赖子树里任何非 DEFAULT 声明都会「传染」上来（有效 scope = 子树里最窄的那个）。
 *
 * 设计约束：只读 injectableScope 与 paramtypes 两个元数据 key，全程不实例化、
 * 不查容器——探测必须发生在物化决策之前，且与缓存冷热无关（幂等）。
 * 三个消费点：
 * - router:registerRoutes —— controller 探测：REQUEST → 路由表存配方（deferred），
 *   请求期现场物化；DEFAULT → 启动期物化（现状路径）
 * - executor:runLifecycleHooks —— 请求级/瞬态 provider 跳过急切实例化
 *   （它们没有「启动期」，强制物化只会造出 ctx=undefined 的半实例污染容器）
 * - resolver:materialize useClass —— token 形态指向非 DEFAULT 实现类 fail-fast
 */
const scopeMemo = new Map<Constructor<any>, Scope>();

export function effectiveScope(
  cls: Constructor<any>,
  seen: Set<Constructor<any>> = new Set(),
): Scope {
  // 顶层调用走 memo：controller 之间共享大量 provider，重复遍历浪费
  const isRoot = seen.size === 0;
  if (isRoot) {
    const memo = scopeMemo.get(cls);
    if (memo) return memo;
  }
  if (seen.has(cls)) return Scope.DEFAULT; // 防环截断（依赖环另有链路报错）
  seen.add(cls);

  let result =
    (Reflect.getMetadata(METADATA_KEYS.injectableScope, cls) as
      | Scope
      | undefined) ?? Scope.DEFAULT;
  if (result === Scope.DEFAULT) {
    // 自己没声明 → 看子树：任何参数位传染出非 DEFAULT，整棵跟着降级。
    // 注意只调一次并存结果——若在条件里调一次、取值时再调一次，第二次会
    // 撞上 seen 防环截断返回 DEFAULT，把刚探测到的传染结果覆盖掉
    const paramTypes = (Reflect.getMetadata(METADATA_KEYS.paramtypes, cls) ??
      []) as (Constructor<any> | undefined)[];
    for (const dep of paramTypes) {
      if (!dep) continue;
      const depScope = effectiveScope(dep, seen);
      if (depScope !== Scope.DEFAULT) {
        result = depScope;
        break;
      }
    }
  }
  if (isRoot) scopeMemo.set(cls, result);
  return result;
}
