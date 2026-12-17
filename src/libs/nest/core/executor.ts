import Koa from "koa";
import bodyParser from "koa-bodyparser";
import {
  Constructor,
  ExportedEntry,
  ModuleRosters,
  ProviderDefinition,
  Providers,
  RouteEntry,
  RouteInfo,
  METADATA_KEYS,
  Token,
} from "../types";
import { ModuleContainer } from "../ioc/container";

// ── 元数据读取辅助：魔法字符串与 undefined 兜底收口在这 ─────────────────────

/**
 * 读取类上的数组型元数据，未登记时兜底为空数组。
 * providers / imports / exports / controllers 均允许缺省。
 */
function readList(target: Constructor<any>, key: string): Constructor<any>[] {
  return (
    (Reflect.getMetadata(key, target) as Constructor<any>[] | undefined) || []
  );
}

/**
 * 读取 providers 名册：类条目与 useValue 定义条目混合（readList 是纯类名单的收口，
 * providers 需要单独读，供 token 查找使用）。
 */
function readProviders(target: Constructor<any>): Providers {
  return (
    (Reflect.getMetadata(METADATA_KEYS.providers, target) as
      | Providers
      | undefined) || []
  );
}

/**
 * 在模块自有 providers 中查找 token 的定义条目（useValue / useFactory / useClass 共用）。
 * `"provide" in entry` 同时承担运行时过滤与类型收窄（Constructor 上无 provide）。
 */
function findDefinition(
  module: Constructor<any>,
  token: Token,
): ProviderDefinition | undefined {
  return readProviders(module).find(
    (entry): entry is ProviderDefinition =>
      typeof entry !== "function" &&
      "provide" in entry &&
      entry.provide === token,
  );
}

/** 条目是否为模块类（模块条目 = re-export 转发） */
function isModule(target: Constructor<any>): boolean {
  return Boolean(Reflect.getMetadata(METADATA_KEYS.module, target));
}

/** 模块是否标记为 @Global（全局可见性豁免的依据） */
function isGlobal(target: Constructor<any>): boolean {
  return Boolean(Reflect.getMetadata(METADATA_KEYS.global, target));
}

/**
 * Nest 铁律启动期校验（fail-fast，元数据写错时启动即报而不是注入期莫名炸）：
 * ① exported provider ⊆ 自身 providers —— exports 是许可，providers 是资格，两个名单都得写
 * ② 被 re-export 的模块 ∈ 自身 imports —— 转发的必须是自己看得见的模块
 */
function assertModuleIntegrity(module: Constructor<any>): void {
  const providers = readList(module, METADATA_KEYS.providers);
  const imports = readList(module, METADATA_KEYS.imports);
  for (const entry of readList(module, METADATA_KEYS.exports)) {
    if (isModule(entry)) {
      if (!imports.includes(entry)) {
        throw new Error(
          `${module.name} 转发了 ${entry.name}，但它不在自身 imports 中 —— ` +
            `re-export 的模块必须先被 import`,
        );
      }
    } else if (!providers.includes(entry)) {
      throw new Error(
        `${module.name} 导出了 ${entry.name}，但它不在自身 providers 中 —— ` +
          `exported provider 必须先登记为 provider`,
      );
    }
  }
}

/**
 * 递归展开一个模块的 exports 白名单，产出带 owner 的配对名册。
 *
 * 规则：provider 条目 → { provider, source }（owner 记在直接声明它的那一层）；
 * 模块条目 → 递归进它的 exports，owner 随层级更新。
 * visited 防环：自转发 / 互转发模块链在此截断（返回空集）。
 */
function expandExports(
  source: Constructor<any>,
  visited: Set<Constructor<any>> = new Set(),
): ExportedEntry[] {
  if (visited.has(source)) return [];
  visited.add(source);
  return readList(source, METADATA_KEYS.exports).flatMap((entry) => {
    if (typeof entry !== "function") {
      throw new Error(
        `exports 条目必须是类（Constructor），收到：${String(entry)} —— ` +
          `token 式 Provider（useValue / useFactory）暂不支持`,
      );
    }
    return isModule(entry)
      ? expandExports(entry, visited)
      : [{ provider: entry, source }];
  });
}

/**
 * 构造器参数类型守卫：undefined（循环 import 写坏元数据）与
 * Object（interface / any / 联合类型编译产物）都不是可实例化的依赖，直接抛错。
 */
function assertParamType(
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

/** 拼接控制器前缀与路由路径：@Controller('/api') + @Get('/ping') → /api/ping */
function joinPath(prefix: string, url: string): string {
  const p = prefix.replace(/\/+$/, "");
  const u = url.startsWith("/") ? url : `/${url}`;
  return p + u || "/";
}

/**
 * Nest 执行器：扫描模块图 → 预计算名册 → 实例化控制器 → 依赖注入 → 挂载到 Koa
 */
export class Nest {
  app: Koa;
  /** 模块级实例登记表：key 为模块类，value 为该模块的单例缓存 */
  private moduleContainers = new Map<Constructor<any>, ModuleContainer>();
  /** 可见性名册缓存：启动期预计算，解析期只查不算 */
  private rosterCache = new Map<Constructor<any>, ModuleRosters>();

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

    const routes = modules
      .map((module) =>
        this.registerRoutes(
          readList(module, METADATA_KEYS.controllers),
          module,
        ),
      )
      .flat();
    this.mountRoutes(routes);
  }

  /**
   * 启动期异步物化：遍历全图模块，把所有 token 定义条目递归解析入库。
   *
   * - 异步边界被限制在启动阶段：消费期解析链保持同步，构造器拿到的永远是解析完的值
   * - 遍历顺序无关紧要：A inject B 时递归会先解析 B 并缓存，轮到 B 时缓存直接命中
   * - chain 全局共享（不按调用重建）：factory 间跨模块、跨注入点成环时启动期即报
   * - 两遍物化：先 useFactory（可能异步），再 useClass（同步实例化），
   *   保证 useClass 实现类的 token 注入发生时 factory 已全部就位
   */
  private async prepareFactories(modules: Constructor<any>[]): Promise<void> {
    const chain = new Set<Token>();
    for (const kind of ["useFactory", "useClass"] as const) {
      for (const module of modules) {
        for (const entry of readProviders(module)) {
          if (typeof entry === "function" || !(kind in entry)) continue;
          try {
            await this.resolveFactory(entry.provide, module, chain);
          } catch (err) {
            throw new Error(
              `模块 ${module.name} 的 ${kind}("${String(entry.provide)}") ` +
                `启动期解析失败：${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
    }
  }

  /**
   * 启动期递归解析单个 token：useValue 直取 / useFactory 递归执行 / useClass 实例化，
   * 结果物化进 owner 容器（单例语义：每个定义只解析一次）。
   *
   * - await 链即拓扑序：inject 指向的 factory 全部落地后本 factory 才执行（隐式拓扑排序）
   * - 缓存判断放在防环前：菱形依赖（已完成解析的 token 再次被引用）不会误报成环
   * - 仅在启动期 prepareFactories 内运行；消费期 resolveToken 查容器必然命中
   */
  private async resolveFactory(
    token: Token,
    module: Constructor<any>,
    chain: Set<Token>,
  ): Promise<any> {
    const container = this.containerOf(module);

    // 1. 查缓存：已解析直接返回（终态，保证单例）
    const cached = container.get(token);
    if (cached !== undefined) return cached;

    // 2. 防环：token 解析链上重复出现即报错
    if (chain.has(token))
      throw new Error(
        `factory 循环依赖: ${[...chain, token].map(String).join(" → ")}`,
      );
    chain.add(token);

    // 3. 找定义条目（本模块自有 providers），未注册 fail-fast
    const definition = findDefinition(module, token);
    if (!definition) {
      throw new Error(
        `token "${String(token)}" 未在 ${module.name} 的 providers 中注册` +
          `（useValue / useFactory / useClass 定义条目）`,
      );
    }

    // 4. useValue：常量直取，不递归、不入容器
    if ("useValue" in definition) return definition.useValue;

    // 5. useFactory：先递归解析 inject 依赖，全部落地后 factory 才调用
    if ("useFactory" in definition) {
      const deps = await Promise.all(
        (definition.inject ?? []).map((dep) =>
          this.resolveFactory(dep, module, chain),
        ),
      );
      const value = await definition.useFactory(...deps);
      container.append(token, value);
      return value;
    }

    // 6. useClass：实例化实现类（类依赖走既有同步递归解析链），按 token 缓存
    const impl = definition.useClass;
    const instance = new impl(...this.resolveDependencies(impl, module));
    container.append(token, instance);
    return instance;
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
    if (!this.moduleContainers.has(module)) {
      this.moduleContainers.set(module, new ModuleContainer());
    }
    assertModuleIntegrity(module);
    if (isGlobal(module)) {
      globalEntries.push(...expandExports(module));
    }
    for (const entry of readList(module, METADATA_KEYS.imports)) {
      if (!isModule(entry)) {
        throw new Error(
          `${module.name} 的 imports 条目必须是 @Module 类，收到：` +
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
      const entryMap = new Map<Constructor<any>, ExportedEntry>();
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
      this.rosterCache.set(module, {
        ownProviders: readProviders(module).filter(
          (entry): entry is Constructor<any> => typeof entry === "function",
        ),
        exportedEntries: [...entryMap.values()],
      });
    }
  }

  /** 按模块类取实例登记表；未登记即框架不变量被破坏，fail-fast */
  private containerOf(module: Constructor<any>): ModuleContainer {
    const container = this.moduleContainers.get(module);
    if (!container) {
      throw new Error(
        `模块 ${module.name} 未登记容器 —— 它不在启动 imports 图上（框架不变量被破坏）`,
      );
    }
    return container;
  }

  /** 实例化控制器，并把原型上登记的路由数组拍平成 RouteEntry（含前缀拼接后的完整路径） */
  registerRoutes(
    controllers: Constructor<any>[] = [],
    module: Constructor<any>,
  ): RouteEntry[] {
    return controllers.flatMap((controller) => {
      const target = new controller(
        ...this.resolveDependencies(controller, module),
      );
      const prefix =
        (Reflect.getMetadata(METADATA_KEYS.controller, controller) as
          | string
          | undefined) ?? "";
      const routeInfos =
        (Reflect.getMetadata(METADATA_KEYS.method, controller.prototype) as
          | RouteInfo[]
          | undefined) ?? [];
      return routeInfos.map((routeInfo) => ({
        target,
        routeInfo,
        url: joinPath(prefix, routeInfo.url),
      }));
    });
  }

  /**
   * 把路由表挂载为 Koa 中间件：解析 body → 按 method + path（含 :param）匹配分发。
   * handler 支持 async（await 后写入 ctx.body）；方法抛错统一兜底为 500 JSON。
   */
  mountRoutes(routes: RouteEntry[]) {
    this.app.use(bodyParser());
    this.app.use(async (ctx) => {
      for (const entry of routes) {
        if (entry.routeInfo.type !== ctx.method) continue;
        const params = matchPath(entry.url, ctx.path);
        if (!params) continue;
        // 与 @koa/router 同一约定：路径参数挂到 ctx.params 供 @Param 取用
        (ctx as any).params = params;
        try {
          const result = await entry.target[entry.routeInfo.name](ctx);
          ctx.body = result ?? {};
        } catch (err) {
          ctx.status = 500;
          ctx.body = {
            code: 500,
            message: err instanceof Error ? err.message : String(err),
          };
        }
        return;
      }
    });
  }

  /**
   * 递归解析构造器参数类型（design:paramtypes）并实例化依赖。
   * 编排流程：守卫 → 取名册 → 逐参数解析（归属 → 可见性 → 缓存/实例化）。
   *
   * @param target 当前要解析依赖的类（入口通常是 Controller，递归中是 Provider）
   * @param module 发起解析的模块 —— 可见性名册的判定语境
   * @param chain 当前"装配中"的类链（已 new 但未 new 完），用于检测循环依赖
   * @returns 实参数组 —— 按构造器参数顺序排列的依赖实例
   */
  resolveDependencies(
    target: Constructor<any>,
    module: Constructor<any>,
    chain: Set<Constructor<any>> = new Set(),
  ): any[] {
    if (!target) return [];
    if (chain.has(target))
      throw new Error(
        `循环依赖: ${[...chain, target].map((c) => c.name).join(" → ")}`,
      );
    const paramTypes = Reflect.getMetadata(METADATA_KEYS.paramtypes, target) as
      | (Constructor<any> | undefined)[]
      | undefined;
    const rosters = this.collectRosters(module);
    // @Inject 显式 token 优先于类型反射：按 index 建 Map 对号入座（O(1) 查找）
    const injectTokens = this.injectTokensOf(target);
    return (
      paramTypes?.map((provider, index) => {
        const explicitToken = injectTokens.get(index);
        if (explicitToken !== undefined) {
          return this.resolveToken(explicitToken, target, module);
        }
        assertParamType(target, provider);
        // global 与普通导出走同一条路：名册里已含 global 条目（owner 记声明方），
        // locateOwner 命中后自动切换缓存与递归上下文，无需特判
        return this.resolveProvider(provider, module, rosters, chain, target);
      }) || []
    );
  }

  /**
   * 读取 @Inject 标记的参数位 → token 映射。
   * 元数据由 Inject 装饰器以数组追加登记，此处按 index 建 Map 供解析时对号入座。
   */
  private injectTokensOf(target: Constructor<any>): Map<number, Token> {
    const metas =
      (Reflect.getMetadata(METADATA_KEYS.inject, target) as
        | Array<{ token: Token; index: number }>
        | undefined) ?? [];
    return new Map(metas.map((m) => [m.index, m.token]));
  }

  /**
   * 解析 @Inject 显式 token（useValue / useFactory / useClass）：在消费方自有 providers 的定义条目里查找。
   *
   * - 未注册 fail-fast —— 静默注入 undefined 比抛错更难排查
   * - useValue：常量语义，直接取元数据里的值
   * - useFactory / useClass：启动期已物化进 owner 容器，此处同步取现成值
   * - 当前边界：只查消费方自有 providers，跨模块（imports / global）的 token
   *   转发暂不支持，未注册报错信息中说明
   */
  private resolveToken(
    token: Token,
    target: Constructor<any>,
    module: Constructor<any>,
  ): any {
    const definition = findDefinition(module, token);
    if (!definition) {
      throw new Error(
        `${target.name} 通过 @Inject 注入的 token "${String(token)}" ` +
          `未在 ${module.name} 的 providers 中注册（useValue / useFactory / useClass ` +
          `定义条目，当前仅支持消费方自有 providers 中的定义）`,
      );
    }
    if ("useFactory" in definition || "useClass" in definition) {
      return this.containerOf(module).get(definition.provide);
    }
    return definition.useValue;
  }

  /**
   * 解析单个构造器参数：确定实例归属 → 校验可见性 → 查缓存或实例化（递归）。
   *
   * @param provider 已通过类型守卫的依赖类
   * @param module 发起解析的模块（默认归属 + 报错语境）
   * @param rosters 消费方模块的可见性名册
   */
  private resolveProvider(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
    chain: Set<Constructor<any>>,
    target: Constructor<any>,
  ): any {
    const { container, contextModule } = this.locateOwner(
      provider,
      module,
      rosters,
    );

    this.assertVisible(provider, module, rosters);

    const cachedInstance = container.get(provider);

    const instance =
      cachedInstance ??
      new provider(
        ...this.resolveDependencies(
          provider,
          contextModule,
          new Set([...chain, target]),
        ),
      );
    if (!cachedInstance) {
      container.append(provider, instance);
    }
    return instance;
  }

  /**
   * 在预计算的 exports 配对名册上定位 provider 的归属。
   *
   * 默认属于发起解析的模块；名册命中时，实例归属与递归上下文一并切换到
   * 来源模块（缓存进谁家的登记表，子依赖按谁家的名册校验）。
   */
  private locateOwner(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
  ): {
    container: ModuleContainer;
    contextModule: Constructor<any>;
  } {
    const hit = rosters.exportedEntries.find((e) => e.provider === provider);

    let container = this.containerOf(module);
    let contextModule = module;
    if (hit) {
      container = this.containerOf(hit.source);
      contextModule = hit.source;
    }
    return { container, contextModule };
  }

  /** 可见性校验：依赖必须属于自身 providers，或名册（imports 展开 ∪ global 豁免）中可见 */
  private assertVisible(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
  ): void {
    const visible =
      rosters.ownProviders.includes(provider) ||
      rosters.exportedEntries.some((e) => e.provider === provider);
    if (!visible) {
      throw new Error(`${module.name} 的 providers 必须包含 ${provider.name}`);
    }
  }

  /**
   * 取模块的预计算名册（启动期 prepareRosters 生成）。
   * 未命中即框架不变量被破坏（模块不在 imports 图上），fail-fast 而非静默空名册。
   */
  private collectRosters(module: Constructor<any>): ModuleRosters {
    const rosters = this.rosterCache.get(module);
    if (!rosters) {
      throw new Error(
        `模块 ${module.name} 的可见性名册未预计算 —— 它不在启动 imports 图上（框架不变量被破坏）`,
      );
    }
    return rosters;
  }

  static create(app: Koa) {
    return new this(app);
  }
}

/**
 * 路径匹配：逐段比对，:xxx 段捕获为路径参数。
 * 命中返回 { id: '42' } 这样的参数表，不命中返回 null
 */
function matchPath(
  routeUrl: string,
  reqPath: string,
): Record<string, string> | null {
  const routeSegs = routeUrl.split("/").filter(Boolean);
  const reqSegs = reqPath.split("/").filter(Boolean);
  if (routeSegs.length !== reqSegs.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < routeSegs.length; i++) {
    if (routeSegs[i].startsWith(":")) {
      params[routeSegs[i].slice(1)] = decodeURIComponent(reqSegs[i]);
    } else if (routeSegs[i] !== reqSegs[i]) {
      return null;
    }
  }
  return params;
}
