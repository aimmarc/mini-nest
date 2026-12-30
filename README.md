# mini-nest

从零手写的迷你 NestJS：**装饰器 + `reflect-metadata` + Koa**，不依赖任何框架代码，用千余行源码复刻 Nest 的核心机制——IoC 容器、依赖注入（含 multi providers）、模块隔离、动态模块、配置体系、路由装饰器、守卫（局部 + 全局）与参数管道、类中间件、拦截器、异常过滤器、生命周期钩子、注入作用域、循环依赖检测、统一日志体系（traceId 链路）、认证与 RBAC（JWT / session 双方案）、视图层（模板引擎 + 静态托管门面），外加生态能力包：Redis 声明式缓存。

## 快速开始

```bash
npm install

npm run serve      # 编译 + 以 serve 模式启动（Nest.create 形态，默认 3000，PORT=3001 可换端口）
npm test           # 编译并运行全部测试（node:test）
node dist/examples/06-simple-di.js   # 单独运行某个示例
```

启动后验证：

```bash
curl http://localhost:3000/health
curl "http://localhost:3000/app/test/张三?id=42"      # @Param + @Query
curl -X POST http://localhost:3000/app/postTest \
     -H "content-type: application/json" -d '{"id":"77"}'   # @Body

# CORS：预检请求由中间件就地 204 应答
curl -X OPTIONS http://localhost:3000/app/postTest \
     -H "Origin: http://localhost:5173" \
     -H "Access-Control-Request-Method: POST" -i

# 注入作用域：REQUEST 每请求重建 + 请求内同一（count 与 viaService 恒相等）
curl -H "x-trace-id: abc-123" http://localhost:3000/request/trace
curl http://localhost:3000/request/count   # 连续请求 count 恒为 1

# TRANSIENT：每个注入点新实例（direct 与 viaService 互不可见）
curl -X POST http://localhost:3000/transient/rows \
     -H "content-type: application/json" -d '{"row":"商品A"}'
curl http://localhost:3000/transient/ids   # same 恒为 false

# 声明式缓存：MISS → HIT（HIT 时 now 与上次相同，证明 handler 没执行）
curl -i http://localhost:3000/cache/time   # x-cache: MISS，记下 now
curl -i http://localhost:3000/cache/time   # x-cache: HIT，now 不变（10s TTL）
curl http://localhost:3000/cache/raw       # 对照组：无标记每次执行（其实有 key，走默认 60s）
curl -X POST http://localhost:3000/cache/evict && curl -i http://localhost:3000/cache/time   # 手动失效回到 MISS

# 统一日志 + JWT 认证：登录签发 token（payload 含 role）→ 访问受保护端点
curl -X POST http://localhost:3000/auth/login \
     -H "content-type: application/json" -d '{"username":"aimmarc","password":"123456"}'
TOKEN=<上一步返回的 token>
curl http://localhost:3000/auth/me -H "Authorization: Bearer $TOKEN"            # 认证通过，ALS 里取 user
curl http://localhost:3000/auth/admin/stats -H "Authorization: Bearer $TOKEN"   # RBAC：admin 角色 → 200

# session 双方案：登录写 session → 同构守卫受保护端点（AuthGuard("session") 按名切换）
curl -X POST http://localhost:3000/session/login -c cookies.txt
curl http://localhost:3000/session/me -b cookies.txt

# 视图层：@Render 服务端渲染（session 登录态联动导航栏）+ 声明式静态托管
curl -i http://localhost:3000/pages/users
curl -i http://localhost:3000/assets/style.css

# token 解析五场景：同名 token 互不可见 / 自有优先 / 名册首个命中 / multi 聚合
curl http://localhost:3000/tokens/alpha && curl http://localhost:3000/tokens/own-first
curl http://localhost:3000/tokens/first-export && curl http://localhost:3000/tokens/strategies
```

> ⚠️ `emitDecoratorMetadata` 只有 `tsc` 支持（esbuild / tsx 均不支持），所以本项目用 `tsc` 编译后运行，不要换打包器。

## 框架能力

| 装饰器 | 类型 | 作用 |
|--------|------|------|
| `@Controller` / `@Controller('/users')` | 类 | 双形态：直接用或工厂用均可 |
| `@Get/@Post/@Put/@Delete/@Patch` | 方法 | 登记路由（数组追加，多方法互不覆盖），并包装方法以解析参数 |
| `@Param/@Query/@Body/@Headers` | 参数 | 声明式取值：从 `ctx.params / query / request.body / headers` 按参数位置注入；支持无 key 整体取值与第二参数挂管道 |
| `@Injectable()` | 类 | 标记可注入（收集由 `design:paramtypes` 反射完成）；选项对象 `{ scope: Scope.REQUEST / TRANSIENT }` 声明注入作用域（缺省 DEFAULT 单例） |
| `@Inject('TOKEN')` | 参数 | 按自定义 token 注入（string / symbol / class），优先于构造器类型反射；`@Inject(REQUEST)` 为框架保留 token——请求期由框架注入当前 Koa ctx |
| `@Module({...})` | 类 | IoC 登记边界：controllers + providers + imports + exports |
| `@Global()` | 类 | 全局模块：豁免消费方 imports，向所有模块开放 exports |
| `@UseGuards(...)` | 类/方法 | 准入守卫：类引用（走 DI 实例化）或实例双形态，顺序执行 + 短路拒绝 |
| `@UseInterceptors(...)` | 类/方法 | 环绕拦截器：`intercept(ctx, next)` 两段式——`await next()` 前拿请求、后拿响应，可改写返回值（RxJS 语义的函数式对应物） |
| `@Catch(...types)` / `@UseFilters(...)` | 类/方法 | 异常过滤器：`@Catch` 声明接哪些异常类型（空参 = catch-all），`@UseFilters` 类级/方法级挂载，`catch(exception, ctx)` 直写 Koa 响应 |
| `AuthGuard('jwt' / 'session')` | 类/方法 | 认证守卫工厂（对标 `@nestjs/passport`）：按名取策略 authenticate，产物挂 `ctx.state.user` + ALS；`@Public()` 方法/类级豁免；`JwtAuthGuard` / `SessionAuthGuard` 为项目内共享出口 |
| `@Roles('admin')` | 类/方法 | RBAC 授权声明：与 `RolesGuard` 配套，方法级优先类级兜底；未声明放行（授权增量收紧），角色不符 403 |
| `@Ctx()` | 参数 | 注入 Koa 原生 ctx——Koa 生态兼容门户（koa-session 等生态包经此取用） |
| `@Render('view')` | 方法 | 服务端渲染：返回值即模板 locals，底座 koa-views 渲染（引擎经 `setViewEngine` 声明） |
| `@CacheKey / @CacheTTL` | 方法 | 声明式缓存元数据（应用层能力包）：key 支持字符串或 `(ctx) => string` 动态拼装，TTL 按秒（缺省 60s）；与 `@UseInterceptors(CacheInterceptor)` 配套使用 |
| `MiniNestModule.configure` | 模块类方法 | 中间件登记入口：`consumer.apply(...).exclude(...).forRoutes(...)` 链式声明 |
| `app.useLogger(logger)` | 启动期 | 换框架日志槽：接管框架内部日志（DI logger 就绪后调用，装配期由 ConsoleLogger 兜底） |
| `app.setViewEngine('ejs')` | 启动期 | 声明模板引擎：内部收编 koa-views（支持 `{ engine, root, map }`，如 `map: { html: "ejs" }`） |
| `app.useStaticAssets(dir)` / `ServeStaticModule.forRoot(...)` | 启动期/模块 | 静态托管双形态：命令式门面 / 声明式模块（内部收编 koa-static，支持 `serveRoot` 前缀） |
| `app.useGlobalGuards(...)` / `globalGuards` 选项 | 启动期 | 全局守卫：全站生效（执行序 **global → class → method**），声明式/命令式双形态 |
| `app.useGlobalInterceptors(...)` / `globalInterceptors` 选项 | 启动期 | 全局拦截器：洋葱链最外层（流量采集等全站横切），声明式/命令式双形态 |
| `errorHooks: true` | 启动期 | 进程级错误钩子：uncaughtException/unhandledRejection → 结构化 fatal 日志（uncaught 走优雅下线后退出，rejection 记录不退出） |

启动形态：

```ts
// 对齐真 Nest：框架内部建 Koa，用户不碰实例；use = 底座中间件，listen = 装配 + 监听
const app = Nest.create(AppModule, {
  shutdownHooks: true,                   // SIGTERM/SIGINT → 优雅下线（默认关）
  globalFilters: [AllExceptionsFilter],  // 全局 catch-all 殿后兜底
  globalGuards: [JwtAuthGuard],          // 全站默认鉴权 + @Public 豁免（守卫自身语义，框架不特殊化）
});
app.use(async (ctx, next) => { /* Koa 洋葱最外层 */ await next(); });
app.setViewEngine("ejs");                // 模板引擎（koa-views 收编进框架门面）
await app.listen(3000);
app.useLogger(app.get(LoggerService));   // 换日志槽：此后框架日志走统一 LoggerService
await app.close();                       // destroy 逆序 → beforeShutdown → server.close → onApplicationShutdown
```

运行时能力：

- **模块化 IoC 容器**：每个模块独立容器，`imports / exports` 封装边界，跨模块依赖按 `{provider, source}` 名册定位归属方，单例全局唯一
- **单根启动**：`execute(AppModule)` 沿 imports 递归登记整个模块图（防环 + 非法条目 fail-fast）
- **启动两阶段**：先做模块完整性校验（exported ⊆ providers、转发模块 ∈ imports），再预计算各模块依赖名册
- **token 注入**：`useValue` / `useFactory`（async + `inject` 依赖）/ `useClass` / `useExisting` 全形态，token 缺失启动即报错
- **动态模块**：`forRoot` 等静态工厂产出 `DynamicModule` 对象，启动图扫描在边界做结构判别与归一化（providers / imports / exports 追加合并、`global` 动态标记与 `@Global` 同链路），下游名册 / 物化 / 路由管线零感知
- **类中间件**：模块类 `configure(consumer)` 链式登记（`apply / exclude / forRoutes`），作用域跟随登记模块、`@Global` 模块全站生效；类中间件与守卫同一 DI 链路物化（单例 + 可见性校验），请求期顺序：**中间件 → 守卫 → 拦截器 → 管道/DTO → handler**；中间件可终结响应短路（CORS 预检 204 即靠此语义），预检请求借道同路径路由进中间件
- **拦截器**：`@UseInterceptors` 类级/方法级叠加，`intercept(ctx, next)` 环绕式——`next` 是"下游启动器"（闭包直接调 handler，`await next()` 即 handler 结果），`reduceRight` 嵌套成洋葱链，注册顺序 = 外层到内层；`once` 防呆禁重复调用；请求期位于守卫之后管道之前，可做响应格式化 / 缓存 / 日志（样本 `TransformInterceptor` 统一 `{ data }` 包装）
- **异常过滤器**：`@Catch(...types)` 空参 = catch-all、有参 = `instanceof` 分类匹配；`@UseFilters` 方法级/类级挂载（类引用走 DI 物化，构造器注入可用），询问顺序**方法级 → 类级 → 全局殿后**（数组序即询问序，命中即终结），全穿透落内置兜底（`HttpError` → 状态码，其余 500）；`Nest.create` 选项 `globalFilters` 注册全局 filter（类引用也要求登记 providers，可见性 fail-fast）；中间件层抛出的异常只有全局 filter 能接
- **生命周期钩子**：`onModuleInit / onApplicationBootstrap / onModuleDestroy / beforeApplicationShutdown / onApplicationShutdown` 五钩子，约定方法名 + prototype 检测（无装饰器）；启动沿模块图深度序逐个 `await`，关闭逆序；启动期强制实例化所有 providers（孤岛 provider 钩子才能跑，急切模型 fail-fast）；`Nest.create(…, { shutdownHooks: true })` 接管 SIGTERM/SIGINT 优雅下线
- **注入作用域**：`Scope.DEFAULT`（全站单例）/ `Scope.REQUEST`（每请求重建 + 请求内同一）/ `Scope.TRANSIENT`（每个注入点新实例、零共享）。启动期 `effectiveScope` 沿 `design:paramtypes` 元数据递归探测**传染**——子树含非 DEFAULT 的 controller 自动转为 deferred 配方（路由表只存类引用），请求命中时 `resolveForRequest` 带着随行包裹（ctx + per-request cache）现场建树，请求帧结束实例随 GC 消亡；`@Inject(REQUEST)` 在请求期被框架投递当前 ctx，启动期撞上即 fail-fast；**单例依赖请求级/瞬态、AOP 层声明非 DEFAULT、`useClass` 指向非 DEFAULT** 全部启动期报错（比真 Nest 的静默降级更严格）。样本：`modules/request`（REQUEST token + 请求内同一）、`modules/transient`（注入点隔离）
- **Redis 声明式缓存**：路线一「拦截器承载」——`@UseInterceptors(CacheInterceptor)` + `@CacheKey` + `@CacheTTL(秒)`，API 形状严格对齐 `@nestjs/cache-manager`。命中短路返回缓存值、miss 执行 handler 后回写（`SETEX`），响应头 `x-cache: HIT/MISS` 可观测；key 解析对齐 `trackBy` 短路顺序——**声明制压过方法缺省**：声明 `@CacheKey` 的方法不限 HTTP 方法（POST 查询缓存合法，key 须拼入 body），未声明才对 GET 走 URL 缺省 key（含 query）、写路径放行；key 自动加 `mini:cache:` 前缀，TTL 缺省 60s。**关键时序**：拦截器执行在 handler 链之前，"请求期打标"行不通——改为声明期往 prototype 记元数据 + 框架分发期把 `{ controller, handler }` 转投 `ctx.state.route` + 拦截器回查（与 `@Param` 记账机制同构）。Redis 客户端经 `useFactory` async 装配真 `ioredis`，容错门面 `RedisCacheRepo` 支持命令式 `get/setex/del`（写路径主动失效，`@CacheEvict` 的命令式对应物）。三种消费形态：声明式（controller 方法三装饰器）、命令式（注入 repo）、原生 token（注入 `REDIS_CLIENT`）。样本：`modules/cache`（含 POST /cache/search 查询缓存对照实验）+ `modules/user` 的 userinfo 动态 key（按 query 独立缓存）
- **统一日志体系**：`LoggerService` 四级日志 + ALS traceId 链路追踪 + 结构化 JSON + Error 展平；框架日志槽位四层防线——编译期接口契约（`LoggerContract`）→ DI 装配 → 启动 fail-fast → logger 自身永不抛；启动期 `ConsoleLogger` 内置兜底、`app.useLogger()` 换槽（对齐真 Nest 静态槽位模式）；ALS 请求上下文总线（traceId + user）让 Service/Logger 任意层可取
- **认证与 RBAC**：`AuthGuard('jwt')` 工厂守卫 + `@Public()` 豁免 + 策略注册表（passport 同款按名注册，手写 HS256 验签）；`SessionStrategy` 让 session 与 JWT 同构切换（双凭据互不通用）；RBAC——`@Roles` 方法/类双档 + `RolesGuard` 角色比对（未声明放行、无认证 401、角色不符 403）；守卫链执行序 **global → class → method**（`globalGuards` 选项 / `useGlobalGuards` 命令式），401/403 两级语义分层由顺序保证
- **session 会话**：koa-session 挂框架底座（`app.koa` 实例级出口），`RedisSessionStore` 外部 store——`sess:` 键前缀隔离 + TTL 对齐 + 惰性工厂复用连接 + 读取失败 fail-open；登出失效语义依赖外部 store（cookie-embedded 模式做不到）
- **视图层**：`@Render` 方法级装饰器（返回值即模板 locals，对齐真 Nest）+ `app.setViewEngine('ejs')` 门面（koa-views 收编，`map` 支持扩展名映射如 `.html` 模板走 ejs 引擎）+ `ServeStaticModule.forRoot` 声明式静态托管 / `useStaticAssets` 命令式门面（koa-static 收编）；模板根目录 dist 相对不受 cwd 影响
- **multi providers**：同 token 多条 `multi: true` 定义按声明序聚合成数组注入（useValue/useFactory/useClass/useExisting 全形态支持）；聚合是模块局部语义（不跨模块 exports）；混用 multi 与非 multi → 启动 fail-fast；跨遍工作区保证「半成品永不进容器」——容器条目要么不存在要么完整终态
- **token 解析确定性**：同名 token 按可见性链分派——自有 providers 最优先 → imports 名册首个命中（first-wins）→ 全未命中 fail-fast；同模块重复注册非 multi 同 token / 混用歧义 → 启动报错；防环 chain 完成即出链（兄弟模块同名 token 不误报）
- **可观测性（流量 + 错误）**：`globalInterceptors` / `useGlobalInterceptors` 全局拦截器出口 + `MetricsModule` 能力包——`TrafficInterceptor` 全站采集 QPS/耗时直方图/状态码分布（res finish 事件取终态状态码、路由模板做标签防基数爆炸），`MetricsRegistry` 进程内聚合，`/metrics` 端点吐 Prometheus 文本格式；`errorHooks: true` 接管 uncaughtException/unhandledRejection——结构化 fatal 日志（含 traceId 关联），uncaught 走完整优雅下线后 exit(1)、rejection 记录不退出
- **配置模块**：`ConfigModule.forRoot` + `ConfigService`——dotenv 加载 `.env`（先命中先用，环境变量不覆盖已有）、`registerAs` 命名空间折叠、点路径 `get`、进程内缓存；`isGlobal: true` 全局可注入
- **数据库接入（Prisma）**：`DBModule.forRootAsync` 的 useFactory 注入 ConfigService 取值，经 driver adapter（`@prisma/adapter-mariadb`）构造 `PrismaClient` 单例——Prisma 7 无内置引擎，连接参数与池策略全部走 adapter；`$queryRaw` 作复杂 SQL 逃生舱
- **循环依赖检测**：`chain` 集合贯穿递归，报错带完整链条（`A → B → A`）
- **请求生命周期拦截**：守卫链（启动期 DI 解析进路由表，请求期顺序短路）→ 拦截器环绕链（前置 / 后置两切点）→ 参数位流水线（取值 → 管道转换 → DTO 校验，`HttpError` 按状态码响应）→ 异常过滤器链兜底
- 生命周期钩子：五钩子（`onModuleInit` / `onApplicationBootstrap` / `onModuleDestroy` / `beforeApplicationShutdown` / `onApplicationShutdown`），启动深度序逐模块 `await`、关闭逆序；启动期强制实例化全部 providers，孤岛 provider 钩子也能跑；`shutdownHooks: true` 接管 SIGTERM/SIGINT
- 应用形态对齐真 Nest：`Nest.create(根模块, options)` 框架内部建 Koa——`use` 透传底座中间件、`listen` = 装配 + 启动钩子 + 监听、`close` = destroy 逆序 → 关闭钩子 → `server.close()`；同时兼容传 Koa 实例的旧形态
- **参数校验**：无 key 参数位接 DTO（body / query / param 三通道），`class-validator` + `class-transformer`（`plainToInstance` + whitelist），失败聚合文案抛 400
- **参数管道**：`@Query("key", pipe)` / `@Query(pipe)`，转换先于校验；转换失败抛 400（转换即校验）
- **健壮的失败诊断**：
  - 参数类型是 `Object`（interface / any / 联合类型编译产物）→ 明确报错
  - 参数类型是 `undefined`（模块循环 import 写坏元数据）→ 报错并给出修复建议

## 目录结构

```
src/
├── libs/nest/               # 框架本体
│   ├── core/                #   按职责拆分：
│   │   ├── executor.ts      #     Nest 类：模块图登记 → 名册预计算 → 物化 → 挂载编排（+ 日志槽位 / 门面 API / 全局守卫物化）
│   │   ├── resolver.ts      #     运行时 DI 引擎（token 物化 + 类依赖解析 + multi 聚合 + 容器状态）
│   │   ├── router.ts        #     HTTP 层（路由注册 / 守卫·拦截器·过滤器解析 / @Render 分发 / Koa 挂载 / 请求期链）
│   │   ├── logger.ts        #     ConsoleLogger 内置兜底（框架日志静态槽）
│   │   ├── middleware.ts    #     中间件收集器（链式 consumer）+ 路由匹配 + DI 物化
│   │   ├── validator.ts     #     参数校验（DTO 三通道 + HttpError）
│   │   ├── pipes.ts         #     参数管道（applyPipes 纯函数）
│   │   ├── metadata.ts      #     元数据读取与守卫（纯函数）
│   │   ├── integrity.ts     #     模块铁律启动期校验
│   │   └── roster.ts        #     exports 名册展开
│   ├── aop/guards.ts        #   @UseGuards 守卫装饰器
│   ├── aop/interceptor.ts   #   @UseInterceptors 拦截器装饰器
│   ├── aop/filter.ts        #   @Catch / @UseFilters 异常过滤器装饰器
│   ├── config/              #   module.ts（ConfigModule.forRoot + registerAs）、service.ts（ConfigService）
│   ├── ioc/                 #   container.ts（模块容器）、module.ts（登记边界 + @Global）
│   ├── di/injectable.ts     #   @Injectable / @Inject
│   ├── http/                #   controller.ts、route.ts、param.ts（Web 层装饰器）、render.ts（@Render）、serve-static.ts（ServeStaticModule）
│   ├── types.ts             #   公共类型 + 元数据 key（METADATA_KEYS）
│   └── index.ts             #   barrel 出口
├── app.module.ts            # 根模块（useValue / useFactory / useClass / 类 token / 动态模块装配样本）
├── config.ts                # 应用配置（经 APP_CONFIG token 注入）
├── config/                  # mysql.config.ts（registerAs 命名空间声明样本）
├── middleware/              # cors.middleware.ts（类中间件样本：预检 204 短路 + 简单请求回显 Origin）
├── prisma/                  # schema.prisma（数据模型唯一声明源：model User ← db pull 内省 + @map 命名映射）
├── prisma7.config.ts        # Prisma 7 CLI 配置（datasource url 读 DATABASE_URL）
├── modules/                 # 演示业务模块
│   ├── user/                #   controller / service / dto（class-validator 校验）/ pipes（参数管道样本）；userinfo 挂声明式缓存（动态 key 按 query 独立）
│   ├── menu/                #   menu.module / menu.service
│   ├── logger/              #   logger.module（@Global 全局依赖样本）+ trace.context（ALS 请求上下文：traceId + user）+ logger.service（四级日志 + traceId + 结构化 JSON）
│   ├── auth/                #   认证模块：auth.guard（AuthGuard 工厂 + JwtAuthGuard/SessionAuthGuard）、jwt.strategy / session.strategy（策略注册表）、jwt.util（手写 HS256）、public.decorator（@Public）、roles.decorator / roles.guard（RBAC）、auth.controller（登录 + /auth/admin/stats 演示）
│   ├── session/             #   session 演示：controller（login/whoami/logout/me + 守卫样本）、redis-session.store（sess: 前缀 + TTL 对齐 + fail-open）
│   ├── page/                #   view 层演示：/pages/home、/pages/users（@Render + session 登录态联动导航栏）
│   ├── token-scope/         #   token 解析五场景演示：同名互不可见 / 自有优先 / 名册首中 / multi 聚合（/tokens/* 端点）
│   ├── guard/               #   ControllerGuard（守卫样本：类作 token + @Inject 注入）
│   ├── idempotent/          #   幂等键演示模块
│   ├── interceptor/         #   transform.interceptor.ts（响应统一包装样本）
│   ├── filter/              #   all-exceptions.filter.ts（全局 catch-all 兜底样本）
│   ├── request/             #   REQUEST scope 样本：request.provider（@Inject(REQUEST) 注 ctx）、request-cache（无 ctx 的请求级）、request-context.service（验证请求内同一）、controller + module
│   ├── transient/           #   TRANSIENT scope 样本：import-context（瞬态批次缓冲）、import.service（第二注入点）、controller + module
│   ├── cache/               #   Redis 声明式缓存能力包：redis.providers（ioredis useFactory 装配 + RedisCacheRepo 容错门面）、cache.decorators（@CacheKey/@CacheTTL prototype 记账）、cache.interceptor（命中短路/回写 + x-cache 头）、cache.controller（MISS→HIT 对照实验 + 手动失效）、cache.module（exports 三形态）
│   └── database/            #   db.module（PrismaClient 经 driver adapter 装配）/ db.repository（ORM 数据访问层）/ db.controller（CRUD 演示端点）/ db.dto
├── tests/                   # node:test 用例 113 个：模块隔离 / global / token / multi providers / 守卫 / 校验 / 管道 / 拦截器 / 过滤器 / 生命周期 / 日志 / 认证 / session / RBAC / globalGuards / globalInterceptors / view / metrics / error hooks
└── examples/                # 装饰器示例（01 → 07）
```

> `src/generated/prisma/`（Prisma 生成物）与 `.env`（含连接串）已 gitignore，clone 后需 `npx prisma generate` 重建 client。

## 核心机制：两阶段模式

框架里所有装饰器共享同一个设计——**标记（记账）+ 消费（干活）**：

```
声明阶段（类定义时）                消费阶段（启动 / 请求时）
────────────────────              ────────────────────────
@Controller      写路径前缀        executor 读模块元数据 → 实例化控制器
@Get('/health')  路由追加进数组    mountRoutes 按 method + path 匹配分发
@Param('id')     参数登记进数组    包装方法按 index 对号入座拼实参
@Module          登记成员清单      resolveDependencies 沿名册递归注入
```

装饰器只声明、不执行；真正的逻辑全部在 `executor.ts` 的消费端——这正是 Nest「装饰器声明、框架组装」的原理。

## 功能清单

### ✅ 已实现

- IoC 容器：类级单例、嵌套依赖递归解析、循环依赖检测
- 模块系统：imports / exports 边界隔离、re-export 递归展开（防环）、owner 归属定位
- 全局模块：`@Global()` 全量开放、声明方持有容器、顺序无关
- 单根启动：`execute(AppModule)` 递归登记模块图 + 完整性铁律校验
- token 注入：`@Inject(token)` + `useValue`（string / symbol，缺失即 fail-fast）
- token 体系完整化：`useFactory`（async factory + `inject` 依赖，启动期全图物化，消费期同步查表）/ `useClass`（实现类替换）/ `useExisting`（别名共享同一实例）
- 类作 token：类可作 `provide` / `exports` / `@Inject` / 构造器参数类型（paramtype 即 token），铁律校验与可见性全链路打通
- 跨模块 token 转发：token 形态提供者经 `exports` / `@Global` 开放，单例归属声明方容器
- 守卫：`@UseGuards` 类级/方法级叠加，类引用走 DI 解析、实例直用，请求期顺序执行 + 短路 403
- 拦截器：`@UseInterceptors` 类级/方法级叠加，`intercept(ctx, next)` 环绕式（`await next()` 两切点：前置取请求、后置拿响应可改写），`reduceRight` 嵌套洋葱链 + `once` 防呆；类引用走 DI 物化，样本 `TransformInterceptor` 响应格式化
- 异常过滤器：`@Catch` 分类（空参 catch-all）/ `@UseFilters` 方法级 → 类级 → 全局三级注册，方法级最先问、全局殿后，命中即终结；全穿透落内置兜底（HttpError 状态码 / 500）；全局 filter 经 `Nest.create` 选项注册，样本 `AllExceptionsFilter`
- 注入作用域：`Scope.DEFAULT / REQUEST / TRANSIENT` 三档语义齐备——请求级靠 deferred 配方 + 请求期 `resolveForRequest` 现场建树（per-request cache 保证请求内同一），瞬态每注入点现场 new 不进任何仓；启动期 `effectiveScope` 元数据探测承担传染判定与 fail-fast（单例撞请求级、AOP 请求级、useClass 非 DEFAULT 全部启动报错，无静默降级）；`@Inject(REQUEST)` 框架保留 token 请求期投递 Koa ctx
- 参数管道：参数位第二参挂 pipe（`@Query("key", pipe)` / `@Query(pipe)`），转换先于校验，转换失败抛 400
- 参数校验：无 key 参数位接 DTO（body / query / param 三通道），`class-validator` + `class-transformer`，失败聚合文案抛 `HttpError(400)`
- executor 按职责拆分：编排 / DI 引擎 / HTTP / 校验 / 管道 / 元数据 / 铁律 / 名册 八个模块
- 动态模块：`forRoot` 工厂 + `DynamicModule` 对象条目（`module` 必填字段作运行期结构判据），scan 边界归一化合并进模块类元数据，`global` 动态标记复用 `@Global` 豁免链路
- 配置模块：`ConfigModule.forRoot`（`isGlobal` / `envFilePath` / `cache` / `load`）+ `ConfigService`（dotenv 来源折叠：文件进 store、写回 process.env 不覆盖已有；`registerAs` 命名空间；点路径下钻 `get`）——首个长在 DynamicModule 机制上的生态能力包
- 中间件：模块类 `configure(consumer)` 链式登记（`apply / exclude / forRoutes`，状态机式 builder——`apply` 降级返回使 `apply(A).apply(B)` 编译报错）；路由匹配 `method + 前缀路径`双轴、`*` 全站通配；类中间件经 DI 物化（与守卫同链路，单例 + 可见性校验），函数式中间件直接调用；请求期顺序 `中间件 → 守卫 → 管道 → handler`，中间件终结响应即短路；CORS 样本覆盖预检 204（`Allow-Headers` 按申请回显、`Max-Age` 86400）与简单请求 Origin 回显
- ORM 接入（Prisma 7）：`db pull` 内省存量库生成 schema → `generate` 产出类型化 client；`DBModule.forRootAsync` 工厂经 driver adapter 构造 `PrismaClient` 单例（adapter 参数来自 ConfigService）；Repository 层 `create / findMany / count / findUnique / $queryRaw` 全类型推导；CRUD 演示端点真库冒烟通过（BigInt 序列化等驱动差异已处理）
- Redis 声明式缓存：`@CacheKey`（字符串 / `(ctx)=>string` 动态 key）+ `@CacheTTL(秒)` + `CacheInterceptor` 命中短路/miss 回写，`x-cache` 响应头可观测，TTL 缺省 60s、key 统一 `mini:cache:` 前缀；key 解析对齐 Nest `trackBy`——声明 key 的方法不限 HTTP 方法（POST 查询缓存，key 须含 body），未声明对 GET 走 URL 缺省 key、写路径放行；`ioredis` 经 `useFactory` async 装配，`RedisCacheRepo` 容错门面支持命令式 `get/setex/del`（写路径主动失效）；声明式 / 命令式 / 原生 token 三种消费形态齐备，跨模块消费（userinfo 按 query 动态 key）冒烟通过
- 路由：方法级装饰器、参数级取值、路径前缀、异步 handler、统一错误兜底（HttpError 状态码 + 500 兜底）
- 统一日志体系：`LoggerService` 四级日志 / traceId 链路（ALS）/ 结构化 JSON / Error 展平，`implements LoggerContract` 编译期契约；框架槽位——启动期 ConsoleLogger 兜底、`useLogger()` 换槽、logger 自身永不抛
- 认证：`AuthGuard('jwt')` 工厂 + `@Public` 豁免 + 策略注册表（手写 HS256 + timingSafeEqual），ALS 请求上下文（traceId + user）任意层可取；`SessionStrategy` session 同构接入（双凭据互不通用）
- RBAC：`@Roles` 方法/类双档 + `RolesGuard`（方法级优先类级兜底、未声明放行、401/403 分层）；JWT payload / session 登录态下发 role
- 全局守卫：`NestCreateOptions.globalGuards` 声明式 + `useGlobalGuards` 命令式（execute 后 fail-fast），守卫链 global → class → method
- session：koa-session 底座集成 + `RedisSessionStore` 外部 store（键前缀隔离 / TTL 对齐 / 惰性工厂 / fail-open），`app.koa` 生态出口 + `@Ctx()` 参数门户
- 视图层：`@Render` 方法级（返回值即 locals）+ `setViewEngine` 门面（koa-views 收编，map 扩展名映射）+ `ServeStaticModule.forRoot` 声明式 / `useStaticAssets` 命令式静态托管
- multi providers：同 token 多条 `multi: true` 声明序聚合注入，跨遍工作区保终态；混用 / 重复注册 fail-fast
- token 解析：同名 token 可见性链分派（自有优先 → 名册 first-wins → fail-fast），确定性有保障
- 全局拦截器：`globalInterceptors` 声明式 / `useGlobalInterceptors` 命令式（execute 后 fail-fast），洋葱链最外层；`ctx.state.route.url` 提供路由模板
- 流量监控：`MetricsModule`（TrafficInterceptor + MetricsRegistry + /metrics Prometheus 端点），QPS/耗时直方图/状态码/错误计数全站采集
- 进程级错误钩子：`errorHooks: true` 接管 uncaughtException/unhandledRejection，结构化 fatal 日志
- 测试：node:test 覆盖模块隔离、global 单例、防环、token、multi providers、守卫、校验、管道、拦截器、过滤器、生命周期、日志、认证、session、RBAC、view、metrics、error hooks 全链路（113 用例）

### ⬜ 规划中

**框架层**

- [ ] Reflector：元数据统一读口（`getAllAndOverride` / `getAllAndMerge` 双级语义，收编 @Roles / @Public / @Render 的裸 Reflect 调用）
- [ ] `createParamDecorator`：自定义参数装饰器工厂（`@CurrentUser()` 等——参数位元数据 + ExecutionContext 提取回调）
- [ ] 循环依赖解析：`forwardRef` 占位实例 + 延迟解引用（当前只做检测）
- [ ] `@Optional()` 可选依赖（token 缺失注入 undefined，integrity 放行）
- [ ] 全局注册 token 化：`APP_INTERCEPTOR` / `APP_FILTER` 聚合 provider（当前经 `Nest.create` 选项表达）
- [ ] HTTP 适配器抽象：`AbstractHttpAdapter` 契约层显式化（当前 Koa 底座写死在「单一适配器内部」，view 门面已是其门面形态）
- [ ] 响应序列化约定

**服务端生态**

- [ ] ORM 对照实验：TypeORM（forRootAsync / forFeature 装饰器实体形态，复刻 @nestjs/typeorm 装配模式）
- [ ] 数据建模：migration 迁移管理、实体关系（一对一 / 一对多 / 多对多）
- [ ] 动态权限：`@RequirePermission` + `PermissionGuard`（权限点 / 角色双层模型——代码声明权限点、DB 管理角色分配，对齐 CASL 能力比对方向）
- [ ] 缓存层补全：`@CacheEvict` 声明式失效装饰器、多级缓存、缓存失效策略、分布式锁（基础声明式缓存已落地，见上）
- [ ] 限流与安全：接口限流、防重放、请求签名
- [ ] 可观测性补全：健康检查探针、告警联动（5xx 率阈值）、慢查询监控（流量采集 + /metrics 已落地，见上）
- [ ] 异步任务：定时任务调度、消息队列对接、任务重试与死信处理
- [ ] 部署工程化：多环境配置、Docker 化、优雅停机、进程守护

## License

[MIT](LICENSE)
