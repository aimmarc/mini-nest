# mini-nest

从零手写的迷你 NestJS：**装饰器 + `reflect-metadata` + Koa**，不依赖任何框架代码，用约 500 行源码复刻 Nest 的核心机制——IoC 容器、依赖注入、路由装饰器、循环依赖检测。

> 本项目前身是 `ts-decorator-lab`（装饰器学习实验室），`src/examples/` 的七个示例完整保留了 decorator 学习路径；框架本体在 `src/libs/nest/`，是对 NestJS 实现原理的反向推导与验证。

## 快速开始

```bash
npm install

npm run serve      # 启动 Koa 服务（默认 3000，PORT=3001 可换端口）
npm start          # 编译并运行全部装饰器示例（跑完即退出）
node dist/examples/06-simple-di.js   # 单独运行某个示例
```

启动后验证：

```bash
curl http://localhost:3000/health
curl "http://localhost:3000/app/test/张三?id=42"      # @Param + @Query
curl -X POST http://localhost:3000/app/postTest \
     -H "content-type: application/json" -d '{"id":"77"}'   # @Body
```

> ⚠️ `emitDecoratorMetadata` 只有 `tsc` 支持（esbuild / tsx 均不支持），所以本项目用 `tsc` 编译后运行，不要换打包器。

## 框架能力

| 装饰器 | 类型 | 作用 |
|--------|------|------|
| `@Controller` / `@Controller('/users')` | 类 | 双形态：直接用或工厂用均可 |
| `@Get/@Post/@Put/@Delete/@Patch` | 方法 | 登记路由（数组追加，多方法互不覆盖），并包装方法以解析参数 |
| `@Param/@Query/@Body/@Headers` | 参数 | 声明式取值：从 `ctx.params / query / request.body / headers` 按参数位置注入 |
| `@Injectable()` | 类 | 标记可注入（收集由 `design:paramtypes` 反射完成） |
| `@Module({...})` | 类 | IoC 登记边界：controllers + providers |

运行时能力：

- **单例 DI 容器**：以类为 key 缓存实例，先查缓存再构造，嵌套依赖递归解析
- **循环依赖检测**：`chain` 集合贯穿递归，报错带完整链条（`A → B → A`）
- **健壮的失败诊断**：
  - 参数类型是 `Object`（interface / any / 联合类型编译产物）→ 明确报错
  - 参数类型是 `undefined`（模块循环 import 写坏元数据）→ 报错并给出修复建议

## 目录结构

```
src/
├── libs/nest/               # 框架本体
│   ├── core/executor.ts     #   Nest 类：读模块 → 实例化控制器 → 依赖注入 → 挂载 Koa
│   ├── ioc/                 #   container.ts（IoC 容器）、module.ts（登记边界）
│   ├── di/injectable.ts     #   @Injectable 注入标记
│   ├── http/                #   controller.ts、route.ts、param.ts（Web 层装饰器）
│   ├── types.ts             #   公共类型 + 元数据 key（METADATA_KEYS）
│   └── index.ts             #   barrel 出口
├── app.controller.ts        # 演示控制器（health / Param+Query / Body）
├── app.module.ts            # 根模块
├── app.service.ts 等        # 演示服务（含循环依赖实验样本）
└── examples/                # 装饰器学习路径（01 → 07）
```

## 核心机制：两阶段模式

框架里所有装饰器共享同一个设计——**标记（记账）+ 消费（干活）**：

```
声明阶段（类定义时）                消费阶段（启动 / 请求时）
────────────────────              ────────────────────────
@Controller      写路径前缀        executor 读模块元数据 → 实例化控制器
@Get('/health')  路由追加进数组    mountRoutes 按 method + path 匹配分发
@Param('id')     参数登记进数组    包装方法按 index 对号入座拼实参
@Module          登记成员清单      resolveDependencies 沿 paramtypes 递归注入
```

装饰器只声明、不执行；真正的逻辑全部在 `executor.ts` 的消费端——这正是 Nest「装饰器声明、框架组装」的原理。

## 与 NestJS 的差距（迭代路线）

当前是「原理层」实现，与生产级框架的差距按优先级：

- [ ] **v2 token 解析**：`@Inject('TOKEN')` + `useValue` / `useFactory`（解锁接口抽象）
- [ ] **v3 循环依赖解析**：`forwardRef` 占位实例 + 延迟解引用（当前只做检测）
- [ ] **v4 作用域**：请求级实例、`@Optional()` 显式可选依赖
- [ ] **v5 模块图**：imports / exports 封装边界（当前所有模块拍平）
- [ ] 生命周期钩子、guards / interceptors 管道

## License

[MIT](LICENSE)
