/**
 * 用户服务：依赖 AppService，与 AppService 互为循环引用（见 app.service.ts 说明）。
 */
import { AppService } from "./app.service";
import { Injectable } from "./libs/nest";

@Injectable()
export class UserService {
  constructor(readonly appService: AppService) {}
}
