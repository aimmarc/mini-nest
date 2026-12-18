import Koa from "koa";
import bodyParser from "koa-bodyparser";
import {
  Constructor,
  Exportable,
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
 * 泛型按调用点声明元素形态：imports/controllers 是纯类名单，exports 是 Exportable。
 */
function readList<T = Constructor<any>>(
  target: Constructor<any>,
  key: string,
): T[] {
  return (Reflect.getMetadata(key, target) as T[] | undefined) || [];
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
 * 在模块自有 providers 中查找 token 的定义条目（useValue / useFactory / useClass / useExisting 共用）。
 * providers 只含类与定义条目（Providers 类型收口），typeof 过滤类后即为定义。
 */
function findDefinition(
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
function isModule(target: unknown): target is Constructor<any> {
  return (
    typeof target === "function" &&
    Boolean(Reflect.getMetadata(METADATA_KEYS.module, target))
  );
}

/** 模块是否标记为 @Global（全局可见性豁免的依据） */
function isGlobal(target: Constructor<any>): boolean {
  return Boolean(Reflect.getMetadata(METADATA_KEYS.global, target));
}

/**
 * Nest 铁律启动期校验（fail-fast，元数据写错时启动即报而不是注入期莫名炸）：
 * ① exported ⊆ 自身 providers —— exports 是许可，providers 是资格，两个名单都得写；
 *    三种条目形态（类 / 裸 token / 定义对象引用）统一按"名字在 providers 有户口"校验
 * ② 被 re-export 的模块 ∈ 自身 imports —— 转发的必须是自己看得见的模块
 */
function assertModuleIntegrity(module: Constructor<any>): void {
  const providers = readList<Exportable>(module, METADATA_KEYS.providers);
  const imports = readList(module, METADATA_KEYS.imports);

  for (const entry of readList<Exportable>(module, METADATA_KEYS.exports)) {
    // 类条目：模块 → re-export 校验；普通 provider → 名单资格校验
    if (typeof entry === "function") {
      // isModule 守卫的 else 分支会把 Constructor 排除成 never，
      // 报错文案里用局部变量固定住类类型
      const cls: Constructor<any> = entry;
      if (isModule(entry)) {
        if (!imports.includes(entry)) {
          throw new Error(
            `${module.name} 转发了 ${cls.name}，但它不在自身 imports 中 —— ` +
              `re-export 的模块必须先被 import`,
          );
        }
      // 类条目三种资格：直接登记为 provider / 只作为某定义条目的 token（类作 token）
      // / 模块 re-export。findDefinition 按 provide === cls 查定义条目，
      // 复用 token 查找链的同一份谓词，避免比较方向写反
      } else if (
        !providers.includes(cls) &&
        !findDefinition(module, cls)
      ) {
        throw new Error(
          `${module.name} 导出了 ${cls.name}，但它不在自身 providers 中 —— ` +
            `exported provider 必须先登记为 provider`,
        );
      }
      continue;
    }
    // token 形态：裸 token 或定义对象引用 —— 统一取名字查户口
    const token =
      typeof entry === "object" && "provide" in entry ? entry.provide : entry;
    if (!providers.some((p) => typeof p === "object" && p.provide === token)) {
      throw new Error(
        `${module.name} 导出了 token "${String(token)}"，但它不在自身 providers 中 —— ` +
          `exported provider 必须先登记为 provider`,
      );
    }
  }
}

/**
 * 递归展开一个模块的 exports 白名单，产出带 owner 的配对名册。
 *
 * 三种条目形态归一化为"名字"：
 * - 类条目 → 本身；模块条目 → 递归进它的 exports，owner 随层级更新
 * - 裸 token → 本身；定义对象引用 → 只取 provide（导出的是名字不是定义）
 * visited 防环：自转发 / 互转发模块链在此截断（返回空集）。
 */
function expandExports(
  source: Constructor<any>,
  visited: Set<Constructor<any>> = new Set(),
): ExportedEntry[] {
  if (visited.has(source)) return [];
  visited.add(source);
  return readList<Exportable>(source, METADATA_KEYS.exports).flatMap(
    (entry): ExportedEntry[] => {
      if (typeof entry === "function") {
        return isModule(entry)
          ? expandExports(entry, visited)
          : [{ provider: entry, source }];
      }
      // token 形态：裸 token 或定义对象引用，统一取名字
      const token =
        typeof entry === "object" && "provide" in entry ? entry.provide : entry;
      return [{ provider: token, source }];
    },
  );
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
            await this.resolveFactory(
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

  /** token 定义的查找结果：定义条目 + 它住在哪个模块（owner） */
  private locateDefinition(
    token: Token,
    module: Constructor<any>,
  ): { definition: ProviderDefinition; owner: Constructor<any> } | undefined {
    // 1. 本模块自有 providers（现状逻辑）
    const own = findDefinition(module, token);
    if (own) return { definition: own, owner: module };

    // 2. 可见性名册回源：exportedEntries 已含 imports 链递归展开 + @Global 并入
    const hit = this.collectRosters(module).exportedEntries.find(
      (entry) => entry.provider === token, // provider 放宽为 Constructor | Token 后成立
    );
    if (hit) {
      // 铁律① 保证：导出的 token 必在声明方自有 providers 里。
      // 未命中即校验被绕过（框架不变量被破坏），带语境 fail-fast 而非非空断言
      const sourceDefinition = findDefinition(hit.source, token);
      if (!sourceDefinition) {
        throw new Error(
          `token "${String(token)}" 被 ${hit.source.name} 导出但未在其 providers 中` +
            `登记（框架不变量被破坏，铁律① 校验应已拦截）`,
        );
      }
      return { definition: sourceDefinition, owner: hit.source };
    }
    return undefined;
  }

  /**
   * 启动期递归解析单个 token：定位定义与归属 → 按形态物化，结果进 owner 容器。
   *
   * - 单例归属声明方：值物化进 owner（定义所在模块）的容器，多个消费方共享同一份
   *   ——与类 provider 的 locateOwner 语义对齐
   * - await 链即拓扑序：inject 指向的依赖全部落地后本条目才物化（隐式拓扑排序）
   * - 缓存判断放在防环前：菱形依赖（已完成解析的 token 再次被引用）不会误报成环
   * - 仅在启动期 prepareFactories 内运行；消费期 resolveToken 查容器必然命中
   */
  private async resolveFactory(
    token: Token,
    module: Constructor<any>,
    chain: Set<Token>,
  ): Promise<any> {
    // 1. 定位定义与归属：自有 providers 优先，其次可见性名册回源（imports 展开 ∪ @Global）
    const located = this.locateDefinition(token, module);
    if (!located) {
      throw new Error(
        `token "${String(token)}" 未在 ${module.name} 的可见范围内注册` +
          `（自有 providers / imports 链 exports / @Global 均未命中）`,
      );
    }
    const { definition, owner } = located;
    const container = this.containerOf(owner);

    // 2. 查缓存：已解析直接返回（终态，保证单例）
    const cached = container.get(token);
    if (cached !== undefined) return cached;

    // 3. 防环：token 解析链上重复出现即报错
    if (chain.has(token))
      throw new Error(
        `token 循环依赖: ${[...chain, token].map(String).join(" → ")}`,
      );
    chain.add(token);

    // 4. 形态分发收口在 materialize（ProviderDefinition 的唯一消费点）；
    //    依赖解析发生在 owner 上下文 —— 定义住在谁家，依赖就按谁家的可见性查
    const value = await this.materialize(definition, owner, chain);
    container.append(token, value);
    return value;
  }

  /**
   * 按定义形态分发物化 —— ProviderDefinition 全部联合成员的唯一消费点。
   *
   * owner 是定义条目所在的模块（不一定是发起解析的消费方）：
   * 实现类的类依赖、inject 的 token 依赖均按 owner 的可见性解析。
   *
   * 维护约定：新增联合成员时，只需在此加一个分支；末尾的 never 赋值会对
   * 未处理的新成员编译报错，把「改类型到处报错、漏改一处静默出错」
   * 的散射式维护收口为单点。
   */
  private async materialize(
    definition: ProviderDefinition,
    owner: Constructor<any>,
    chain: Set<Token>,
  ): Promise<unknown> {
    // useValue：常量直取（同样入容器，消费期统一查表）
    if ("useValue" in definition) return definition.useValue;

    // useFactory：先递归解析 inject 依赖，全部落地后 factory 才调用
    if ("useFactory" in definition) {
      const deps = await Promise.all(
        (definition.inject ?? []).map((dep) =>
          this.resolveFactory(dep, owner, chain),
        ),
      );
      return definition.useFactory(...deps);
    }

    // useClass：实例化实现类（类依赖按 owner 可见性走同步递归解析链）
    if ("useClass" in definition) {
      const impl = definition.useClass;
      return new impl(...this.resolveDependencies(impl, owner));
    }

    // useExisting：别名转发 —— 转投目标 token，与目标共享同一份值
    if ("useExisting" in definition) {
      const target = definition.useExisting;
      // 类作 token 后「函数」不再能判别类 provider：目标可能是定义条目的
      // provide（token 语义）也可能是登记的类 provider。判别依据改为
      // 「owner 可见范围内是否存在以它为 token 的定义条目」
      if (typeof target !== "function" || this.definitionVisible(target, owner)) {
        // token 目标：递归 token 解析（别名 → 别名 → … → 终值；成环由共享 chain 报）
        return this.resolveFactory(target, owner, chain);
      }
      // 类目标：走类解析链（可见性名册 + 类容器缓存），与 useClass 同层；
      // token 物化入口没有类祖先，chain 从空起
      return this.resolveClassInstance(
        target,
        owner,
        this.collectRosters(owner),
        new Set(),
      );
    }

    // 穷尽检查：所有成员处理后 definition 应为 never；
    // 新增联合成员而未在此加分及时，本行编译报错
    const _exhaustive: never = definition;
    return _exhaustive;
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
      this.rosterCache.set(module, {
        ownProviders: readProviders(module).filter(
          (entry): entry is Constructor<any> => typeof entry === "function",
        ),
        exportedEntries: [...entryMap.values()],
      });
    }
  }

  /**
   * 目标 token 在 module 可见范围内是否存在定义条目（自有 providers 或
   * imports 链 exports 回源后的定义）。用于区分「类作 token」与「登记的
   * 类 provider」——后者只出现在 ownProviders / 类形态名册里，无定义条目。
   */
  private definitionVisible(
    token: Token,
    module: Constructor<any>,
  ): boolean {
    if (findDefinition(module, token)) return true;
    const hit = this.collectRosters(module).exportedEntries.find(
      (e) => e.provider === token,
    );
    return hit !== undefined && findDefinition(hit.source, token) !== undefined;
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
        // 类作 token：paramtype 类若不是登记的类 provider（也未出现在名册），
        // 但本模块 providers 里有以它为 token 的定义条目，则转投 token 解析链
        // ——真实 Nest 语义：paramtype 即 token。已导出的定义 token 走下方
        // 类路径（名册命中 → 定位到声明方容器）同样可达，无需特判
        if (
          !rosters.ownProviders.includes(provider) &&
          findDefinition(module, provider)
        ) {
          return this.resolveToken(provider, target, module);
        }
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
   * 解析 @Inject 显式 token：定位定义（自有 providers → 名册回源）后查 owner 容器。
   *
   * - 未命中 fail-fast —— 静默注入 undefined 比抛错更难排查
   * - 全部定义形态（useValue / useFactory / useClass / useExisting）启动期均已
   *   物化进 owner 容器，此处同步查表现成值，不做任何运行时创建
   * - has 守卫：物化未完成即被引用（别名 ↔ 类互相引用的环）启动期即报
   */
  private resolveToken(
    token: Token,
    target: Constructor<any>,
    module: Constructor<any>,
  ): any {
    const located = this.locateDefinition(token, module);
    if (!located) {
      throw new Error(
        `${target.name} 通过 @Inject 注入的 token "${String(token)}" ` +
          `未在 ${module.name} 的可见范围内注册` +
          `（自有 providers / imports 链 exports / @Global 均未命中）`,
      );
    }
    // 值归属声明方容器：own 命中时 owner === module，跨模块命中时切到 source
    const container = this.containerOf(located.owner);
    if (!container.has(token)) {
      throw new Error(
        `token "${String(token)}" 尚未物化即被 ${target.name} 引用（疑似循环依赖）`,
      );
    }
    return container.get(token);
  }

  /**
   * 解析单个构造器参数：确定实例归属 → 校验可见性 → 查缓存或实例化（递归）。
   *
   * target 为解析链的根类（通常是 Controller），作为根标记进入 chain——
   * 类依赖链绕回根时（A → B → A），resolveDependencies 入口检查即报。
   *
   * @param provider 已通过类型守卫的依赖类
   * @param module 发起解析的模块（默认归属 + 报错语境）
   * @param rosters 消费方模块的可见性名册
   * @param chain 祖先装配链（不含 provider 本身）
   * @param target 类解析链的根
   */
  private resolveProvider(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
    chain: Set<Constructor<any>>,
    target: Constructor<any>,
  ): any {
    return this.resolveClassInstance(
      provider,
      module,
      rosters,
      new Set([...chain, target]),
    );
  }

  /**
   * 类实例化的公共底层：归属定位 → 可见性校验 → 缓存命中或实例化。
   *
   * chain 为"装配中"的祖先链（不含 provider 本身），是否加入根标记由调用方决定：
   * 构造器依赖链有根（Controller）时加入；token 物化入口（useClass / useExisting
   * 指向类）没有类祖先，从空链起——绕回检测交给 resolveDependencies 的递归路径。
   */
  private resolveClassInstance(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
    chain: Set<Constructor<any>>,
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
      new provider(...this.resolveDependencies(provider, contextModule, chain));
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
