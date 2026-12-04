/**
 * 06 — 综合实战：30 行迷你依赖注入（DI）容器
 *
 * 原理（NestJS/Angular DI 的核心机制）：
 *   1. @Injectable() 标记类「可被注入」并注册到容器（类装饰器）
 *   2. emitDecoratorMetadata 自动把构造器参数的类型写入 design:paramtypes
 *   3. 实例化时容器读取该元数据，递归 new 出所有依赖（参数装饰器/元数据消费）
 *
 * 运行后可以对比：UserService 完全没写 new Db()/new Logger()，依赖却自动到位。
 */

import 'reflect-metadata'; // 单独运行本文件也需要元数据补丁

// ── 容器：注册 + 解析 ──────────────────────────────────────

const registry = new Map<Function, Function>();

function Injectable(constructor: Function): void {
  registry.set(constructor, constructor); // 类定义时自动注册
  // 注意：不 return 任何值（返回 void），这样 TS 不会检查返回类型与类签名的兼容性
}

function resolve<T>(ctor: new (...args: any[]) => T): T {
  // 读取构造器参数类型（design:paramtypes 由 tsc 在编译期自动生成）
  const paramTypes: any[] = Reflect.getMetadata('design:paramtypes', ctor) ?? [];
  const params = paramTypes.map((p) => resolve(p)); // 递归解析依赖
  return new ctor(...params);
}

// ── 依赖们 ─────────────────────────────────────────────────

@Injectable
class Logger {
  log(msg: string) {
    console.log(`[06][log] ${msg}`);
  }
}

@Injectable
class Db {
  constructor(private logger: Logger) {}
  query(sql: string) {
    this.logger.log(`执行 ${sql}`);
    return ['row1', 'row2'];
  }
}

@Injectable
class UserService {
  constructor(private db: Db, private logger: Logger) {}
  listUsers() {
    return this.db.query('SELECT * FROM users');
  }
}

// ── 使用：只找容器要根对象，整条依赖链自动装配 ─────────────

const userService = resolve(UserService);
console.log('[06] 自动注入结果 ->', JSON.stringify(userService.listUsers()));
export {};
