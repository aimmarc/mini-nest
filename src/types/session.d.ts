/**
 * koa-session 7 自带类型未增强 Koa 上下文（ctx.session 无类型），
 * 这里按官方惯例补模块增强——签名与 koa-session 运行时实际挂载物对齐：
 * session 对象是用户数据 Record + 内部字段（_expire 等），登出时被置 null。
 */
declare module "koa" {
  interface DefaultContext {
    session?: Record<string, any> | null;
  }
}

export {};
