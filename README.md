# ts-decorator-lab

TypeScript 装饰器学习实验室。目标：通过可运行的示例熟悉装饰器开发，覆盖五类装饰器、装饰器工厂和 `reflect-metadata` 元编程。

## 快速开始

```bash
npm install
npm start          # 编译并运行全部示例（src/index.ts 逐个执行）
node dist/examples/04-parameter-decorator.js   # 单独跑某个示例
```

> 注意：`emitDecoratorMetadata`（运行时类型元数据，`reflect-metadata` 的核心依赖）只有 `tsc` 支持，esbuild/tsx 不支持，所以本项目用 `tsc` 编译后运行。

## 学习路径（按顺序读 src/examples/）

| 文件 | 内容 |
|------|------|
| `01-class-decorator.ts` | 类装饰器：`@sealed` 与带参工厂 `@component()` |
| `02-method-decorator.ts` | 方法装饰器：`@log`（耗时/入参/出参）、`@catch` 错误兜底 |
| `03-property-decorator.ts` | 属性装饰器：默认值注入 |
| `04-parameter-decorator.ts` | 参数装饰器：`@required` + 方法装饰器联动校验 |
| `05-metadata.ts` | `reflect-metadata` 基础：自定义元数据 `Reflect.defineMetadata` 与 `design:type` |
| `06-simple-di.ts` | 综合实战：30 行迷你依赖注入容器（`design:paramtypes` 自动注入） |
| `07-native-router.ts` | **原生路由基线**：Router + get/post/put/delete/patch 手动注册 + `:param` 匹配；装饰器版留作练习（提示在文件末尾） |

## 核心知识点

- 装饰器本质是**一个接收目标并（可能）返回新目标的函数**，执行时机在类定义时。
- 带参装饰器 = **装饰器工厂**（返回装饰器的函数）。
- 方法装饰器第三个参数 `descriptor` 是 `Object.defineProperty` 的描述符，可改写 `value` 实现 AOP。
- `experimentalDecorators: true` + `emitDecoratorMetadata: true`（tsconfig）是传统装饰器 + 元数据的组合。
- `reflect-metadata` 在 `import` 时会打补丁扩展 `Reflect`，必须在**入口最顶部**导入。

## 约定

- 每个示例自包含、可单独运行，输出用 `console.log` 说明运行到了哪一步。
- 代码注释用中文解释「为什么」而不只是「是什么」。
- 学到新结论记入 `docs/learning-notes.md`。
