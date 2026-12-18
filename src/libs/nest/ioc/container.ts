import { Constructor, Token } from "../types";

/**
 * 模块级 IoC 容器：单例登记表。
 *
 * 两类 key 共存：
 * - 类（Constructor）：resolveDependencies 先查这里再实例化，保证同一类全应用只 new 一次
 * - token（string / symbol）：启动期 prepareFactories 预解析的 useFactory 结果
 *   （消费期只查不算，构造器拿到的永远是解析完的值）
 */
export class ModuleContainer {
  private providers = new Map<Constructor<any> | Token, any>();

  /** 登记一个提供者实例 / token 解析结果（仅启动期或首次实例化后调用） */
  append(key: Constructor<any> | Token, value: any) {
    this.providers.set(key, value);
  }

  /** 按类或 token 查询已缓存的值，未登记返回 undefined */
  get(key: Constructor<any> | Token): any {
    return this.providers.get(key);
  }

  /** 是否已登记（区分「尚未物化」与「物化值恰好为 undefined」） */
  has(key: Constructor<any> | Token): boolean {
    return this.providers.has(key);
  }
}
