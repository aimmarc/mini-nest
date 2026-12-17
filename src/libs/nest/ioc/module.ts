import { METADATA_KEYS, ModuleMetadataType } from "../types";

/**
 * @Module 模块装饰器：把元数据（controllers / providers 等）登记到模块类上，
 * 供 Nest.execute 在启动期读取 —— 它是 IoC 容器的登记边界。
 */
export const Module = (metadata: ModuleMetadataType = {}): ClassDecorator => {
  return (target) => {
    // 模块标记无条件打：空模块（如纯转发聚合）也是合法的 imports 成员，
    // 若放在有值字段的条件里，@Module({}) 会丢失身份被启动校验误杀
    Reflect.defineMetadata(METADATA_KEYS.module, true, target);
    for (const property of Object.keys(metadata) as Array<
      keyof ModuleMetadataType
    >) {
      const value = metadata[property];
      if (value) {
        Reflect.defineMetadata(property, value, target);
      }
    }
  };
};

/**
 * 全局模块：标记后其 exports 对全图所有模块可见（豁免消费方的 imports 声明），
 * 但模块本身仍须挂在 imports 图上（否则启动扫描发现不了它，标记不生效）。
 */
export const Global = (): ClassDecorator => {
  return (target) => {
    Reflect.defineMetadata(METADATA_KEYS.global, true, target);
  };
};
