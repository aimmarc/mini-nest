import "reflect-metadata";
import { METADATA_KEYS } from "../types";

/**
 * 定义 controller —— 两种用法都支持：
 *   @Controller          直接使用：参数是类本身（typeof 为 "function"）
 *   @Controller()        工厂使用：参数是 undefined / 路径字符串
 *   @Controller('/users')
 * @param prefix 路径前缀（工厂用法）或类本身（直接用法）
 */
export function Controller(target: Function): void;
export function Controller(prefix?: string): ClassDecorator;
export function Controller(
  prefix: string | Function = "",
): ClassDecorator | Function {
  // 直接使用：@Controller —— 此时 prefix 就是类（构造函数）
  if (typeof prefix === "function") {
    defineController(prefix, "");
    return prefix;
  }
  // 工厂使用：@Controller() / @Controller('/users')
  return (target) => {
    defineController(target, prefix as string);
    return target;
  };
}

function defineController(target: Function, prefix: string) {
  Reflect.defineMetadata(METADATA_KEYS.controller, prefix, target);
}
