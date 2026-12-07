/**
 * 应用根模块：向 IoC 容器登记控制器与提供者（IoC 的登记边界）。
 *
 * 注意：providers 只登记了 AppService —— UserService / MenuService 没有登记，
 * 但仍能被实例化，因为 executor 是沿 design:paramtypes 递归解析的，
 * 不校验 providers 名册（v1 现状，后续迭代可加校验）。
 */
import AppController from "./app.controller";
import { Module } from "./libs/nest";
import { AppService } from "./app.service";
import { UserModule } from "./user.module";
import { LoggerModule } from "./logger.module";

@Module({
  controllers: [AppController],
  providers: [AppService],
  imports: [UserModule, LoggerModule]
})
export class AppModule {}
