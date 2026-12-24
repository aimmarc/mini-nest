/**
 * 应用服务：被 AppController 构造器注入，同时依赖 UserService。
 * 与 UserService 互为循环引用 —— 当前是循环依赖实验的活体样本：
 * 启动会触发 executor 的"构造器参数类型丢失"错误，属预期行为。
 */
import { Inject, Injectable } from "./libs/nest";
import { UserService } from "./modules/user/user.service";

@Injectable()
export class AppService {
  constructor(readonly userService: UserService) {
    console.log("userService", userService.aaa);
  }

  onModuleInit() {
    console.log("onModuleInit");
  }

  onModuleDestroy() {
    console.log("onModuleDestroy");
  }

  /** 空方法：仅用于验证注入成功（controller 里访问 appService.test） */
  test() {}
}
