/**
 * 策略注册表：对标 passport 的全局注册模式（passport.use(strategy)）。
 *
 * AuthGuard(name) 是"按名取策略"的工厂——守卫类是动态生成的，
 * 无法表达构造器依赖（design:paramtypes 只为静态类 emit），所以策略
 * 走注册表而非 DI。这与真 @nestjs/passport 的结构一致：passport 本身
 * 就是全局注册表，@nestjs/passport 只是把 passport 的注册语法包装成
 * Nest 的 Provider 形态。
 */
import { ExecutionContext } from "../../libs/nest";

/** 策略契约：authenticate 完成认证，成功返回"用户"（进 ctx.state.user） */
export interface AuthStrategy {
  readonly name: string;
  authenticate(ec: ExecutionContext): unknown;
}

const registry = new Map<string, AuthStrategy>();

export function registerStrategy(strategy: AuthStrategy) {
  registry.set(strategy.name, strategy);
}

/** 按名取策略；未注册 fail-fast（守卫启动期就能暴露拼错名字的问题） */
export function getStrategy(name: string): AuthStrategy {
  const strategy = registry.get(name);
  if (!strategy) {
    throw new Error(
      `[auth] 策略 "${name}" 未注册：请先 registerStrategy(new XxxStrategy())`,
    );
  }
  return strategy;
}
