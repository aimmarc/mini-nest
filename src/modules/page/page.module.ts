import { Module } from "../../libs/nest";
import { PageController } from "./page.controller";

/** view 层演示模块：页面路由（方法级 @Render + session 登录态联动导航栏） */
@Module({ controllers: [PageController] })
export class PageModule {}
