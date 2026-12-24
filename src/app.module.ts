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
} from "./libs/nest";
import { AppService } from "./app.service";
import { UserModule } from "./modules/user/user.module";
import { LoggerModule } from "./modules/logger/logger.module";
import config from "./config";
import {
  RedisCacheRepo,
  RedisInitFake,
  TestClassToken,
} from "./modules/cache/redis.providers";
import { LoggerService } from "./modules/logger/logger.service";
import { ControllerGuard } from "./modules/guard/guard.providers";
import mysqlConfig from "./config/mysql.config";
import { DBModule } from "./modules/database/db.module";
import { CorsMiddleware } from "./middleware/cors.middleware";
import { TransformInterceptor } from "./modules/interceptor/transform.interceptor";
import { AllExceptionsFilter } from "./modules/filter/all-exceptions.filter";
import { RequestModule } from "./modules/request/request.module";
import { TransientModule } from "./modules/transient/transient.module";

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
    {
      provide: "REDIS_OPTION",
      useValue: { host: "127.0.0.1", port: 6379 },
    },
    {
      provide: "REDIS_CLIENT",
      inject: ["REDIS_OPTION"],
      useFactory: async (option: any) => await RedisInitFake(option),
    },
    { provide: "CACHE_REPO", useClass: RedisCacheRepo },
    { provide: "APP_LOG", useExisting: LoggerService },
    {
      provide: TestClassToken,
      useValue: "TestClassToken",
    },
  ],
  imports: [
    UserModule,
    RequestModule, // scope 使用样本：REQUEST scope / REQUEST token / 请求内同一
    TransientModule, // scope 使用样本：TRANSIENT scope / 每注入点新实例 / 写入隔离
    LoggerModule,
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [".env.local", ".env"], // 环境覆盖默认
      cache: true,
      load: [mysqlConfig],
    }),
    DBModule.forRootAsync(),
  ],
})
export class AppModule implements MiniNestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(CorsMiddleware) // 传类引用，不是实例 → 走 DI
      .forRoutes("*"); // CORS 必须全站覆盖：* 归一化为根路径，前缀匹配覆盖所有路由
  }
}
