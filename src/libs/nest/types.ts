import { Context } from "koa";
import { IncomingMessage, ServerResponse } from "node:http";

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
  /** 启动期解析好的守卫实例链（类级在前、方法级在后；顺序即执行顺序） */
  guards: CanActivate[];
  /** 启动期匹配 + 物化好的中间件调用链，先于守卫执行（中间件 → 守卫 → 管道 → handler） */
  middleware: MiddlewareHandler[];
  /** 启动期解析好的拦截器实例链（类级在前、方法级在后；数组顺序 = 洋葱从外到内） */
  interceptors: MiniNestInterceptor[];
  /** 启动期解析好的 filter 实例链（方法级在前、类级在后；询问顺序即此序，全局殿后） */
  filters: ExceptionFilter[];
  /** 请求级 controller 标记：启动期不物化（target 为 undefined），路由表只存配方 */
  deferred?: boolean;
  /** deferred 配方——controller 类引用与归属模块：请求期按归属模块的可见性语境现场物化 */
  controllerClass?: Constructor<any>;
  ownerModule?: Constructor<any>;
}

// ── 参数装饰器 ──────────────────────────────────────────────

/** 注入 token：字符串 / Symbol（将来放宽为含 Constructor，支持显式类 token） */
export type Token = string | symbol | Constructor<any>;

/** 参数装饰器取值来源；"ctx" = 整个 Koa 上下文（@Ctx，对齐真 Nest @Req 的生态门户定位） */
export type ArgSource = "param" | "query" | "body" | "headers" | "ctx";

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
  pipes?: PipeTransform[];
}

/** @Inject 参数装饰器登记的元数据（声明阶段记账，消费在 resolveDependencies 里按 index 对号入座） */
export interface InjectMeta {
  /** @Inject 指定的注册 token */
  token: Token;
  /** 构造器参数位 */
  index: number;
}

// ── 模块 ────────────────────────────────────────────────────

/**
 * 用 token 注册的非类提供者。
 *
 * multi 标记（对齐真 Nest multi providers）：同 token 可注册多条 multi: true
 * 的定义，注入该 token 时得到「声明序聚合的数组」——策略模式/多插件登记的
 * 标配形态。聚合是模块局部语义（对齐真 Nest）：只收集声明方模块自有 providers
 * 里的同名条目，不支持经 exports 跨模块聚合（消费方需自行声明）。
 * 混用 multi 与非 multi 同 token 注册 → 启动期 fail-fast（歧义注册）。
 */
export type ProviderDefinition = (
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
    }
) & { multi?: boolean };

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
  imports?: Array<Constructor<any>> | any;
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
  injectableScope: "__injectable_scope__",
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
  guards: "__guards__",
  interceptors: "__interceptors__",
  /** @UseFilters 登记表（filter 链，方法级四参 / 类级两参） */
  filter: "__filter__",
  /** @Catch 声明的异常类型列表（空 = catch-all） */
  catch: "__catch__",
  /** @Render 模板逻辑名（方法级，对齐真 Nest） */
  render: "__nest_render__",
  /** ServeStaticModule.forRoot 的静态资源配置（声明式静态托管） */
  serveStatic: "__nest_serve_static__",
} as const;

/**
 * 静态资源托管配置（ServeStaticModule.forRoot / useStaticAssets 共用）。
 * 底层写死 Koa 生态（koa-static）——对齐真 Nest：适配器内部实现是钉死的，
 * 可插拔的是"API 姿势"（命令式 useStaticAssets / 声明式 ServeStaticModule）。
 */
export interface ServeStaticConfig {
  /** 静态资源根目录（koa-static 的 root 参数） */
  rootPath: string;
  /** 挂载前缀：/serveRoot/x.js → rootPath/x.js（默认挂根路径） */
  serveRoot?: string;
  /** 透传 koa-static 的选项（maxAge / index / defer 等） */
  options?: Record<string, unknown>;
}

/**
 * 模板引擎配置（setViewEngine 的对象形态，对齐真 Nest setViewEngine(engineOrOptions)）。
 * 底层写死 koa-views：engine 同时作为默认扩展名（koa-views 以扩展名解析引擎）。
 */
export interface ViewEngineOptions {
  /** 模板引擎名（如 "ejs"），同时作为模板默认扩展名 */
  engine: string;
  /** 模板根目录，默认 "./src/views"（相对进程 cwd） */
  root?: string;
  /** 其余选项透传 koa-views（map / opts 等） */
  [key: string]: unknown;
}

export interface CanActivate {
  canActivate(context: ExecutionContext): boolean | Promise<boolean>;
}

/** 守卫拿到的调用上下文：Koa ctx + 命中的 controller 实例与方法名 */
export interface ExecutionContext {
  ctx: Context;
  controller: object;
  /** 命中的方法名（与 RouteInfo.name 同源，供元数据反射定位） */
  handler: string;
}

/** UseGuards 可接受的守卫形态：类引用（启动期经 DI 实例化）或现成实例 */
export type GuardRef = Constructor<CanActivate> | CanActivate;

/** UseInterceptors 可接受的拦截器形态：类引用（启动期经 DI 实例化）或现成实例 */
export type InterceptorRef =
  | Constructor<MiniNestInterceptor>
  | MiniNestInterceptor;

export interface PipeTransform {
  transform: (value: any) => any;
}

export interface ConfigOptions {
  isGlobal?: boolean;
  envFilePath?: string[];
  cache?: boolean;
  load?: ConfigFactory[];
  ignoreEnvFile?: boolean;
}

export interface DynamicModule extends ModuleMetadataType {
  module: any; // 唯一必填字段
  global?: boolean;
}

export interface ConfigFactory {
  provide: string;
  useFactory: () => Record<string, any>;
}

// ── 中间件 ──────────────────────────────────────────────────

/** 中间件可匹配的 HTTP 方法（比路由多一个 ALL 通配） */
export type MiddlewareHttpMethod = HttpMethod | "ALL";

/** 中间件的路由匹配单元（consumer 收集期由 string 归一化而来） */
export interface MiddlewareRouteInfo {
  path: string;
  method?: MiddlewareHttpMethod;
}

/** forRoutes / exclude 可接受的形态：裸路径字符串或完整匹配对象 */
export type MiddlewareRoute = string | MiddlewareRouteInfo;

/** 中间件形态：类引用（装配期经 DI 物化）或普通函数（直接调用，不走 DI） */
export type MiddlewareRef =
  | Constructor<any>
  | ((
      req: IncomingMessage,
      res: ServerResponse,
      next: (err?: unknown) => void,
    ) => void);

/** 路由层对已物化中间件的统一调用约定：next(err) 报错即短路进异常兜底 */
export type MiddlewareHandler = (
  ctx: Context,
  next: (err?: unknown) => void,
) => void;

/** 一条登记记录：configure() 里一次 apply() 链的最终产物，供路由装配期匹配消费 */
export interface MiddlewareRegistration {
  /** 本次登记的中间件（顺序即执行顺序） */
  middleware: MiddlewareRef[];
  /** 排除的路由（命中即跳过） */
  excluded: MiddlewareRouteInfo[];
  /** 生效的路由范围 */
  routes: MiddlewareRouteInfo[];
}

/**
 * 链式调用的两个相位（状态机式 builder）：
 * apply() 降级返回 MiddlewareConfigurator —— 故意不用 this，让 apply(A).apply(B) 编译报错；
 * forRoutes() 是终点，返回 MiddlewareConsumer —— 支持一段注册无缝接下一段。
 */
export interface MiddlewareConsumer {
  apply(...middleware: MiddlewareRef[]): MiddlewareConfigurator;
}

export interface MiddlewareConfigurator {
  exclude(...routes: MiddlewareRoute[]): MiddlewareConfigurator;
  forRoutes(...routes: MiddlewareRoute[]): MiddlewareConsumer;
}

export interface MiniNestModule {
  configure?: (consumer: MiddlewareConsumer) => void;
}

export interface MiniNestMiddleware {
  /** 与真 Nest 同签名；res 用于设置响应头（CORS 等）。必须调用 next() 放行 */
  use: (
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ) => void;
}

// 拦截器接口（目标 API）：intercept(ctx, next) —— next 返回下游结果的 Promise
export interface MiniNestInterceptor {
  intercept(ctx: Context, next: () => Promise<any>): Promise<any>;
}

// ── 异常过滤（AOP 漏斗最外圈：整条请求管线的统一异常出口）────────────

/** 异常过滤器：把异常翻译成 HTTP 响应；写完 ctx.status/body 即终结（不再问后面的 filter） */
export interface ExceptionFilter {
  catch(exception: unknown, ctx: Context): void;
}

/** UseFilters 可接受的形态：类引用（启动期经 DI 实例化）或现成实例 */
export type FilterRef = Constructor<ExceptionFilter> | ExceptionFilter;

// ── 应用生命周期（约定式：方法存在即被框架在对应时机调用）─────

/** Nest.create 的选项 */
export interface NestCreateOptions {
  /** 开启终止信号处理：SIGTERM/SIGINT → destroy 钩子逆序 → server.close()（对齐 enableShutdownHooks） */
  shutdownHooks?: boolean;
  /** 全局异常过滤器（catch-all 兜底等）：所有路由可见，询问顺序殿后于局部 filter */
  globalFilters?: FilterRef[];
  /**
   * 全局守卫：所有路由可见，执行顺序最先（先于类级/方法级守卫）。
   * 典型用法：useGlobalGuards(AuthGuard("jwt")) → 全站默认鉴权，@Public 豁免——
   * @Public 是否生效由守卫自身决定（AuthGuard 查它），框架不做特殊化。
   */
  globalGuards?: GuardRef[];
  /**
   * 全局拦截器：所有路由可见，位于洋葱链最外层（先于类级/方法级拦截器）。
   * 典型用法：globalInterceptors: [TrafficInterceptor] → 全站流量采集。
   * 注意拦截器在守卫之后执行——被守卫/中间件短路的请求不经过拦截器，
   * 流量统计天然不含未通过准入的请求（对齐真 Nest 请求生命周期）。
   */
  globalInterceptors?: InterceptorRef[];
  /**
   * 进程级错误钩子：接管 uncaughtException / unhandledRejection——
   * 结构化 fatal 日志（含 kind 与错误详情）后，uncaughtException 走完整
   * 优雅下线序列再退出进程；unhandledRejection 只记录不退出（Node 15+
   * 默认行为是崩溃，注册处理器后改为「记录 + 存活」，给上层留处置权）。
   * 默认关闭（对齐 shutdownHooks 的显式开启惯例）。
   */
  errorHooks?: boolean;
}

/** 启动相：宿主模块依赖全部解析完成后触发；返回 Promise 被 await，可延迟整个应用启动 */
export interface OnModuleInit {
  onModuleInit(): void | Promise<void>;
}

/** 启动相：全部模块就绪、尚未监听端口（listen 在其后才发生） */
export interface OnApplicationBootstrap {
  onApplicationBootstrap(): void | Promise<void>;
}

/** 终止相第一波：清理模块持有的资源（连接、定时器等） */
export interface OnModuleDestroy {
  onModuleDestroy(): void | Promise<void>;
}

/** 终止相第二波：跑完才关连接——给在途请求留善后窗口 */
export interface BeforeApplicationShutdown {
  beforeApplicationShutdown(signal?: string): void | Promise<void>;
}

/** 终止相最后一步：连接已全部关闭后的收尾 */
export interface OnApplicationShutdown {
  onApplicationShutdown(signal?: string): void | Promise<void>;
}

export enum Scope {
  DEFAULT = "DEFAULT",
  REQUEST = "REQUEST",
  TRANSIENT = "TRANSIENT",
}

export interface InjectableOptions {
  scope?: Scope;
}

/** 框架保留 token：@Inject(REQUEST) 参数位由解析器直接喂当前请求，永不查容器名册 */
export const REQUEST = Symbol("__nest_request__");

/**
 * 请求期物化上下文：随 DI 递归下行的「随行行李」——
 * ctx 供 REQUEST token 参数位拆包投递；cache 是本请求的临时实例仓
 * （请求级实例的「请求内同一」靠它，请求结束引用丢弃，随请求帧 GC）。
 * 它是递归函数的内部参数，不是用户注册的东西；启动期调用链不携带（undefined），
 * 这正是「单例撞请求级」启动 fail-fast 的判定依据。
 */
export interface ReqCtx {
  ctx: Context;
  cache: Map<Token, unknown>;
}

/**
 * 日志服务契约（框架层槽位约束，对齐真 Nest @nestjs/common 的 LoggerService）。
 *
 * 这是"可插拔日志"的 duck-typing 清单：任何传给框架日志槽位的对象
 * （useLogger 的等价物 / DI 注册的实现类）只要结构满足本接口即可编译通过，
 * 方法缺失在 tsc 阶段就报错——日志可用性的第一层防线（编译期）。
 *
 * 必选方法 = 框架核心自己会调用的三个级别（启动信息 log、异常 error、告警 warn）；
 * 可选方法 = 供实现自由扩展的级别（真 Nest 里为 debug/verbose/fatal，
 * 本框架用 info 对齐 pino 的级别体系，故 info 同样必选）。
 *
 * 横切层契约（实现方自觉遵守，框架无法校验）：
 * - 所有方法永不抛异常（内部故障自行降级，如 console.error 兜底）
 * - 无运行时可变状态（配置只从环境读取），保证多实例输出一致
 */
export interface LoggerService {
  log(data: unknown, context?: string): void;
  debug(data: unknown, context?: string): void;
  info(data: unknown, context?: string): void;
  warn(data: unknown, context?: string): void;
  error(data: unknown, context?: string): void;
}
