/**
 * 04 — 参数装饰器（Parameter Decorator）+ 与方法装饰器联动
 *
 * 签名：
 * type ParameterDecorator = (
 *   target: Object,
 *   propertyKey: string | symbol | undefined,  // 构造函数参数时为 undefined
 *   parameterIndex: number
 * ) => void
 *
 * 参数装饰器只能「观察」，不能直接改行为——真正的校验要靠方法装饰器接力。
 * 这是经典的「标记 + 消费」组合模式，也是 NestJS 参数装饰器的原理。
 */

import 'reflect-metadata'; // 需要读取 design:type（本文件在 index.ts 串联运行，补丁已生效）

// ── 第一步：@required 只是「在元数据里做标记」 ─────────────

const REQUIRED_KEYS = '__required_params__';

function required(target: Object, key: string | undefined, index: number) {
  const map: Record<string, number[]> = (target as any)[REQUIRED_KEYS] ?? {};
  const list = map[key ?? 'constructor'] ?? [];
  list.push(index);
  map[key ?? 'constructor'] = list;
  (target as any)[REQUIRED_KEYS] = map;
}

// ── 第二步：方法装饰器「消费」标记，包装出校验逻辑 ────────

function validate(target: Object, key: string, descriptor: PropertyDescriptor) {
  const original = descriptor.value;
  const requiredIdx: number[] = ((target as any)[REQUIRED_KEYS] ?? {})[key] ?? [];

  descriptor.value = function (...args: any[]) {
    for (const idx of requiredIdx) {
      if (args[idx] === undefined || args[idx] === null) {
        throw new Error(`[04] 第 ${idx} 个参数是 @required，不能为空`);
      }
    }
    return original.apply(this, args);
  };
}

class UserService {
  @validate
  createUser(
    @required name: string,   // 第 0 个参数标记必填
    @required email: string,  // 第 1 个参数标记必填
    age?: number,             // 可选
  ) {
    return { name, email, age };
  }
}

const svc = new UserService();
console.log('[04] 合法调用 ->', JSON.stringify(svc.createUser('小明', 'ming@x.com')));
try {
  svc.createUser(undefined as any, 'ming@x.com');
} catch (e) {
  console.log((e as Error).message);
}
export {};
