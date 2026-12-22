import Koa from "koa";
import {
  Constructor,
  ExportedEntry,
  ProviderDefinition,
  METADATA_KEYS,
  Token,
  MiniNestModule,
} from "../types";
import { Resolver } from "./resolver";
import { assertModuleIntegrity } from "./integrity";
import { expandExports } from "./roster";
import {
  isDynamicModule,
  isGlobal,
  isModule,
  mergeDynamicMetadata,
  readList,
  readProviders,
} from "./metadata";
import { mountRoutes, registerRoutes } from "./router";
import { MiddlewareConsumerImpl, MiddlewareBucket } from "./middleware";

/**
 * Nest 执行器：启动期编排者。
 *
 * 管线：图扫描 → 名册预计算 → token 物化 → 路由注册 → 挂载 Koa。
 * 各阶段职责已按文件拆分——
 * - integrity.ts：铁律校验（scan 阶段消费）
 * - roster.ts：exports 展开（rosters 阶段消费）
 * - resolver.ts：DI 引擎（容器、名册、物化与依赖解析的状态与实现）
 * - router.ts：HTTP 层（路由注册、守卫解析、Koa 挂载）
 * 本文件只负责编排阶段顺序与持有各组件。
 */
export class Nest {
  app: Koa;
  /** 运行时 DI 引擎：容器与名册状态的唯一持有者 */
  readonly resolver = new Resolver();

  constructor(app: Koa) {
    this.app = app;
  }

  /** 入口：从根模块沿 imports 走全图 → 预解析异步 factory → 预计算名册 → 收集路由 → 挂载 Koa */
  async execute(root: Constructor<any>) {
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
    mountRoutes(this.app, routes);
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
          entryMap.set(entry.provider, entry);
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
   * 启动期异步物化：遍历全图模块，把所有 token 定义条目递归解析入库。
   *
   * - 异步边界被限制在启动阶段：消费期解析链保持同步，构造器拿到的永远是解析完的值
   * - 两遍物化：第一遍 value/factory（纯取值），第二遍 class/existing（可能实例化类）
   *   —— 保证类构造器里 @Inject factory token 时，factory 已全部就位
   * - 遍历顺序无关紧要：A inject B 时递归会先解析 B 并缓存，轮到 B 时缓存直接命中
   * - chain 全局共享（不按调用重建）：token 间跨模块、跨注入点成环时启动期即报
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

  static create(app: Koa) {
    return new this(app);
  }
}
