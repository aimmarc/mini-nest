/**
 * 应用根模块：向 IoC 容器登记控制器与提供者（IoC 的登记边界）。
 *
 * 注意：providers 只登记了 AppService —— UserService / MenuService 没有登记，
 * 但仍能被实例化，因为 executor 是沿 design:paramtypes 递归解析的，
 * 不校验 providers 名册（v1 现状，后续迭代可加校验）。
 */
import AppController from "./app.controller";
import {
  ConfigModule,
  MiddlewareConsumer,
  MiniNestModule,
  Module,
  ServeStaticModule,
} from "./libs/nest";
import { AppService } from "./app.service";
import { UserModule } from "./modules/user/user.module";
import { LoggerModule } from "./modules/logger/logger.module";
import config from "./config";
import { TestClassToken } from "./modules/cache/redis.providers";
import { CacheModule } from "./modules/cache/cache.module";
import { LoggerService } from "./modules/logger/logger.service";
import { ControllerGuard } from "./modules/guard/guard.providers";
import mysqlConfig from "./config/mysql.config";
import { DBModule } from "./modules/database/db.module";
import { CorsMiddleware } from "./middleware/cors.middleware";
import { TransformInterceptor } from "./modules/interceptor/transform.interceptor";
import { AllExceptionsFilter } from "./modules/filter/all-exceptions.filter";
import { RequestModule } from "./modules/request/request.module";
import { TransientModule } from "./modules/transient/transient.module";
import { IdempotentModule } from "./modules/idempotent/idempotent.module";
import { AuthModule } from "./modules/auth/auth.module";
import { SessionModule } from "./modules/session/session.module";
import { PageModule } from "./modules/page/page.module";
import { TokenScopeModule } from "./modules/token-scope/token-scope.module";
import { MetricsModule } from "./modules/metrics/metrics.module";
import { join } from "path";

@Module({
  controllers: [AppController],
  providers: [
    AppService,
    ControllerGuard,
    CorsMiddleware,
    TransformInterceptor,
    AllExceptionsFilter, // 全局 filter 类引用走 DI：可见性铁律要求登记在根模块 providers
    {
      provide: "test_value",
      useValue: "123",
    },
    {
      provide: "APP_CONFIG",
      useValue: config,
    },
    { provide: TestClassToken, useValue: "TestClassToken" },
    {
      provide: "APP_LOG",
      useExisting: LoggerService,
    },
  ],
  imports: [
    UserModule,
    CacheModule, // Redis 缓存：真实 ioredis 连接 + 声明式缓存（CacheInterceptor + @CacheKey/@CacheTTL）
    RequestModule, // scope 使用样本：REQUEST scope / REQUEST token / 请求内同一
    TransientModule, // scope 使用样本：TRANSIENT scope / 每注入点新实例 / 写入隔离
    IdempotentModule, // 幂等防重样本：SET NX 原子占位，写路径防重复提交（fail-closed 对照缓存 fail-open）
    AuthModule, // JWT 认证：AuthGuard('jwt') 工厂守卫 + @Public 豁免 + ALS 当前用户
    SessionModule, // session 演示：机制在底座（koa-session），业务层 @Ctx() 拿 ctx.session
    PageModule, // view 层演示：方法级 @Render + session 登录态联动导航栏
    TokenScopeModule, // token 解析五场景演示：同名依赖注入时「注入的是哪一个」（/tokens/* 端点）
    MetricsModule, // 可观测性：TrafficInterceptor（globalInterceptors 全站采集）+ /metrics 端点（Prometheus 格式）
    LoggerModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env.local", ".env"], // 环境覆盖默认
      cache: true,
      load: [mysqlConfig],
    }),
    DBModule.forRootAsync(),
    // 声明式静态资源（对齐真 Nest @nestjs/serve-static）：/assets/* ← public/
    // __dirname 在构建后是 dist/，".."/public = 项目根 public/（不受 cwd 影响）
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, "..", "public"),
    }),
  ],
})
export class AppModule implements MiniNestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(CorsMiddleware) // 传类引用，不是实例 → 走 DI
      .forRoutes("*"); // CORS 必须全站覆盖：* 归一化为根路径，前缀匹配覆盖所有路由
  }
}
