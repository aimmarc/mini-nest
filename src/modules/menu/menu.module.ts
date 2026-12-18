import { Module } from "../../libs/nest";
import { MenuService } from "./menu.service";

@Module({
  providers: [MenuService],
  exports: [MenuService],
})
export class MenuModule {}
