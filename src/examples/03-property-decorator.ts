/**
 * 03 — 属性装饰器（Property Decorator）
 *
 * 签名：
 * type PropertyDecorator = (
 *   target: Object,               // 实例属性时是原型（不是实例！）
 *   propertyKey: string | symbol
 * ) => void
 *
 * 限制：拿不到属性描述符（undefined），所以**不能**在属性装饰器里直接改写属性。
 * 想改 getter/setter 行为，要在【访问器装饰器】或类装饰器里做。
 * 属性装饰器的典型用途：打标记、记元数据（配合 reflect-metadata）。
 */

function defaultValue(value: any) {
  // 记下「哪个属性该用什么默认值」，真正的赋值留给类装饰器做
  return function (target: Object, key: string) {
    (target as any).__defaults = { ...(target as any).__defaults, [key]: value };
  };
}

function applyDefaults(constructor: Function) {
  // 类装饰器在原型上放一个 getter 之外的初始化逻辑太绕，
  // 学习场景直接改写 constructor：实例化后补默认值
  const Original = constructor as any;
  return class extends Original {
    constructor(...args: any[]) {
      super(...args);
      const defaults = Original.prototype.__defaults ?? {};
      for (const [key, value] of Object.entries(defaults)) {
        if ((this as any)[key] === undefined) {
          (this as any)[key] = value;
        }
      }
    }
  };
}

@applyDefaults
class Config {
  @defaultValue('http://localhost:3000')
  apiUrl?: string;

  @defaultValue(false)
  debug?: boolean;
}

console.log('[03] 默认值生效：', JSON.stringify(new Config()));
console.log('[03] 传值时覆盖默认值：', JSON.stringify(Object.assign(new Config(), { debug: true })));
export {};
