/**
 * 02 — 方法装饰器（Method Decorator）
 *
 * 签名：
 * type MethodDecorator = (
 *   target: Object,                 // 静态方法时是构造函数，实例方法时是原型
 *   propertyKey: string | symbol,
 *   descriptor: PropertyDescriptor  // 属性描述符，可改写 value 实现 AOP
 * ) => PropertyDescriptor | void
 *
 * 这是装饰器最常用的场景：日志、耗时统计、重试、缓存、错误兜底……
 */

// ── @log：包装原方法，记录耗时与入参出参 ──────────────────

function log(target: Object, key: string, descriptor: PropertyDescriptor) {
  const original = descriptor.value;

  // 关键技巧：descriptor.value 换成自己的函数，内部调用原方法
  descriptor.value = function (...args: any[]) {
    const start = Date.now();
    const result = original.apply(this, args); // 注意用 apply(this) 保留调用方
    console.log(`[02] ${target.constructor.name}.${key}(${JSON.stringify(args)}) -> ${JSON.stringify(result)}，耗时 ${Date.now() - start}ms`);
    return result;
  };

  // 也可以直接 return 新的 descriptor，效果相同
}

// ── @catch：错误兜底，不让异常冒泡 ────────────────────────

function catchError(fallback: any) {
  return function (target: Object, key: string, descriptor: PropertyDescriptor) {
    const original = descriptor.value;
    descriptor.value = function (...args: any[]) {
      try {
        return original.apply(this, args);
      } catch (e) {
        console.warn(`[02] ${(e as Error).message}，已兜底`);
        return fallback;
      }
    };
  };
}

class Calculator {
  @log
  add(a: number, b: number) {
    return a + b;
  }

  @log
  @catchError(NaN)
  divide(a: number, b: number) {
    return a / b;
  }

  @catchError(0)
  crash() {
    throw new Error('故意抛错');
  }
}

const calc = new Calculator();
calc.add(1, 2);
calc.divide(10, 0); // 注意 JS 里 1/0 = Infinity 不抛错，这里演示正常路径
calc.crash();       // @catchError 兜住，返回 0
export {};
