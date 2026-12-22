import { Context } from "koa";
import { Injectable, MiniNestInterceptor } from "../../libs/nest";
import { v4 } from "uuid";

/**
 * 响应变换拦截器样本：演示拦截器的两个切点。
 *
 * 前置（await 之前）：加请求 id 响应头——影响下游；
 * 后置（await 恢复后）：耗时日志 + 统一响应包装——改写返回值。
 * next() 的落定值是 handler 返回值（框架契约），await 一次存变量即可复用。
 */
@Injectable()
export class TransformInterceptor implements MiniNestInterceptor {
  async intercept(ctx: Context, next: () => Promise<any>): Promise<any> {
    // ══ 切点一：await 之前的同步代码 = 前置 ══
    const start = Date.now();
    ctx.set("x-request-id", v4());

    const result = await next();

    // ══ 切点二：await 恢复之后、return 之前 = 后置 ══
    console.log(`${ctx.method} ${ctx.url} 耗时 ${Date.now() - start}ms`);
    return { code: 200, data: result };
  }
}
