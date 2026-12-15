import { v4 } from "uuid";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import {
  Constructor,
  ExportedEntry,
  ModuleRosters,
  RouteEntry,
  RouteInfo,
  METADATA_KEYS,
} from "../types";
import { Container, ModuleContainer } from "../ioc/container";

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

/** exports 条目是否为模块类（模块条目 = re-export 转发） */
function isModule(target: Constructor<any>): boolean {
  return Boolean(Reflect.getMetadata(METADATA_KEYS.module, target));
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

/**
 * Nest 执行器：读取模块元数据 → 实例化控制器 → 依赖注入 → 挂载到 Koa
 */
export class Nest {
  token = "";
  app: Koa;
  container: Container;
  modules: Constructor<any>[] = [];
  /** 模块级实例登记表：key 为模块类，value 为该模块的单例缓存 */
  private moduleContainers = new Map<Constructor<any>, ModuleContainer>();
  private globalEntries: ExportedEntry[] = [];

  constructor(app: Koa) {
    this.app = app;
    this.token = `__nestapp__${v4()}__`;
    this.container = new Container();
  }

  /** 入口：扫描模块，建立容器，收集路由并挂载到 Koa */
  execute(modules: Constructor<any>[] = []) {
    this.modules = modules;
    this.registerModuleContainers(modules);
    console.log("this.moduleContainers::::", this.moduleContainers);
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

  /** 为启动入参的每个模块建立实例登记表（嵌套 imports 的模块暂未覆盖） */
  private registerModuleContainers(modules: Constructor<any>[]) {
    for (const module of modules) {
      if (!this.moduleContainers.get(module)) {
        this.moduleContainers.set(module, new ModuleContainer());
      }
    }
  }

  /** 按模块类取实例登记表；未登记返回 undefined */
  private containerOf(module: Constructor<any>): ModuleContainer | undefined {
    return this.moduleContainers.get(module);
  }

  /** 实例化控制器，并把原型上登记的路由数组拍平成 RouteEntry */
  registerRoutes(
    controllers: Constructor<any>[] = [],
    module: Constructor<any>,
  ): RouteEntry[] {
    return controllers.flatMap((controller) => {
      const target = new controller(
        ...this.resolveDependencies(controller, module),
      );
      const routeInfos =
        (Reflect.getMetadata(METADATA_KEYS.method, controller.prototype) as
          | RouteInfo[]
          | undefined) ?? [];
      return routeInfos.map((routeInfo) => ({ target, routeInfo }));
    });
  }

  /** 把路由表挂载为 Koa 中间件：解析 body → 按 method + path（含 :param）匹配分发 */
  mountRoutes(routes: RouteEntry[]) {
    this.app.use(bodyParser());
    this.app.use(async (ctx) => {
      for (const entry of routes) {
        if (entry.routeInfo.type !== ctx.method) continue;
        const params = matchPath(entry.routeInfo.url, ctx.path);
        if (!params) continue;
        // 与 @koa/router 同一约定：路径参数挂到 ctx.params 供 @Param 取用
        (ctx as any).params = params;
        ctx.body = entry.target[entry.routeInfo.name](ctx) || {};
        return;
      }
    });
  }

  /**
   * 递归解析构造器参数类型（design:paramtypes）并实例化依赖。
   * 编排流程：守卫 → 收集名册 → 逐参数解析（归属 → 可见性 → 缓存/实例化）。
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
    return (
      paramTypes?.map((provider) => {
        assertParamType(target, provider);
        const globalEntrie = this.globalEntries.find(
          (entry) => entry.isGlobal && entry.provider === provider,
        );
        if (globalEntrie) {
          console.log("globalEntrie", globalEntrie);
          console.log("globalEntries::::", provider, target);
          return this.resolveProvider(
            provider,
            globalEntrie.source,
            rosters,
            chain,
            target,
          );
        }
        return this.resolveProvider(provider, module, rosters, chain, target);
      }) || []
    );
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

    const cachedInstance = container?.get(provider);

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
      container?.append(provider, instance);
    }
    return instance;
  }

  /**
   * 在递归展开后的 exports 配对名册上定位 provider 的归属。
   *
   * 默认属于发起解析的模块；名册命中时，实例归属与递归上下文一并切换到
   * 来源模块（缓存进谁家的登记表，子依赖按谁家的名册校验）。
   */
  private locateOwner(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
  ): {
    container: ModuleContainer | undefined;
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

  /** 可见性校验：依赖必须属于自身 providers，或 imports 链上（递归）导出的白名单 */
  private assertVisible(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
  ): void {
    const exported = rosters.exportedEntries.some(
      (e) => e.provider === provider,
    );
    console.log("this.globalEntries", this.globalEntries);
    const isGlobal = this.globalEntries.some((e) => e.provider === provider);

    if (!rosters.ownProviders.includes(provider) && !exported && !isGlobal) {
      throw new Error(`${module.name} 的 providers 必须包含 ${provider.name}`);
    }
  }

  /**
   * 收集消费方模块的可见性名册（对单个模块静态不变，每次解析调用读取一次）。
   * exports 白名单在此处递归展开完成，名册条目全部为 provider 配对。
   */
  private collectRosters(module: Constructor<any>): ModuleRosters {
    const ownProviders = readList(module, METADATA_KEYS.providers);
    const exportedEntries = readList(module, METADATA_KEYS.imports).flatMap(
      (source) => expandExports(source),
    );
    this.globalEntries = this.globalEntries.concat(
      exportedEntries?.filter((exp) => {
        const isGlobal = Reflect.getMetadata(METADATA_KEYS.global, exp.source);
        exp.isGlobal = isGlobal;
        return isGlobal;
      }),
    );
    return { ownProviders, exportedEntries };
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
