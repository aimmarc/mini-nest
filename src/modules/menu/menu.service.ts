/**
 * 菜单服务：依赖 AppService。当前未接入任何 Module / 控制器，
 * 仅作为依赖链的额外测试类存在。
 */
import { Injectable } from "../../libs/nest";
import { LoggerService } from "../logger/logger.service";

@Injectable()
export class MenuService {
  constructor(readonly loggerService: LoggerService) {}

  menu() {}
}
