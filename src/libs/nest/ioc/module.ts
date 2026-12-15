import { METADATA_KEYS, ModuleMetadataType } from "../types";

/**
 * @Module 模块装饰器：把元数据（controllers / providers 等）登记到模块类上，
 * 供 Nest.execute 在启动期读取 —— 它是 IoC 容器的登记边界。
 */
export const Module = (metadata: ModuleMetadataType = {}): ClassDecorator => {
  return (target) => {
    for (const property of Object.keys(metadata) as Array<
      keyof ModuleMetadataType
    >) {
      const value = metadata[property];
      if (value) {
        // repositories 视作 controllers 的别名，统一登记
        const key = property === "repositories" ? "controllers" : property;
        Reflect.defineMetadata(key, value, target);
        Reflect.defineMetadata(METADATA_KEYS.module, true, target);
      }
    }
  };
};

/**
 * 全局模块
 * @returns
 */
export const Global = (): ClassDecorator => {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.global, true, target);
  };
};
