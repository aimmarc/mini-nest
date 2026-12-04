# AGENTS.md — ts-decorator-lab 项目规则

个人学习项目：TypeScript 装饰器 + reflect-metadata。

## 技术栈

- Node.js 22+ / TypeScript 5.x（CommonJS）
- 依赖：`reflect-metadata`；devDeps：`typescript`、`@types/node`
- 无框架、无打包器：`tsc` 编译 → `node dist` 运行

## 约定

1. **必须保留** tsconfig 中 `experimentalDecorators: true` 与 `emitDecoratorMetadata: true`，这是本项目的核心配置。
2. `import "reflect-metadata"` 只出现在 `src/index.ts` 最顶部（打补丁一次即可），示例文件不要重复导入。
3. 每个示例一个文件，自包含、可单独运行；修改示例时保持输出中有中文步骤说明。
4. 新增知识点 → 新建 `src/examples/NN-主题.ts` 并登记进 README 学习路径表。
5. 学习结论/踩坑写入 `docs/learning-notes.md`。
6. 提交信息用 Conventional Commits（feat/docs/fix/chore）。
