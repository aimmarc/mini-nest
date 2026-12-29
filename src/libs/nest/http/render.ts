import "reflect-metadata";
import { METADATA_KEYS } from "../types";

/**
 * @Render(view) —— 方法级 view 模式声明（对齐真 Nest @nestjs/common Render）。
 *
 * 挂在 handler 上：该路由的返回值不再是 JSON 响应体，而是模板 locals——
 * 框架分发处查到此元数据后转投底座 ctx.render(view, locals)
 * （koa-views 挂载的方法）渲染成 HTML。C/V 分界由此成形：
 * Controller 只声明"这页要什么数据"，HTML 拼装完全不经过它。
 *
 * 与真 Nest 的差异（有意为之的收窄）：真 Nest 挂在类上会静默无效
 * （元数据只从方法上读），本实现干脆只提供方法级——不制造无效用法。
 *
 * 元数据挂载注意：路由装饰器（@Get 等）会替换 descriptor.value（方法包装），
 * 因此元数据用 defineMetadata 的「原型 + 属性名」形式落位——与方法函数对象
 * 解耦，装饰器书写顺序（@Render 在 @Get 上或下）不影响生效。
 *
 * 依赖前提：底座必须挂载 view 中间件（koa-views）提供 ctx.render——
 * 没挂就写 @Render 会在请求期抛出带指引的错误，而不是静默空响应。
 *
 * 安全边界：view 参数必须是编译期字面量（模板白名单编译期闭合）；
 * 拼接用户输入做模板名 = 路径穿越风险。
 *
 * @param view 模板逻辑名（相对 views 根目录，不含扩展名，如 "user/list"）
 */
export function Render(view: string): MethodDecorator {
  return (target: any, propertyKey: string | symbol) => {
    Reflect.defineMetadata(METADATA_KEYS.render, view, target, propertyKey);
  };
}
