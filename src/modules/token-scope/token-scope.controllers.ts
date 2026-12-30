/**
 * token 解析五场景演示的控制器：每个端点注入一个「同名 token」，响应里带回
 * 实际拿到的值——同名不同名、注入的是哪一个，请求一次即可亲眼验证。
 *
 * 对照表（resolver.locateDefinition 的三层查找规则）：
 * | 场景                                     | 端点                  | 谁赢           |
 * |------------------------------------------|-----------------------|----------------|
 * | ① 同名 token 注册在互不可见的两个模块    | GET /tokens/alpha     | 各用各的       |
 * |                                          | GET /tokens/beta      |                |
 * | ② 消费方自有 + import 来的同名           | GET /tokens/own-first | 自有赢         |
 * | ③ 两个 import 模块都导出同名             | GET /tokens/first-export | 名册首个命中 |
 * | ④ 同模块重复注册非 multi（启动期报错）   | — 只在测试里演示      | fail-fast      |
 * | ⑤ multi 与非 multi 混用（启动期报错）    | — 只在测试里演示      | fail-fast      |
 * | 附：multi 聚合（声明序数组）             | GET /tokens/strategies | 全部条目       |
 */
import { Controller, Get, Inject } from "../../libs/nest";

/** 场景①（Alpha 侧）：DEMO_CONFIG 在 Alpha/Beta 各注册一份，互不可见互不干扰 */
@Controller("/tokens")
export class TokenAlphaController {
  constructor(@Inject("DEMO_CONFIG") private readonly config: string) {}

  @Get("/alpha")
  alpha() {
    return { scenario: "①同名 token 互不可见", config: this.config };
  }
}

/** 场景①（Beta 侧）：同上——同一个字符串 token，注入的却是另一家的值 */
@Controller("/tokens")
export class TokenBetaController {
  constructor(@Inject("DEMO_CONFIG") private readonly config: string) {}

  @Get("/beta")
  beta() {
    return { scenario: "①同名 token 互不可见", config: this.config };
  }
}

/** 场景②：本模块 providers 里也注册了 SHARED_FLAG，同时 import 了 SharedFlagModule
 *  ——自有 providers 优先于可见性名册（locateDefinition 第 ① 层先于第 ② 层） */
@Controller("/tokens")
export class OwnFirstController {
  constructor(@Inject("SHARED_FLAG") private readonly flag: string) {}

  @Get("/own-first")
  ownFirst() {
    return { scenario: "②自有优先于 import", flag: this.flag };
  }
}

/** 场景③：本模块没有任何 FIRST_EXPORT 注册，可见性名册里 Left/Right 都导出了
 *  同名 token——按名册展开顺序首个命中（imports 声明序 = 图扫描序，确定性） */
@Controller("/tokens")
export class FirstExportController {
  constructor(@Inject("FIRST_EXPORT") private readonly who: string) {}

  @Get("/first-export")
  firstExport() {
    return { scenario: "③名册首个命中", source: this.who };
  }
}

/** 附：multi 聚合——同 token 两条 multi 定义按声明序注入得数组 */
@Controller("/tokens")
export class StrategyController {
  constructor(@Inject("STRATEGIES") private readonly strategies: string[]) {}

  @Get("/strategies")
  list() {
    return { scenario: "multi 聚合", strategies: this.strategies };
  }
}
