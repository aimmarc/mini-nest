/**
 * 公共类型模块 —— 项目内所有类型与元数据 key 集中在这里
 */

// ── 基础类型 ────────────────────────────────────────────────

/** 类的构造函数类型 */
export type Constructor<T = unknown> = new (...args: any[]) => T;

/** HTTP 方法 */
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

// ── 路由 ────────────────────────────────────────────────────

/** 方法装饰器登记到原型上的路由信息 */
export interface RouteInfo {
  type: HttpMethod;
  url: string;
  /** 处理该路由的类方法名 */
  name: string;
}

/** 实例化后的控制器 + 路由信息，供 Koa 分发 */
export interface RouteEntry {
  /** 控制器实例（any：动态调方法） */
  target: any;
  routeInfo: RouteInfo;
  /** 拼接控制器前缀后的完整匹配路径（@Controller('/api') + @Get('/ping') → /api/ping） */
  url: string;
}

// ── 参数装饰器 ──────────────────────────────────────────────

/** 注入 token：字符串 / Symbol（将来放宽为含 Constructor，支持显式类 token） */
export type Token = string | symbol | Constructor<any>;

/** 参数装饰器取值来源 */
export type ArgSource = "param" | "query" | "body" | "headers";

/** 参数装饰器登记的元数据（声明阶段记账，消费在 route.ts 包装方法里） */
export interface ArgMeta {
  /** 所属方法名 */
  propertyKey: string;
  /** 参数位置（消费侧对号入座） */
  index: number;
  /** 从 ctx 哪里取值 */
  source: ArgSource;
  /** source 内部的键；@Body 不传 key 时取整个 body */
  key?: string;
}

/** @Inject 参数装饰器登记的元数据（声明阶段记账，消费在 resolveDependencies 里按 index 对号入座） */
export interface InjectMeta {
  /** @Inject 指定的注册 token */
  token: Token;
  /** 构造器参数位 */
  index: number;
}

// ── 模块 ────────────────────────────────────────────────────

/** 用 token 注册的非类提供者 */
export type ProviderDefinition =
  | {
      provide: Token;
      /** factory 依赖的 token 列表：第 i 个 token 对应 useFactory 第 i 个参数 */
      inject?: Token[];
      useFactory: (...args: any) => unknown;
    }
  | { provide: Token; useValue: unknown }
  | {
      provide: Token;
      /** token 的实现类：启动期实例化并按 token 缓存 */
      useClass: Constructor<any>;
    }
  | {
      provide: Token;
      /** 别名转发：解析时转投目标 token，与目标共享同一份值（不新建实例） */
      useExisting: Token;
    };

/**
 * 模块可登记的提供者集合（providers 用）。
 * 裸 token 不在内：providers 是"登记"语义，裸 token 没有定义体，无物可登记。
 */
export type Providers = Array<Constructor<any> | ProviderDefinition>;

/**
 * 可被导出的条目（exports 用）：类 / 裸 token / 定义条目引用。
 * 导出的是"名字"不是"定义"——定义对象只取 provide 作引用，use* 部分被忽略；
 * 铁律①保证被导出的名字必在声明方 providers 里有户口。
 */
export type Exportable = Constructor<any> | Token | ProviderDefinition;

/** @Module 装饰器的元数据 */
export interface ModuleMetadataType {
  imports?: Array<Constructor<any>>;
  controllers?: Array<Constructor<any>>;
  providers?: Providers;
  exports?: Exportable[];
}

/** exports 条目：导出的是什么（类或 token）+ 由哪个模块导出（owner 信息的载体） */
export interface ExportedEntry {
  provider: Constructor<any> | Token;
  source: Constructor<any>;
}

/** 模块可见性名册：对单个模块静态不变，resolveDependencies 每次调用收集一份 */
export interface ModuleRosters {
  /** 本模块自身的 providers 名册 */
  ownProviders: Constructor<any>[];
  /** imports 链上各模块递归展开后的 exports 配对（全部为 provider 条目，无模块条目） */
  exportedEntries: ExportedEntry[];
}

// ── 元数据 key（集中管理，避免各文件魔法字符串） ────────────

export const METADATA_KEYS = {
  controller: "__nest_controller__",
  method: "__nest_method_key__",
  /** 参数装饰器登记表（Param/Query/Body/Headers 共用） */
  args: "__nest_args_key__",
  injectable: "__injectable__",
  inject: "__inject__",
  /** @Global 模块标记 */
  global: "__nest_module_global__",
  controllers: "controllers",
  providers: "providers",
  imports: "imports",
  exports: "exports",
  module: "module",
  /** tsc emitDecoratorMetadata 自动写入的构造器参数类型 */
  paramtypes: "design:paramtypes",
} as const;
