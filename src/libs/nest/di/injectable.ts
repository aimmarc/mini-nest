import {
  InjectableOptions,
  InjectMeta,
  METADATA_KEYS,
  Scope,
  Token,
} from "../types";

/**
 * 标记一个类可被注入（当前仅打标记，收集逻辑由 Nest.resolveDependencies
 * 通过 design:paramtypes 反射完成）
 */
export function Injectable(options?: InjectableOptions): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.injectable, true, target);
    Reflect.defineMetadata(
      METADATA_KEYS.injectableScope,
      options?.scope || Scope.DEFAULT,
      target,
    );
  };
}

/**
 * 显式指定注入 token，绕过 design:paramtypes 反射 ——
 * 用于注入非类依赖（useValue 常量 / 第三方实例），类型标注编译后丢失时也靠它。
 * 元数据以数组追加登记（同构造器多个 @Inject 互不覆盖），
 * 消费在 resolveDependencies 里按 index 对号入座。
 */
export function Inject(token: Token): ParameterDecorator {
  return (target, _propertyKey, index) => {
    const existing =
      (Reflect.getMetadata(METADATA_KEYS.inject, target) as
        | InjectMeta[]
        | undefined) ?? [];
    existing.push({ token, index });
    Reflect.defineMetadata(METADATA_KEYS.inject, existing, target);
  };
}
