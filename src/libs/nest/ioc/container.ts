import { Constructor } from "../types";

/**
 * 控制器登记表：类 → 类（WeakMap 让模块卸载时实例可被回收）。
 * 由 @Controller 写入，目前仅作登记，暂无消费方。
 */
export const ControllerContainer = new WeakMap<Function, Function>();

/**
 * IoC 容器：提供者实例缓存（单例登记表）。
 *
 * key 是类（构造函数），value 是该类的唯一实例 ——
 * resolveDependencies 先查这里再实例化，保证同一类全应用只 new 一次。
 */
export class Container {
  /** key 为类，value 为已实例化的单例 */
  private providers = new Map<Constructor<any>, any>();

  /** 登记一个提供者实例（仅在首次实例化后调用） */
  append(key: Constructor<any>, instance: any) {
    this.providers.set(key, instance);
  }

  /** 按类查询已缓存的实例，未登记返回 undefined */
  get(key: Constructor<any>): any {
    return this.providers.get(key);
  }
}

export class ModuleContainer {
  private providers = new Map<Constructor<any>, any>();

  /** 登记一个提供者实例（仅在首次实例化后调用） */
  append(key: Constructor<any>, instance: any) {
    this.providers.set(key, instance);
  }

  /** 按类查询已缓存的实例，未登记返回 undefined */
  get(key: Constructor<any>): any {
    return this.providers.get(key);
  }
}
