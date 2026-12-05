# AGENTS.md — mini-nest 项目规则

个人学习项目：手写迷你 NestJS（装饰器 + reflect-metadata + Koa），附装饰器学习示例。

## 技术栈

- Node.js 22+ / TypeScript 5.x（CommonJS）
- 依赖：`reflect-metadata`、`koa`、`koa-bodyparser`；devDeps：`typescript`、`@types/*`
- 无打包器：`tsc` 编译 → `node dist` 运行（emitDecoratorMetadata 仅 tsc 支持）

## 约定

1. **必须保留** tsconfig 中 `experimentalDecorators: true` 与 `emitDecoratorMetadata: true`，这是本项目的核心配置。
2. `import "reflect-metadata"` 只出现在 `src/index.ts` 最顶部（打补丁一次即可），需要元数据的示例/模块文件内自行导入。
3. 框架源码在 `src/libs/nest/`，按 ioc / di / http / core 分层；类型统一放 `types.ts`，元数据 key 用 `METADATA_KEYS`。
4. 装饰器遵循「标记 + 消费」两阶段模式：装饰器只登记元数据，逻辑在消费端（executor / route 包装层）。
5. DI 解析失败必须 fail-fast（Object / undefined 槽位抛错），禁止静默放行。
6. 新增示例 → `src/examples/NN-主题.ts` 并登记进 README 学习路径表；学习结论/踩坑写入 `docs/learning-notes.md`。
7. 提交信息用 Conventional Commits（feat/docs/fix/chore）。
