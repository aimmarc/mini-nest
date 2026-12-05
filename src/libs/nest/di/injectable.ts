import { METADATA_KEYS } from "../types";

/**
 * 标记一个类可被注入（当前仅打标记，收集逻辑由 Nest.resolveDependencies
 * 通过 design:paramtypes 反射完成）
 */
export function Injectable(): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.injectable, true, target);
  };
}

export function Global(): ClassDecorator {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.global, true, target);
  };
}
