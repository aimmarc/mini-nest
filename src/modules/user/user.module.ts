import { Module } from "../../libs/nest";
import { CacheModule } from "../cache/cache.module";
import { MenuModule } from "../menu/menu.module";
import { UserController } from "./user.controller";
import { UserService } from "./user.service";

@Module({
  // CacheModule 排在第一位：UserController 的声明式缓存依赖它 exports 的 CacheInterceptor
  imports: [CacheModule, MenuModule],
  controllers: [UserController],
  providers: [UserService],
  exports: [UserService, MenuModule],
})
export class UserModule {}
