import { Module } from "../../libs/nest";
import { MenuModule } from "../menu/menu.module";
import { UserController } from "./user.controller";
import { UserService } from "./user.service";

@Module({
  imports: [MenuModule], // re-export 的前提：先 import（铁律②：转发的必须是自己看得见的）
  controllers: [UserController],
  providers: [UserService],
  exports: [UserService, MenuModule],
})
export class UserModule {}
