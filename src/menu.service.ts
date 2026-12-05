/**
 * 菜单服务：依赖 AppService。当前未接入任何 Module / 控制器，
 * 仅作为依赖链的额外测试类存在。
 */
import { AppService } from "./app.service";
import { Injectable } from "./libs/nest";

@Injectable()
export class MenuService {
  constructor(readonly appService: AppService) {}
}
