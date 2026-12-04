/**
 * 01 — 类装饰器（Class Decorator）
 *
 * 签名：type ClassDecorator = (target: Function) => Function | void
 * 执行时机：类定义时（不是实例化时）。
 * 用途：修改类本身（加静态成员、冻结、注册到某处）。
 */

// ── 形式一：直接使用的类装饰器 ──────────────────────────────

// Object.seal：阻止新增/删除属性，但已有属性仍可修改（比 freeze 宽松）
function sealed(constructor: Function) {
  Object.seal(constructor);
  Object.seal(constructor.prototype);
}

@sealed
class Report {
  title = '月度报告';
}

// Report 上不能再加新的静态成员了；演示验证：
try {
  (Report as any).extra = 1;
} catch (e) {
  console.log('[01] seal 生效：无法新增静态成员 ->', (e as Error).message);
}

// ── 形式二：装饰器工厂（带参数的装饰器） ──────────────────
// 带参 = 一个「返回装饰器的函数」

function component(tag: string, log: boolean = false) {
  // 这才是真正的类装饰器
  return function (constructor: Function) {
    (constructor as any).tag = tag; // 挂静态元信息
    if (log) {
      console.log(`[01] @component("${tag}") 拦截到类定义：${constructor.name}`);
    }
  };
}

@component('user-card', true)
class UserCard {
  render() {
    return '<user-card/>';
  }
}

console.log('[01] UserCard.tag =', (UserCard as any).tag);
export {};
