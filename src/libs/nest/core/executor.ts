import { v4 } from "uuid";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { Constructor, RouteEntry, RouteInfo, METADATA_KEYS } from "../types";
import { Container } from "../ioc/container";

/**
 * Nest 执行器：读取模块元数据 → 实例化控制器 → 依赖注入 → 挂载到 Koa
 */
export class Nest {
  token = "";
  app: Koa;
  container: Container;

  constructor(app: Koa) {
    this.app = app;
    this.token = v4();
    this.container = new Container();
  }

  /** 入口：扫描模块，收集路由并挂载到 Koa */
  execute(modules: Constructor<any>[]) {
    const routes = modules
      .map((m) =>
        this.registerRoutes(
          Reflect.getMetadata(METADATA_KEYS.controllers, m) as
            | Constructor<any>[]
            | undefined,
        ),
      )
      .flat();
    this.mountRoutes(routes);
  }

  /** 实例化控制器，并把原型上登记的路由数组拍平成 RouteEntry */
  registerRoutes(controllers: Constructor<any>[] = []): RouteEntry[] {
    return controllers.flatMap((c) => {
      const target = new c(...this.resolveDependencies(c));
      const infos =
        (Reflect.getMetadata(METADATA_KEYS.method, c.prototype) as
          | RouteInfo[]
          | undefined) ?? [];
      return infos.map((routeInfo) => ({ target, routeInfo }));
    });
  }

  /** 把路由表挂载为 Koa 中间件：解析 body → 按 method + path（含 :param）匹配分发 */
  mountRoutes(routes: RouteEntry[]) {
    this.app.use(bodyParser());
    this.app.use(async (ctx) => {
      for (const r of routes) {
        if (r.routeInfo.type !== ctx.method) continue;
        const params = matchPath(r.routeInfo.url, ctx.path);
        if (!params) continue;
        // 与 @koa/router 同一约定：路径参数挂到 ctx.params 供 @Param 取用
        (ctx as any).params = params;
        ctx.body = r.target[r.routeInfo.name](ctx) || {};
        return;
      }
    });
  }

  /**
   * 递归解析构造器参数类型（design:paramtypes）并实例化依赖。
   *
   * @param target 当前要解析依赖的类（入口通常是 Controller，递归中是 Provider）
   * @param chain 当前"装配中"的类链（已 new 但未 new 完），用于检测循环依赖
   * @returns 实参数组 —— 按构造器参数顺序排列的依赖实例
   */
  resolveDependencies(
    target: Constructor<any>,
    chain: Set<Constructor<any>> = new Set(),
  ): any[] {
    if (!target) return [];
    if (chain.has(target))
      throw new Error(
        `循环依赖: ${[...chain, target].map((c) => c.name).join(" → ")}`,
      );
    const paramTypes = Reflect.getMetadata(
      METADATA_KEYS.paramtypes,
      target,
    ) as Constructor<any>[] | undefined;
    return (
      paramTypes?.map((p: any) => {
        if (p === undefined)
          throw new Error(
            `${target.name} 的构造器参数类型在运行时丢失（undefined）——` +
              `通常是模块循环 import 导致元数据在加载期被写坏，` +
              `请断开 import 环，或改用惰性引用（forwardRef 思路）`,
          );
        if (p === Object)
          throw new Error(
            `${target.name} 的参数类型无法在运行时解析（用了 interface / any / 联合类型，` +
              `它们会被编译为 Object），请改用类引用`,
          );
        const cached = this.container.get(p);
        const dep =
          cached || new p(...this.resolveDependencies(p, new Set([...chain, target])));
        if (!cached) this.container.append(p, dep);
        return dep;
      }) || []
    );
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
