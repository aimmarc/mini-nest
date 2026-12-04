/**
 * 05 — reflect-metadata 元数据基础
 *
 * reflect-metadata 扩展了全局 Reflect 对象，提供三组能力：
 *   1. 自定义元数据：Reflect.defineMetadata / getMetadata / hasMetadata
 *   2. tsc 自动生成的「设计时类型」元数据（需要 emitDecoratorMetadata）：
 *      design:type      属性/方法的类型
 *      design:paramtypes 方法参数类型数组（构造器参数也一样）
 *      design:returntype 方法返回类型
 *   3. 元数据读取有「找自己 → 顺原型链向上找」的层级规则
 */

import 'reflect-metadata';

class Order {
  // reflect-metadata 的 Reflect.metadata 是元数据装饰器工厂的语法糖
  @Reflect.metadata('role', 'primary')
  id!: number;

  @Reflect.metadata('role', 'secondary')
  remark?: string;

  // ⚠️ 重要坑点：design:paramtypes 只对「带装饰器的成员」生成。
  // 如果 pay 上没有任何装饰器，下面的 getMetadata 会返回 undefined。
  // 所以这里故意挂一个装饰器来触发元数据生成。
  @Reflect.metadata('decorated', true)
  pay(amount: number) {}
}

console.log('[05] id 的 role 元数据 =', Reflect.getMetadata('role', new Order(), 'id'));
console.log('[05] remark 的 role 元数据 =', Reflect.getMetadata('role', new Order(), 'remark'));
console.log('[05] 不存在的元数据 =', Reflect.getMetadata('role', new Order(), 'nope'));

// ── design:type：tsc 编译时自动写入的属性类型 ──────────────

console.log('[05] id 的 design:type =', Reflect.getMetadata('design:type', new Order(), 'id')?.name);

// ── design:paramtypes：自动收集方法参数类型（DI 的基石） ────

console.log('[05] pay 的参数类型 =', Reflect.getMetadata('design:paramtypes', new Order(), 'pay')?.map((t: Function) => t.name));

// ── defineMetadata：自定义任意元数据 ───────────────────────

Reflect.defineMetadata('api', 'GET /orders', Order, 'pay'); // 挂在类的 pay 方法上
console.log('[05] 自定义元数据 =', Reflect.getMetadata('api', Order, 'pay'));
export {};
