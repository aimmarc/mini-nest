import { Context } from "koa";
import {
  Constructor,
  METADATA_KEYS,
  ModuleRosters,
  ProviderDefinition,
  REQUEST,
  ReqCtx,
  Scope,
  Token,
} from "../types";
import { ModuleContainer } from "../ioc/container";
import {
  assertParamType,
  effectiveScope,
  findDefinition,
  findDefinitions,
  readProviders,
} from "./metadata";

/**
 * 运行时 DI 引擎：token 物化（useValue / useFactory / useClass / useExisting）
 * 与类依赖解析的唯一实现，持有两份核心状态——
 * - moduleContainers：模块级单例登记表（key 为模块类）
 * - rosterCache：可见性名册（启动期预计算，解析期只查不算）
 */
export class Resolver {
  /** 模块级实例登记表：key 为模块类，value 为该模块的单例缓存 */
  private moduleContainers = new Map<Constructor<any>, ModuleContainer>();
  /** 可见性名册缓存：启动期预计算，解析期只查不算 */
  private rosterCache = new Map<Constructor<any>, ModuleRosters>();
  /**
   * multi 聚合的工作区（跨 prepareFactories 两遍物化的暂存）：
   * key = 模块类 → token → 聚合状态。值条目在第一遍物化、类条目在第二遍，
   * 全部就位后才把最终数组写进模块容器（中途不进缓存，避免半成品被消费）。
   * 槽位按声明序预分配，跨遍物化不乱序；running 标记拦截聚合中的自引用环。
   */
  private multiAggregations = new Map<
    Constructor<any>,
    Map<
      Token,
      { defs: ProviderDefinition[]; values: unknown[]; filled: boolean[]; running: boolean }
    >
  >();

  /**
   * 容器级运行时查找（app.get 的底层）：全图逐模块翻找 token。
   *
   * 有意绕过注入期可见性铁律——它是逃生通道（引导期 useLogger / 测试 / 框架集成点），
   * 不是业务装配路径；业务依赖仍必须走构造注入的可见性校验。
   * token 出现在多个模块时按图扫描顺序取首个命中（启动期确定性，非运行时随机）。
   * 未找到 fail-fast 抛错：静默返回 null 会让 useLogger(null) 这类调用变成无声降级。
   */
  get<T = any>(providerKey: Token): T {
    const container = [...this.moduleContainers.values()].find((c) =>
      c.has(providerKey),
    );
    if (!container) {
      // 类 token 只报名字（打整个类体没法看）；注意 controller 不在容器里（走路由不走 DI）
      const label =
        typeof providerKey === "function" ? providerKey.name : String(providerKey);
      throw new Error(
        `[nest] get: token ${label} 未在任何模块的容器中登记（检查是否已 execute/listen 完成装配；controller 不经容器，勿用 get 获取）`,
      );
    }
    return container.get(providerKey) as T;
  }

  // ── 启动期登记（由 executor 编排调用）─────────────────────────────────────

  /** 图扫描时为每个可达模块登记容器（嵌套模块不再缺席，缓存必然有归属） */
  ensureContainer(module: Constructor<any>): void {
    if (!this.moduleContainers.has(module)) {
      this.moduleContainers.set(module, new ModuleContainer());
    }
  }

  /** 名册预计算完成后写入缓存；解析期 collectRosters 退化为一次 Map 读取 */
  registerRoster(module: Constructor<any>, rosters: ModuleRosters): void {
    this.rosterCache.set(module, rosters);
  }

  // ── token 物化链路（启动期执行）───────────────────────────────────────────

  /**
   * token 定义的查找结果：定义条目 + 它住在哪个模块（owner）
   */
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
   *
   * multi 分支：同 token 存在 multi 条目时走聚合解析（本模块自有 providers 收集，
   * 对齐真 Nest 的模块局部语义）；混用 multi 与非 multi 即歧义注册，fail-fast。
   *
   * @param deferClass 当前是否处于 prepareFactories 的类条目遍（两遍物化的相位）：
   *   类条目（useClass/useExisting）延后到第二遍实例化——保证类构造器注入的
   *   factory token 已全部就位。递归调用（factory inject 等）透传当前相位。
   */
  async resolveFactory(
    token: Token,
    module: Constructor<any>,
    chain: Set<Token>,
    deferClass = false,
  ): Promise<any> {
    // 0. 同 token 多条定义的歧义防线（模块局部语义，两条对称 fail-fast）：
    //    谓词作用在同一数组的「不同元素」上——混用时两个 some 同时为真，互斥的是
    //    单个元素，不是命中集合。拍平写法让「先验歧义、再走聚合」一眼可见。
    const ownDefs = findDefinitions(module, token);
    const hasMulti = ownDefs.some((d) => d.multi === true);
    const hasNonMulti = ownDefs.some((d) => d.multi !== true);
    if (hasMulti && hasNonMulti) {
      throw new Error(
        `token "${String(token)}" 在 ${module.name} 中混用了 multi 与非 multi 定义 ` +
          `（歧义注册）：同一 token 要么全部 multi（注入得数组），要么单条非 multi（注入得单值）`,
      );
    }
    if (hasMulti) {
      return this.resolveMulti(token, module, ownDefs, chain, deferClass);
    }
    // 重复非 multi：此前 findDefinition 静默取首个命中（声明序先赢），注入目标
    // 不唯一却没有信号——收严为 fail-fast，与 multi 混用的歧义防线对称
    if (ownDefs.length > 1) {
      throw new Error(
        `token "${String(token)}" 在 ${module.name} 中重复注册了 ${ownDefs.length} 条非 multi 定义 ` +
          `（歧义注册）：注入目标不唯一，请合并为一条，或给需要聚合的条目统一加 multi: true`,
      );
    }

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

    // 3. 防环：token 解析链上重复出现即报错。chain 全局共享（跨模块跨条目），
    //    但「解析完成即出链」——防环只针对进行中的引用；否则同名字符串 token
    //    在两个兄弟模块各注册一份时，后解析的一方会被前者的链上残留误报成环
    if (chain.has(token))
      throw new Error(
        `token 循环依赖: ${[...chain, token].map(String).join(" → ")}`,
      );
    chain.add(token);
    let value: any;
    try {
      // 4. 形态分发收口在 materialize（ProviderDefinition 的唯一消费点）；
      //    依赖解析发生在 owner 上下文 —— 定义住在谁家，依赖就按谁家的可见性查
      value = await this.materialize(definition, owner, chain, deferClass);
    } finally {
      chain.delete(token); // 完成/失败都出链：失败时也不让残留污染后续兄弟条目的解析
    }
    container.append(token, value);
    return value;
  }

  /**
   * multi 聚合解析：把本模块同 token 的全部 multi 条目按声明序物化成数组。
   *
   * 跨遍物化：prepareFactories 分两遍（先 value/factory 后 class/existing），
   * 聚合数组用「槽位预分配 + filled 标记」记账——每遍只物化属于当前相位的条目，
   * 全部就位才写进模块容器（终态）。中途的半成品不进缓存，消费方（生命周期
   * 钩子、请求期查表）必然在两遍完成后才读容器，拿到的永远是完整数组。
   */
  private async resolveMulti(
    token: Token,
    module: Constructor<any>,
    defs: ProviderDefinition[],
    chain: Set<Token>,
    deferClass: boolean,
  ): Promise<unknown[]> {
    const container = this.containerOf(module); // 聚合是模块局部语义，owner 即本模块
    const cached = container.get(token);
    if (cached !== undefined) return cached; // 聚合已完成（终态）

    let ws = this.multiAggregations.get(module)?.get(token);
    if (!ws) {
      ws = {
        defs,
        values: new Array(defs.length),
        filled: new Array(defs.length).fill(false),
        running: false,
      };
      this.multiAggregations.set(module, (this.multiAggregations.get(module) ?? new Map()).set(token, ws));
    }
    if (ws.running) {
      throw new Error(
        `token "${String(token)}" 的 multi 聚合在解析中被再次引用（循环依赖：` +
          `条目经 useExisting / factory inject 绕回了自身 token）`,
      );
    }
    ws.running = true;
    try {
      for (let i = 0; i < defs.length; i++) {
        if (ws.filled[i]) continue; // 前一遍已物化的槽位跳过
        if (this.isClassLike(defs[i]) !== deferClass) continue; // 不属于当前遍
        ws.values[i] = await this.materialize(defs[i], module, chain, deferClass);
        ws.filled[i] = true;
      }
    } finally {
      ws.running = false;
    }
    if (ws.filled.every(Boolean)) {
      container.append(token, ws.values); // 全部就位 → 终态写容器
      this.multiAggregations.get(module)!.delete(token); // 工作区退役
    }
    return container.get(token) ?? ws.values;
  }

  /** 条目是否为类形态（useClass / useExisting）——与 executor 两遍物化的相位划分同一规则 */
  private isClassLike(def: ProviderDefinition): boolean {
    return "useClass" in def || "useExisting" in def;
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
    deferClass: boolean,
  ): Promise<unknown> {
    // useValue：常量直取（同样入容器，消费期统一查表）
    if ("useValue" in definition) return definition.useValue;

    // useFactory：先递归解析 inject 依赖，全部落地后 factory 才调用
    if ("useFactory" in definition) {
      const deps = await Promise.all(
        (definition.inject ?? []).map((dep) =>
          this.resolveFactory(dep, owner, chain, deferClass),
        ),
      );
      return definition.useFactory(...deps);
    }

    // useClass：实例化实现类（类依赖按 owner 可见性走同步递归解析链）。
    // 非 DEFAULT 实现类 fail-fast：token 物化只发生在启动期，请求级实现类
    // 物化出来的单例会让 scope 声明沦为谎言（每请求重建永远不发生）
    if ("useClass" in definition) {
      const impl = definition.useClass;
      if (effectiveScope(impl) !== Scope.DEFAULT) {
        throw new Error(
          `useClass 指向非 DEFAULT 作用域的实现类 ${impl.name} —— ` +
            `token 形态暂不支持请求级/瞬态实现（请改用类 provider 登记方式）`,
        );
      }
      return new impl(...this.resolveDependencies(impl, owner));
    }

    // useExisting：别名转发 —— 转投目标 token，与目标共享同一份值
    if ("useExisting" in definition) {
      const target = definition.useExisting;
      // 类作 token 后「函数」不再能判别类 provider：目标可能是定义条目的
      // provide（token 语义）也可能是登记的类 provider。判别依据改为
      // 「owner 可见范围内是否存在以它为 token 的定义条目」
      if (
        typeof target !== "function" ||
        this.definitionVisible(target, owner)
      ) {
        // token 目标：递归 token 解析（别名 → 别名 → … → 终值；成环由共享 chain 报）
        return this.resolveFactory(target, owner, chain, deferClass);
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
   * 目标 token 在 module 可见范围内是否存在定义条目（自有 providers 或
   * imports 链 exports 回源后的定义）。用于区分「类作 token」与「登记的
   * 类 provider」——后者只出现在 ownProviders / 类形态名册里，无定义条目。
   */
  private definitionVisible(token: Token, module: Constructor<any>): boolean {
    if (findDefinition(module, token)) return true;
    const hit = this.collectRosters(module).exportedEntries.find(
      (e) => e.provider === token,
    );
    return hit !== undefined && findDefinition(hit.source, token) !== undefined;
  }

  // ── 类依赖解析链路（启动期物化 + 消费期共用）──────────────────────────────

  /**
   * 递归解析构造器参数类型（design:paramtypes）并实例化依赖。
   * 编排流程：守卫 → 取名册 → 逐参数解析（归属 → 可见性 → 缓存/实例化）。
   *
   * @param target 当前要解析依赖的类（入口通常是 Controller，递归中是 Provider）
   * @param module 发起解析的模块 —— 可见性名册的判定语境
   * @param chain 当前"装配中"的类链（已 new 但未 new 完），用于检测循环依赖
   * @param reqCtx 请求期物化上下文（可选）——启动期调用链不携带；请求期由
   *   resolveForRequest 注入。它随递归逐层下行，直到最深处的参数位：
   *   REQUEST token 拆包投递 ctx，请求级类查 per-request cache
   * @returns 实参数组 —— 按构造器参数顺序排列的依赖实例
   */
  resolveDependencies(
    target: Constructor<any>,
    module: Constructor<any>,
    chain: Set<Constructor<any>> = new Set(),
    reqCtx?: ReqCtx,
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
        // ① 框架保留 token 最先拦截：REQUEST 不查任何名册——它的值不在容器里，
        //    在请求现场。reqCtx 是递归「随行行李」，行至此处拆包投递 ctx；
        //    启动期调用链不携带 reqCtx → 撞上即 fail-fast（单例注入 REQUEST 被堵死）
        if (explicitToken === REQUEST) {
          if (!reqCtx) {
            throw new Error(
              `${target.name} 注入了 REQUEST —— 请求上下文只在请求期物化的类中存在。` +
                `请把消费方声明为 @Injectable({ scope: Scope.REQUEST })`,
            );
          }
          return reqCtx.ctx;
        }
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
        return this.resolveProvider(
          provider,
          module,
          rosters,
          chain,
          target,
          reqCtx,
        );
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
    // multi 聚合是模块局部语义（对齐真 Nest）：命中别的模块导出的 multi 定义时
    // 不做跨模块聚合，fail-fast 指引消费方自行声明——静默拿到别家数组会让
    // 「聚合范围 = 本模块 providers」这条铁律形同虚设
    if (located.definition.multi === true && located.owner !== module) {
      throw new Error(
        `token "${String(token)}" 是 ${located.owner.name} 声明的 multi provider，` +
          `${target.name}（${module.name}）不能经 imports 跨模块聚合注入。` +
          `请在 ${module.name} 的 providers 中自行声明同名 multi 条目`,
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
   * @param reqCtx 请求期物化上下文（透传给 resolveClassInstance）
   */
  private resolveProvider(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
    chain: Set<Constructor<any>>,
    target: Constructor<any>,
    reqCtx?: ReqCtx,
  ): any {
    return this.resolveClassInstance(
      provider,
      module,
      rosters,
      new Set([...chain, target]),
      reqCtx,
    );
  }

  /**
   * 类实例化的公共底层：归属定位 → 可见性校验 → 按 scope 分流。
   *
   * chain 为"装配中"的祖先链（不含 provider 本身），是否加入根标记由调用方决定：
   * 构造器依赖链有根（Controller）时加入；token 物化入口（useClass / useExisting
   * 指向类）没有类祖先，从空链起——绕回检测交给 resolveDependencies 的递归路径。
   *
   * scope 分流（分流依据是物化时刻，而非取值方式）：
   * - REQUEST：请求期通道——per-request cache 查/建（「请求内同一」的机制根基），
   *   启动期撞上（reqCtx 缺省）即传染性 fail-fast；
   * - TRANSIENT：每次注入都现场 new、不进任何仓（共享边界的最小档）——
   *   单例消费方在启动期物化（reqCtx 缺省）时撞上即 fail-fast：单例构造一次，
   *   字段里钉死的「瞬态」实例从此不再新建，承诺被消费方生命周期吃掉；
   *   请求期消费链（reqCtx 在场）合法——每个注入点一个新实例；
   * - DEFAULT：现有单例路径，行为与 reqCtx 无关（reqCtx 随行但不消费——
   *   单例子树里可能有其他参数位需要它）。
   */
  resolveClassInstance(
    provider: Constructor<any>,
    module: Constructor<any>,
    rosters: ModuleRosters,
    chain: Set<Constructor<any>>,
    reqCtx?: ReqCtx,
  ): any {
    const { container, contextModule } = this.locateOwner(
      provider,
      module,
      rosters,
    );

    this.assertVisible(provider, module, rosters);

    const scope =
      (Reflect.getMetadata(METADATA_KEYS.injectableScope, provider) as
        | Scope
        | undefined) ?? Scope.DEFAULT;

    if (scope === Scope.TRANSIENT) {
      if (!reqCtx) {
        throw new Error(
          `${provider.name} 声明了 TRANSIENT 作用域，无法在启动期物化。\n` +
            `瞬态实例每次注入都新建——单例消费方的构造器只跑一次，` +
            `字段里钉死的实例会让瞬态承诺失效。` +
            `请把消费方声明为请求级（@Injectable({ scope: Scope.REQUEST })）` +
            `或将瞬态依赖下沉到请求期物化的链路中`,
        );
      }
      // 请求期通道：每个注入点现场 new、不查不写任何 cache——
      // 即使同一请求内两处注入同一瞬态类，拿到的也是两个独立实例
      return new provider(
        ...this.resolveDependencies(provider, contextModule, chain, reqCtx),
      );
    }
    if (scope === Scope.REQUEST) {
      // 启动期单例物化链撞上请求级：传染性 fail-fast——单例在启动期创建，
      // 那时没有请求，构造器参数里不可能注入请求级实例；undefined 占位
      // 是永久残缺，明确报错逼用户在源头处理
      if (!reqCtx) {
        throw new Error(
          `${provider.name} 是请求级 provider（scope: REQUEST），无法在启动期物化。\n` +
            `—— 单例 provider 依赖了它：请求级实例只能被请求级消费者引用，` +
            `请把消费方声明为 @Injectable({ scope: Scope.REQUEST })，或将请求级依赖下沉到 controller 层；\n` +
            `—— AOP 层（守卫/拦截器/过滤器/中间件）的请求级作用域暂不支持`,
        );
      }
      // 请求期通道：per-request cache 查/建——同一请求内多处注入拿到同一实例
      //（同一性承诺），跨请求 cache 随请求帧丢弃、必然重建（生命周期承诺）
      if (reqCtx.cache.has(provider)) return reqCtx.cache.get(provider);
      const instance = new provider(
        ...this.resolveDependencies(provider, contextModule, chain, reqCtx),
      );
      reqCtx.cache.set(provider, instance);
      return instance;
    }

    // DEFAULT 单例路径：命中缓存直接返回（终态）；未命中才构造 + 入 owner 容器
    const cachedInstance = container.get(provider);
    if (cachedInstance !== undefined) return cachedInstance;
    const instance = new provider(
      ...this.resolveDependencies(provider, contextModule, chain, reqCtx),
    );
    container.append(provider, instance);
    return instance;
  }

  /**
   * 请求期物化入口：请求级 controller 及其请求级子树在请求帧内现场建树。
   *
   * 与启动期通道是同一个递归（resolveDependencies）——区别只在驱动方式：
   * 带 reqCtx → REQUEST token 返回 ctx、请求级类查 per-request cache；
   * 不带 → 现有单例路径（启动期）。per-request cache 挂在本方法局部作用域，
   * 天然实现「请求结束即弃」，无需任何清理逻辑。
   *
   * 顶层 controller 直接构造，不走 resolveClassInstance——与启动期 DEFAULT
   * controller 的 `new controller(...resolveDependencies(...))` 完全对称：
   * controller 的合法性由 @Module 的 controllers 声明保证（assertVisible
   * 校验的是 providers 名册，controller 不在其中）；构造器参数的可见性与
   * scope 分流由 resolveDependencies 递归逐位把关。实例不进任何容器——
   * 它的生命周期就是本次请求帧。
   *
   * @param cls 请求级 controller 类引用（路由表 deferred 条目存的配方）
   * @param module controller 归属模块（可见性判定语境）
   * @param ctx 当前请求的 Koa 上下文（REQUEST token 的投递源）
   */
  resolveForRequest(
    cls: Constructor<any>,
    module: Constructor<any>,
    ctx: Context,
  ): any {
    this.collectRosters(module); // 不变量守卫：模块必须已登记名册
    const reqCtx: ReqCtx = { ctx, cache: new Map() };
    return new cls(...this.resolveDependencies(cls, module, new Set(), reqCtx));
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

  // ── 状态访问 ──────────────────────────────────────────────────────────────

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

  /**
   * 取模块的预计算名册（启动期 prepareRosters 生成）。
   * 未命中即框架不变量被破坏（模块不在 imports 图上），fail-fast 而非静默空名册。
   */
  collectRosters(module: Constructor<any>): ModuleRosters {
    const rosters = this.rosterCache.get(module);
    if (!rosters) {
      throw new Error(
        `模块 ${module.name} 的可见性名册未预计算 —— 它不在启动 imports 图上（框架不变量被破坏）`,
      );
    }
    return rosters;
  }
}
