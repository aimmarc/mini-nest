/**
 * 应用控制器：演示 mini-nest 的路由与参数装饰器。
 *
 * 路由一览：
 *   GET  /health            无参数装饰器（整个 ctx 传入，向后兼容写法）
 *   GET  /app/test/:name    @Param + @Query 混用
 *   POST /app/postTest      @Body 取单字段
 */
import { AppService } from "./app.service";
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from "./libs/nest";
import { TestClassToken } from "./modules/cache/redis.providers";
import { RedisCacheRepo } from "./modules/cache/redis.providers";
import { ControllerGuard } from "./modules/guard/guard.providers";
import { TransformInterceptor } from "./modules/interceptor/transform.interceptor";
import { ConfigToken } from "./modules/logger/logger.module";
import { LoggerService } from "./modules/logger/logger.service";
import { MenuService } from "./modules/menu/menu.service";
import { JwtAuthGuard } from "./modules/auth/auth.guard";
import { getRequestUser } from "./modules/logger/trace.context";

@Controller
@UseGuards(ControllerGuard)
@UseInterceptors(TransformInterceptor)
class AppController {
  constructor(
    /** 构造器注入：依赖由 resolveDependencies 按 design:paramtypes 自动解析 */
    readonly appService: AppService,
    readonly menuService: MenuService,
    readonly loggerService: LoggerService,
    @Inject("test_value") test_value: string,
    @Inject("APP_CONFIG") appConfig: Record<string, any>,
    @Inject("REDIS_CLIENT") redisClient: any, // CacheModule exports 的原生 ioredis 客户端
    readonly cacheRepo: RedisCacheRepo, // 类引用注入：跨模块经 CacheModule exports 可见
    @Inject("APP_LOG") appLog: any,
    @Inject("LOG_LEVEL") logLevel: string,
    @Inject(TestClassToken) testClassToken: string,
    @Inject(ConfigToken) configToken: string,
  ) {
    // console.log(
    //   test_value,
    //   appConfig,
    //   redisClient,
    //   cacheRepo.data,
    //   appLog,
    //   logLevel,
    //   testClassToken,
    //   configToken,
    //   "AppController inject",
    // );
  }

  /** 探活路由：无参数装饰器时包装层直接传 ctx */
  @Get("/health")
  health() {
    return {
      code: 200,
      message: "health is ok !",
    };
  }

  /** 路径参数 + 查询参数混用 */
  @Get("/app/test/:name")
  test(@Query("id") id: string, @Param("name") name: string) {
    return {
      code: 200,
      message: `the test id is ${id} and the name is ${name}`,
    };
  }

  /** 请求体单字段取值 */
  @Post("/app/postTest")
  postTest(@Body("id") id: string) {
    return {
      code: 200,
      message: `the post test id is ${id}`,
    };
  }

  /** 方法级 JWT 守卫样本：带合法 Bearer token 才能进，返回当前用户 */
  @Get("/app/secure")
  @UseGuards(JwtAuthGuard)
  secure() {
    const user = getRequestUser<{ username?: string }>();
    return {
      code: 200,
      message: `hello ${user?.username ?? "anonymous"}`,
      user,
    };
  }

  @Post("/app/loginTest")
  loginTest() {

  }
}

export default AppController;
