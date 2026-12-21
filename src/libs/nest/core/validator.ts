import { plainToInstance } from "class-transformer";
import { validateSync, ValidationError } from "class-validator";
import { ArgMeta, Constructor, METADATA_KEYS } from "../types";

/** 带 HTTP 状态码的业务异常：路由分发循环的 catch 按 status 响应，缺省 500 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** 聚合所有校验失败项的 constraints 文案为一行提示 */
function getErrorTips(errors: ValidationError[]): string {
  return errors
    .flatMap((err) => Object.values(err.constraints ?? {}))
    .join("; ");
}

/**
 * 请求参数统一校验（对齐 Nest ValidationPipe 的同步核心）：
 * 校验「管道转换后」的实参——args 是 route.ts 包装方法拼装好的实参数组，
 * 每位已经过 resolveArg 取值 + applyPipes 转换，这里只负责「判合法性」。
 *
 * - 扫描「无 key 整体接收」的参数位（@Body() / @Query() / @Param()），
 *   逐位反射 DTO 类 → plainToInstance → validateSync
 * - 转换先于校验：显式管道已在拼装处跑过，这里看到的是转换后的值
 *   （与 @Type 同一原则；DTO 内部字段转换由 plainToInstance + @Type 负责）
 * - headers 有意排除：协议元数据不走 DTO 校验（鉴权头归 Guard，语义 401 非 400）
 * - 带 key 的单字段位跳过（合法性完全交参数级管道：转换失败即 400）
 * - 来源数据缺失按空对象处理，必填字段自然报错
 * - 失败抛 HttpError(400)，由路由分发的 catch 统一格式化——与守卫异常同一条路
 */
export function validateArgs(
  target: Object,
  methodKey: string | symbol,
  args: unknown[],
): void {
  // 方法上的参数元数据 + 参数类型表（design:paramtypes 与 DI 用同一份元数据）
  const metas =
    (Reflect.getMetadata(METADATA_KEYS.args, target) as
      | ArgMeta[]
      | undefined) ?? [];
  const paramTypes = (Reflect.getMetadata(
    METADATA_KEYS.paramtypes,
    target,
    methodKey,
  ) || []) as Constructor<any>[];

  for (const meta of metas) {
    if (meta.propertyKey !== String(methodKey)) continue;
    if (meta.key) continue; // 带 key 的单字段不校验（粒度归参数级管道）
    if (meta.source === "headers") continue; // 协议元数据归 Guard，不走 DTO 校验
    const DtoClass = paramTypes[meta.index];
    if (!DtoClass || DtoClass === Object) continue; // 无 DTO 类型标注的位跳过

    // 校验管道转换后的值：转换与校验在同一条参数位流水线上先后接力
    const instance = plainToInstance(DtoClass, args[meta.index] ?? {});
    // 转换后的实例写回参数位：@Type 转换（query 的 string→number）与
    // whitelist 剥离的结果对 handler 可见，handler 拿到的永远是干净的 DTO 实例
    args[meta.index] = instance;
    const errors = validateSync(instance, {
      whitelist: true, // 剥离 DTO 未声明的字段
      forbidNonWhitelisted: false,
    });
    if (errors.length > 0) {
      throw new HttpError(400, getErrorTips(errors));
    }
  }
}
