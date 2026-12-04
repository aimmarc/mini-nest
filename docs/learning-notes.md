# 学习笔记

> 记录学习装饰器过程中的结论与踩坑。按日期倒序追加。

## 2026-12-04 初始化

- 项目创建，六个示例就绪（类/方法/属性/参数装饰器、元数据、迷你 DI）。
- 关键坑：`emitDecoratorMetadata` 只有 `tsc` 支持，esbuild/tsx 不支持——所以本项目不用 tsx。
- 关键坑 2：`design:paramtypes` 只对**带装饰器的成员**生成。方法上没有装饰器时 `Reflect.getMetadata('design:paramtypes', target, method)` 返回 undefined（示例 05 验证）。
- 关键坑 3：类装饰器若 `return` 一个新值，TS 会严格校验返回类型与类签名兼容，返回宽泛的 `Function` 会报 TS1270；注册类装饰器直接返回 `void` 即可（示例 06）。
