import { Module } from "./libs/nest";
import { MenuModule } from "./menu.module";
import { UserService } from "./user.service";

@Module({
  providers: [UserService],
  exports: [UserService, MenuModule],
})
export class UserModule {}
