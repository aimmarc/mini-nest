import Koa from "koa";
import type { Server } from "node:http";
import {
  CanActivate,
  Constructor,
  ExceptionFilter,
  ExportedEntry,
  FilterRef,
  GuardRef,
  InterceptorRef,
  MiniNestInterceptor,
  ProviderDefinition,
  METADATA_KEYS,
  Scope,
  Token,
  MiniNestModule,
  NestCreateOptions,
  LoggerService,
  ServeStaticConfig,
  ViewEngineOptions,
} from "../types";
import { Resolver } from "./resolver";
import { assertModuleIntegrity } from "./integrity";
import { expandExports } from "./roster";
import {
  effectiveScope,
  isDynamicModule,
  isGlobal,
  isModule,
  mergeDynamicMetadata,
  readList,
  readProviders,
} from "./metadata";
import { mountRoutes, registerRoutes } from "./router";
import { MiddlewareConsumerImpl, MiddlewareBucket } from "./middleware";
import { ConsoleLogger } from "./logger";
import { buildServeStaticMiddleware } from "../http/serve-static";
import views from "koa-views";

/**
 * Nest 应用与执行器：对齐真 Nest 的应用形态 + 启动期编排。
 *
 * 装配管线：图扫描 → 名册预计算 → token 物化 → 生命周期启动钩子 → 路由注册 → 挂载 Koa → 就绪钩子。
 * 各阶段职责已按文件拆分——
 * - integrity.ts：铁律校验（scan 阶段消费）
 * - roster.ts：exports 展开（rosters 阶段消费）
 * - resolver.ts：DI 引擎（容器、名册、物化与依赖解析的状态与实现）
 * - router.ts：HTTP 层（路由注册、守卫解析、Koa 挂载）
 * 本文件只负责编排阶段顺序与持有各组件，listen/close/信号处理也收在这里——
 * onApplicationBootstrap「尚未监听」与终止钩子「连接已关」两个契约都以框架独占
 * listen/server 为前提，不能留给用户手工编排。
 */
export class Nest {
  /** HTTP 底座：新形态（Nest.create(根模块)）下由框架内部创建，use() 是用户唯一的触碰点 */
  app: Koa;
  /** 运行时 DI 引擎：容器与名册状态的唯一持有者 */
  readonly resolver = new Resolver();
  /** 终止相钩子候选：启动遍历时收集（有 destroy 类方法的实例），close() 逆序调用 */
  destroyHooks: any[] = [];
  /** 监听后的 Node http.Server：优雅下线的 server.close() 依赖它 */
  private server?: Server;
  /** 新形态的根模块：listen() 内部自动触发装配 */
  private rootModule?: Constructor<any>;
  /** 装配完成标记：execute 只允许跑一次（listen 内部触发 + 手动触发防重） */
  private executed = false;
  private readonly shutdownHooks: boolean;
  /** 应用就绪钩子候选：runLifecycleHooks 收集，mountRoutes 之后触发 */
  private bootstrapHooks: any[] = [];
  /** 全局 filter 类引用/实例：启动期按根模块语境物化成实例桶 */
  private readonly globalFilterRefs: FilterRef[];
  /** 全局 filter 实例桶：mountRoutes 的异常兜底消费（局部 filter 之后殿后询问） */
  private globalFilters: ExceptionFilter[] = [];
  /** 全局守卫类引用/实例：启动期按根模块语境物化（与 globalFilterRefs 同模式） */
  private readonly globalGuardRefs: GuardRef[];
  /** 全局守卫实例桶：mountRoutes 消费——每条路由的守卫链最前面 */
  private globalGuards: CanActivate[] = [];
  /** 全局拦截器类引用/实例：与守卫同模式，洋葱链最外层（流量采集等全站横切） */
  private readonly globalInterceptorRefs: InterceptorRef[];
  /** 全局拦截器实例桶：mountRoutes 消费——global → class → method */
  private globalInterceptors: MiniNestInterceptor[] = [];
  /** 进程级错误钩子开关：uncaughtException / unhandledRejection 兜底 */
  private readonly errorHooks: boolean;
  private logger: LoggerService = new ConsoleLogger();
  /** 模板引擎挂载标记：一个应用只允许一个 view 引擎（真 Nest setViewEngine 同语义） */
  private viewEngineMounted = false;

  constructor(app: Koa, options: NestCreateOptions = {}) {
    this.app = app;
    this.shutdownHooks = options.shutdownHooks ?? false;
    this.globalFilterRefs = options.globalFilters ?? [];
    this.globalGuardRefs = [...(options.globalGuards ?? [])];
    this.globalInterceptorRefs = [...(options.globalInterceptors ?? [])];
    this.errorHooks = options.errorHooks ?? false;
  }

  /**
   * 对齐真 Nest 的入口形态：Nest.create(根模块) —— Koa 底座在框架内部创建
   * （用户碰不到 Express 是真 Nest 的常态），生命周期与监听全由框架接管。
   * 兼容旧形态：传 Koa 实例 → 底座由用户持有，execute 手动触发（测试用）。
   */
  static create(
    appOrRoot: Koa | Constructor<any>,
    options: NestCreateOptions = {},
  ): Nest {
    if (typeof appOrRoot === "function") {
      const nest = new this(new Koa(), options);
      nest.rootModule = appOrRoot;
      return nest;
    }
    return new this(appOrRoot, options);
  }

  /** 底座层中间件透传：Koa 原生洋葱逻辑（日志/计时/压缩）挂在路由分发之外 */
  use(middleware: Koa.Middleware): this {
    this.app.use(middleware);
    return this;
  }

  /**
   * Koa 底座实例（对齐真 Nest 暴露 express 底座的惯例）：
   * 生态包需要"实例级挂钩"时的官方出口——koa-session 的 session(opts, app)
   * 要真实例挂 app.context、cookie 签名要 app.keys，use() 单通道喂不进去。
   * 拿到实例只应做"挂载/配置"，不应绕过框架直接 app.use 跑路由。
   */
  get koa(): Koa {
    return this.app;
  }

  /**
   * 换日志槽：此后框架消费点（如装配日志）走传入实现，传空保持现状。
   * 装配前调用则连装配期日志一并接管——但 DI 的 logger 实例本身是
   * 装配的产物，所以"用 app.get 拿到的 logger 接管装配期日志"是
   * 结构上做不到的（鸡生蛋），装配期日志默认走 ConsoleLogger 兜底。
   */
  useLogger(logger: LoggerService) {
    if (logger) this.logger = logger;
  }

  /**
   * 全局守卫（对齐真 Nest app.useGlobalGuards(...)）：对所有路由生效，
   * 执行顺序最先——先于类级/方法级守卫。类引用走 DI 链物化（可见性校验按
   * 根模块语境，与全局 filter 同规则），实例直用（DI 依赖不解析）。
   * 典型用法：useGlobalGuards(JwtAuthGuard) → 全站默认鉴权 + @Public 豁免。
   */
  useGlobalGuards(...guards: GuardRef[]): this {
    this.assertMutable("useGlobalGuards");
    this.globalGuardRefs.push(...guards);
    return this;
  }

  /**
   * 全局拦截器（对齐真 Nest app.useGlobalInterceptors(...)）：对所有路由生效，
   * 洋葱链最外层——先于类级/方法级拦截器。类引用走 DI 链物化（可见性校验按
   * 根模块语境，与全局守卫同规则），实例直用。
   * 典型用法：useGlobalInterceptors(TrafficInterceptor) → 全站流量采集。
   */
  useGlobalInterceptors(...interceptors: InterceptorRef[]): this {
    this.assertMutable("useGlobalInterceptors");
    this.globalInterceptorRefs.push(...interceptors);
    return this;
  }

  // ── 平台门面（对齐真 Nest NestExpressApplication 的类型化应用 API）──────────
  // Koa 生态包（koa-static / koa-views）收编进框架内部，用户只见意图不见实现：
  // "目录 → 托管" 与 "引擎 → 渲染" 是意图，中间件怎么挂是框架的事。
  // 语义约束同 use()：必须在 listen() 前——洋葱层在路由挂载后闭合。

  /**
   * 命令式静态资源托管（对齐真 Nest app.useStaticAssets(path, options)）。
   * 声明式路线见 ServeStaticModule.forRoot()——两者底层同一中间件编译器。
   */
  useStaticAssets(rootPath: string, options?: ServeStaticConfig["options"]): this {
    this.assertMutable("useStaticAssets");
    this.app.use(buildServeStaticMiddleware({ rootPath, options }));
    return this;
  }

  /**
   * 挂载模板引擎（对齐真 Nest app.setViewEngine(engineOrOptions)）：
   * 传引擎名（"ejs"）即得默认根目录下的全默认配置；传对象可自定义 root
   * 与 koa-views 其余选项。@Render 的渲染（ctx.render）由此获得支撑。
   */
  setViewEngine(engineOrOptions: string | ViewEngineOptions): this {
    this.assertMutable("setViewEngine");
    if (this.viewEngineMounted) {
      throw new Error(
        "setViewEngine 重复挂载：一个应用只允许一个模板引擎（真 Nest 同语义）",
      );
    }
    const { engine, root = "./src/views", ...rest } =
      typeof engineOrOptions === "string"
        ? { engine: engineOrOptions }
        : engineOrOptions;
    if (!engine) {
      throw new Error(
        "setViewEngine 需要引擎名（如 setViewEngine('ejs') 或 { engine: 'ejs' }）",
      );
    }
    // koa-views 以 extension 定引擎与默认扩展名——engine 传进去一箭双雕
    this.app.use(views(root, { extension: engine, ...rest } as any));
    this.viewEngineMounted = true;
    return this;
  }

  /** 平台门面的时序防线：装配（路由挂载）之后洋葱层已闭合，再挂永远在分发器内侧 */
  private assertMutable(method: string): void {
    if (this.executed) {
      throw new Error(
        `${method} 必须在 listen()/execute() 之前调用——路由挂载后 Koa 洋葱层已闭合，` +
          `后挂的中间件位于分发器内侧，永远匹配不到请求`,
      );
    }
  }

  /** 容器级运行时查找（escape hatch）：全图翻找 token，绕过注入期可见性（见 resolver.get） */
  get<T = any>(providerKey: Token): T {
    return this.resolver.get<T>(providerKey);
  }

  /**
   * 对齐真 Nest 的启动序列：装配 → 应用就绪钩子 → 监听。
   * server 由框架持有——优雅下线（close）依赖它；listening 前的一切失败都在这里抛。
   */
  async listen(port: number): Promise<Server> {
    if (this.server) {
      throw new Error("listen 已调用：一个应用实例只能监听一次");
    }
    if (this.rootModule && !this.executed) {
      await this.execute(this.rootModule);
    }
    if (!this.executed) {
      throw new Error(
        "listen() 前必须完成装配：请用 Nest.create(根模块) 创建，或先手动 execute()",
      );
    }
    this.server = this.app.listen(port);
    if (this.shutdownHooks) this.enableShutdownHooks();
    if (this.errorHooks) this.enableErrorHooks();
    return this.server;
  }

  /**
   * 优雅下线（对齐 Nest 终止序列，顺序为启动的镜像）：
   * onModuleDestroy → beforeApplicationShutdown(signal) → server.close() → onApplicationShutdown(signal)
   */
  async close(signal?: string): Promise<void> {
    for (const inst of [...this.destroyHooks].reverse()) {
      if (typeof inst?.onModuleDestroy === "function") {
        await inst.onModuleDestroy();
      }
    }
    for (const inst of [...this.destroyHooks].reverse()) {
      if (typeof inst?.beforeApplicationShutdown === "function") {
        await inst.beforeApplicationShutdown(signal);
      }
    }
    if (this.server) {
      // server.close 只停止接新请求，等在途请求收尾后回调——优雅下线的语义根基
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    }
    for (const inst of [...this.destroyHooks].reverse()) {
      if (typeof inst?.onApplicationShutdown === "function") {
        await inst.onApplicationShutdown(signal);
      }
    }
  }

  /** 终止信号监听：收到 SIGTERM/SIGINT 走完整终止序列后退出进程 */
  private enableShutdownHooks(): void {
    const shutdown = (signal: string) => {
      void this.close(signal).then(() => process.exit(0));
    };
    process.once("SIGTERM", () => shutdown("SIGTERM"));
    process.once("SIGINT", () => shutdown("SIGINT"));
  }

  /**
   * 进程级错误钩子：框架层未捕获异常的最后防线（catch-all filter 只覆盖
   * 请求帧内的同步/await 异常，进程级逃逸者到这里才被接住）。
   * - uncaughtException：fatal 日志（结构化，kind 可区分来源）→ 完整优雅下线
   *   （destroy 钩子逆序 → server.close）→ exit(1)。状态已不可信，退出是标准处置
   * - unhandledRejection：只记录不退出——Node 15+ 默认行为是崩溃，注册处理器后
   *   改为「记录 + 存活」，把处置权留给上层（如配合告警做热修复）
   * 用 once 注册：避免同一致命错误重复触发处理器链。
   */
  private enableErrorHooks(): void {
    process.once("uncaughtException", (err: Error) => {
      this.logger.error(
        { kind: "uncaughtException", err, message: err.message },
        "process.fatal",
      );
      void this.close("uncaughtException").finally(() => process.exit(1));
    });
    process.once("unhandledRejection", (reason: unknown) => {
      this.logger.error(
        { kind: "unhandledRejection", err: reason },
        "process.fatal",
      );
    });
  }

  /** 入口：从根模块沿 imports 走全图 → 预解析异步 factory → 预计算名册 → 收集路由 → 挂载 Koa */
  async execute(root: Constructor<any>) {
    if (this.executed) {
      throw new Error(
        "execute 只允许执行一次（Nest.create(根模块) + listen() 会自动触发装配）",
      );
    }
    // 阶段一：图扫描（容器登记 + 铁律校验 + global 发现）
    const visited = new Set<Constructor<any>>();
    const globalEntries: ExportedEntry[] = [];
    this.scanModuleGraph(root, visited, globalEntries);
    const modules = [...visited];
    // 阶段二：名册预计算（global 条目并入每个模块的可见集）
    // 必须先于物化：useClass 实例化走 resolveDependencies，依赖名册已就绪
    this.prepareRosters(modules, globalEntries);

    // 阶段三：全图 token 定义物化（先 useFactory 后 useClass）
    await this.prepareFactories(modules);
    await this.runLifecycleHooks(modules);
    // 全局 filter：按根模块语境物化（类引用走 DI 链——可见性/注入/单例与守卫同规则，
    // 实例直用）。放在生命周期之后：filter 构造器注入的依赖此时已全部就绪
    this.globalFilters = this.globalFilterRefs.map((ref) =>
      typeof ref === "function"
        ? (this.resolver.resolveClassInstance(
            ref as Constructor<ExceptionFilter>,
            root,
            this.resolver.collectRosters(root),
            new Set(),
          ) as ExceptionFilter)
        : ref,
    );
    // 全局守卫：与全局 filter 同模式物化（类引用走 DI，实例直用）——
    // 执行顺序在路由守卫链最前面，可见性校验按根模块语境
    this.globalGuards = this.globalGuardRefs.map((ref) =>
      typeof ref === "function"
        ? (this.resolver.resolveClassInstance(
            ref as Constructor<CanActivate>,
            root,
            this.resolver.collectRosters(root),
            new Set(),
          ) as CanActivate)
        : ref,
    );
    // 全局拦截器：与守卫同模式物化——洋葱链最外层（global → class → method）
    this.globalInterceptors = this.globalInterceptorRefs.map((ref) =>
      typeof ref === "function"
        ? (this.resolver.resolveClassInstance(
            ref as Constructor<MiniNestInterceptor>,
            root,
            this.resolver.collectRosters(root),
            new Set(),
          ) as MiniNestInterceptor)
        : ref,
    );
    const { localMiddleware, globalMiddleware } =
      this.collectMiddleware(modules);
    // 阶段四：路由注册 + 挂载（HTTP 层）
    const routes = modules
      .map((module) =>
        registerRoutes(
          readList(module, METADATA_KEYS.controllers),
          module,
          this.resolver,
          {
            local: localMiddleware.get(module) ?? [],
            global: globalMiddleware,
          },
        ),
      )
      .flat();
    // 声明式静态资源（ServeStaticModule.forRoot）：沿 imports 图发现的配置
    // 在分发器挂载前落洋葱层——静态路径不是路由，必须靠外层前缀自证命中。
    // 每处 forRoot 一个独立配置（互不影响），多个并存按扫描序挂载
    for (const module of modules) {
      for (const config of readList<ServeStaticConfig>(
        module,
        METADATA_KEYS.serveStatic,
      )) {
        this.app.use(buildServeStaticMiddleware(config));
      }
    }
    mountRoutes(
      this.app,
      routes,
      this.resolver,
      this.globalFilters,
      this.globalGuards,
      this.globalInterceptors,
    );
    // 阶段五：应用就绪钩子——全部就绪、尚未监听（listen 在 execute 之后才发生）
    for (const inst of this.bootstrapHooks) {
      if (typeof inst.onApplicationBootstrap === "function") {
        await inst.onApplicationBootstrap();
      }
    }
    // 框架日志消费点①：装配摘要（换槽后走用户实现，默认 ConsoleLogger）
    this.logger.info(
      { modules: modules.length, routes: routes.length },
      "nest.assemble",
    );
    this.executed = true;
  }

  /**
   * 阶段 3.5：中间件登记收集。
   * 逐模块调用 configure(consumer)——consumer 是纯记录器，此处零实例化；
   * isGlobal 分桶时登记记录连同声明模块（owner）一起入桶：
   * 类中间件物化时需要 owner 的容器与名册作为 DI 语境。
   */
  private collectMiddleware(modules: Constructor<any>[]) {
    const localMiddleware = new Map<Constructor<any>, MiddlewareBucket[]>();
    const globalMiddleware: MiddlewareBucket[] = [];

    for (const module of modules) {
      const configure = (module.prototype as MiniNestModule)?.configure;
      if (typeof configure !== "function") continue;

      const consumer = new MiddlewareConsumerImpl();
      configure.call(module, consumer);
      // 死记录 fail-fast：apply 后没调 forRoutes 的登记永远匹配不到，启动即报
      for (const reg of consumer.registrations) {
        if (reg.routes.length === 0) {
          throw new Error(
            `模块 ${module.name} 的 configure() 中有一条中间件登记缺少 forRoutes（apply 后必须调用 forRoutes 声明生效范围）`,
          );
        }
      }
      const buckets = consumer.registrations.map((registration) => ({
        registration,
        owner: module,
      }));
      if (isGlobal(module)) {
        globalMiddleware.push(...buckets); // 全站桶
      } else {
        localMiddleware.set(module, buckets); // 本模块桶
      }
    }

    return {
      globalMiddleware,
      localMiddleware,
    };
  }

  /**
   * 沿 imports 图递归扫描，三件事在同一遍完成——
   * ① 每个可达模块登记容器（嵌套模块不再缺席，缓存必然有归属）
   * ② Nest 铁律校验（exported ⊆ providers、被转发模块 ∈ imports），违规启动即报
   * ③ @Global 模块的 exports 展开（globalEntries 启动期收集，与解析顺序无关）
   * visited 防环：模块互为 imports 时在此截断。
   */
  private scanModuleGraph(
    module: Constructor<any>,
    visited: Set<Constructor<any>>,
    globalEntries: ExportedEntry[],
  ): void {
    if (visited.has(module)) return;
    visited.add(module);
    this.resolver.ensureContainer(module);
    assertModuleIntegrity(module);
    if (isGlobal(module)) {
      globalEntries.push(...expandExports(module));
    }
    for (const entry of readList(module, METADATA_KEYS.imports)) {
      // 动态条目：先归一化（providers/imports/exports/global 合并到目标类元数据）
      // 再递归进入目标类 —— 合并必须先于递归，否则递归内的铁律校验会误判
      // 「导出了未登记的 token」。continue：动态条目只是 imports 的一种形态，
      // 不得吞掉遍历中它之后的其他兄弟条目
      if (isDynamicModule(entry)) {
        mergeDynamicMetadata(entry);
        this.scanModuleGraph(entry.module, visited, globalEntries);
        continue;
      }
      if (!isModule(entry)) {
        throw new Error(
          `${module.name} 的 imports 条目必须是 @Module 类或 DynamicModule（含已打 @Module 的 module 字段），收到：` +
            `${String((entry as any)?.name ?? entry)}`,
        );
      }
      this.scanModuleGraph(entry, visited, globalEntries);
    }
  }

  /**
   * 为全图模块预计算可见性名册并缓存：imports 链展开 + global 条目并集，
   * 按 provider 去重（global 模块被显式 import 时不产生双通道重复）。
   * 解析期名册只查不算，collectRosters 退化为一次 Map 读取。
   */
  private prepareRosters(
    modules: Constructor<any>[],
    globalEntries: ExportedEntry[],
  ): void {
    for (const module of modules) {
      // key 为类或 token：exports 放宽后名册同时承载类条目与 token 条目
      const entryMap = new Map<Constructor<any> | Token, ExportedEntry>();
      for (const source of readList(module, METADATA_KEYS.imports)) {
        for (const entry of expandExports(source)) {
          // 去重取首个命中：同 token 被两个 import 模块都导出时，imports 声明序
          // 在前的赢。裸 Map.set 会因值覆盖悄悄变成「最后的 import 赢」——
          // 显式锁 first-wins，与 multi 聚合声明序 / app.get 图序首中的
          // 「启动期确定性」策略保持同一口径
          if (!entryMap.has(entry.provider)) {
            entryMap.set(entry.provider, entry);
          }
        }
      }
      for (const entry of globalEntries) {
        if (!entryMap.has(entry.provider)) {
          entryMap.set(entry.provider, entry);
        }
      }
      this.resolver.registerRoster(module, {
        ownProviders: readProviders(module).filter(
          (entry): entry is Constructor<any> => typeof entry === "function",
        ),
        exportedEntries: [...entryMap.values()],
      });
    }
  }

  /**
   * 按 provider 定义形态确保实例存在（生命周期阶段的核心动作）：
   * 容器是惰性的——没人注入的 provider 到启动为止从未实例化过，钩子会漏跑，
   * 所以这里对每种形态都强制物化（全部走缓存，已实例化的直接命中）。
   * 此刻 prepareFactories 已跑完两遍，所有 token 定义均已物化入容器——
   * useClass / useExisting 条目也统一走 resolveFactory 查缓存（此前这两个
   * 形态返回 null，它们的实例钩子从未被跑过——顺手补齐的缺口）。
   */
  private async resolveProviderInstance(
    def: any,
    module: Constructor<any>,
  ): Promise<any> {
    if (typeof def === "function") {
      // ① 类引用形态：走容器缓存——已实例化的直接拿，没实例化的此刻强制物化
      return this.resolver.resolveClassInstance(
        def,
        module,
        this.resolver.collectRosters(module),
        new Set(),
      );
    }
    if ("useValue" in def) {
      return def.useValue; // ② 值 provider：无实例无钩子
    }
    if (
      "useFactory" in def ||
      "useClass" in def ||
      "useExisting" in def
    ) {
      // ③④⑤ 工厂/实现类/别名形态：启动期已物化 → 容器缓存命中（multi token 得数组）
      return this.resolver.resolveFactory(def.provide, module, new Set());
    }
    return null;
  }

  // execute() 管线：prepareFactories 之后、collectMiddleware 之前
  private async runLifecycleHooks(modules: Constructor<any>[]) {
    // modules 已是扫描图顺序（最深层先、根最后）——启动相顺序即此序，终止相取镜像
    for (const module of modules) {
      const providers = readList<Constructor<any> | ProviderDefinition>(
        module,
        METADATA_KEYS.providers,
      );
      // multi 同 token 的多条目聚合解析只发生一次（首个条目物化全部并缓存），
      // 钩子按「去重后的 token」跑一轮，后续条目跳过——否则同一实例钩子重复执行
      const processedMultiTokens = new Set<Token>();
      for (const def of providers) {
        // 请求级/瞬态 provider 跳过急切通道：它们没有「启动期」——强制实例化
        // 只会造出 ctx=undefined 的半实例污染单例容器（请求级实例的物化时刻
        // 在请求帧内，由 resolveForRequest 负责；其启动期钩子语义随 v1 暂缺）
        if (
          typeof def === "function" &&
          effectiveScope(def) !== Scope.DEFAULT
        ) {
          continue;
        }
        const isMulti =
          typeof def === "object" && "provide" in def && def.multi === true;
        if (isMulti) {
          if (processedMultiTokens.has(def.provide)) continue;
          processedMultiTokens.add(def.provide);
        }
        const inst: any = await this.resolveProviderInstance(def, module); // ① 确保实例化
        // multi token 的容器值是聚合数组——钩子逐成员跑；单值形态包一层统一处理
        const targets = isMulti && Array.isArray(inst) ? inst : [inst];
        for (const target of targets) {
          if (typeof target?.onModuleInit === "function") {
            await target.onModuleInit(); // ② ③ 约定方法检测 + await——可延迟启动
          }
          if (typeof target?.onApplicationBootstrap === "function") {
            this.bootstrapHooks.push(target);
          }
          if (
            typeof target?.onModuleDestroy === "function" ||
            typeof target?.beforeApplicationShutdown === "function" ||
            typeof target?.onApplicationShutdown === "function"
          ) {
            this.destroyHooks.push(target);
          }
        }
      }
    }
  }

  /**
   * 启动期异步物化：遍历全图模块，把所有 token 定义条目递归解析入库。
   *
   * - 异步边界被限制在启动阶段：消费期解析链保持同步，构造器拿到的永远是解析完的值
   * - 两遍物化：第一遍 value/factory（纯取值），第二遍 class/existing（可能实例化类）
   *   —— 保证类构造器里 @Inject factory token 时，factory 已全部就位
   * - 遍历顺序无关紧要：A inject B 时递归会先解析 B 并缓存，轮到 B 时缓存直接命中
   * - chain 全局共享（不按调用重建）：token 间跨模块、跨注入点成环时启动期即报；
   *   解析完成即出链（resolver 侧 delete）——防环只针对「进行中」的引用，
   *   同名 token 在不同模块各自解析互不受残留影响
   */
  private async prepareFactories(modules: Constructor<any>[]): Promise<void> {
    const chain = new Set<Token>();
    for (const deferClass of [false, true]) {
      for (const module of modules) {
        for (const entry of readProviders(module)) {
          const isObj = typeof entry === "object";
          if (typeof entry === "function" || (isObj && !("provide" in entry)))
            continue;
          // 类实例化条目（useClass / useExisting 指向类）延后到第二遍
          if (
            (isObj && ("useClass" in entry || "useExisting" in entry)) !==
            deferClass
          )
            continue;
          try {
            await this.resolver.resolveFactory(
              (entry as ProviderDefinition).provide,
              module,
              chain,
              deferClass, // 透传当前遍的相位：类条目延后到第二遍实例化
            );
          } catch (err) {
            throw new Error(
              `模块 ${module.name} 的 token "${String((entry as ProviderDefinition).provide)}" ` +
                `启动期解析失败：${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }
  }

  // ── 公开解析入口（测试与外部直接消费 resolver 的便捷通道）────────────────

  /** 递归解析构造器依赖（委托给 DI 引擎） */
  resolveDependencies(
    target: Constructor<any>,
    module: Constructor<any>,
    chain: Set<Constructor<any>> = new Set(),
  ): any[] {
    return this.resolver.resolveDependencies(target, module, chain);
  }

  /** 注册路由（委托给 HTTP 层，守卫解析走同一 DI 链路） */
  registerRoutes(
    controllers: Constructor<any>[],
    module: Constructor<any>,
  ): ReturnType<typeof registerRoutes> {
    return registerRoutes(controllers, module, this.resolver, {
      local: [],
      global: [],
    });
  }
}
