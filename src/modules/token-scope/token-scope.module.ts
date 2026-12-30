/**
 * token 解析五场景演示模块：同名依赖注入时「注入的是哪一个」由
 * locateDefinition 的可见性链决定，而非名字全局唯一。
 *
 * 场景①②③在此落地为可请求的端点；④⑤（fail-fast）应用起不来，
 * 只能以测试形式演示——见 tests/token-resolution.test.ts。
 *
 * 核心规则（resolver.locateDefinition 三层查找）：
 *   ① 本模块自有 providers 优先
 *   ② 可见性名册回源（imports 链 exports ∪ @Global），按展开序首个命中
 *   ③ 都没有 → fail-fast（绝不静默猜一个）
 */
import {
  MiniNestModule,
  Module,
  ProviderDefinition,
} from "../../libs/nest";
import {
  FirstExportController,
  OwnFirstController,
  StrategyController,
  TokenAlphaController,
  TokenBetaController,
} from "./token-scope.controllers";

// ── 场景①：同名 token 注册在互不可见的两个模块 ──────────────────────────
// 同名字符串 token 不是全局名字，是「模块作用域内的查找键」——
// Alpha/Beta 各自的 providers 里各有一份 DEMO_CONFIG，彼此不可见，
// 两边的控制器注入到的永远是自家的那一份。

@Module({
  controllers: [TokenAlphaController],
  providers: [{ provide: "DEMO_CONFIG", useValue: "alpha 模块的配置" }],
})
export class AlphaConfigModule {}

@Module({
  controllers: [TokenBetaController],
  providers: [{ provide: "DEMO_CONFIG", useValue: "beta 模块的配置" }],
})
export class BetaConfigModule {}

// ── 场景②：消费方自有 + import 来的同名 → 自有赢 ────────────────────────
// SharedFlagModule 导出 SHARED_FLAG；OwnFirstModule 既 import 了它、
// 自己 providers 里也注册了同名 token——自有优先于名册回源。

@Module({
  providers: [{ provide: "SHARED_FLAG", useValue: "SharedFlagModule 导出的 flag" }],
  exports: ["SHARED_FLAG"],
})
export class SharedFlagModule {}

@Module({
  imports: [SharedFlagModule],
  controllers: [OwnFirstController],
  providers: [
    { provide: "SHARED_FLAG", useValue: "OwnFirstModule 本地的 flag（自有优先命中）" },
  ],
})
export class OwnFirstModule {}

// ── 场景③：两个 import 模块都导出同名 → 名册首个命中 ────────────────────
// FirstExportModule 自身没有 FIRST_EXPORT 注册；Left/Right 都导出同名 token。
// 名册按 imports 声明序展开（图扫描序），.find() 首个命中 = Left 的那一条。
// 冲突不报错但结果确定——与 app.get 的「全图首个命中」同一确定性策略。

@Module({
  providers: [{ provide: "FIRST_EXPORT", useValue: "来自 LeftModule（名册首个命中）" }],
  exports: ["FIRST_EXPORT"],
})
export class LeftExportModule {}

@Module({
  providers: [{ provide: "FIRST_EXPORT", useValue: "来自 RightModule（声明序靠后，永远轮不到）" }],
  exports: ["FIRST_EXPORT"],
})
export class RightExportModule {}

@Module({
  imports: [LeftExportModule, RightExportModule], // 声明序决定谁先入名册
  controllers: [FirstExportController],
})
export class FirstExportModule {}

// ── 附：multi 聚合（声明序数组注入）────────────────────────────────────
// 同 token 两条 multi 定义按声明序物化成数组；同模块内 multi 与非 multi
// 混用会在启动期 fail-fast（场景⑤）。

@Module({
  controllers: [StrategyController],
  providers: [
    { provide: "STRATEGIES", useValue: "value 策略 A（声明序第 1）", multi: true },
    { provide: "STRATEGIES", useValue: "value 策略 B（声明序第 2）", multi: true },
  ] as ProviderDefinition[],
})
export class StrategyModule {}

// ── 聚合根：AppModule 只需要 import 这一个 ──────────────────────────────
@Module({
  imports: [
    AlphaConfigModule,
    BetaConfigModule,
    OwnFirstModule,
    FirstExportModule,
    StrategyModule,
  ],
})
export class TokenScopeModule implements MiniNestModule {}
