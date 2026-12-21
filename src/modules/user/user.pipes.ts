import { HttpError, PipeTransform } from "../../libs/nest";

/** query 字符串 → 整数：非数字输入直接 400（转换即校验），合法值截断为整数 */
export class PipeToIntTransform implements PipeTransform {
  transform(v: any) {
    const n = Number(v);
    if (Number.isNaN(n)) {
      throw new HttpError(400, `参数不是合法数字：${JSON.stringify(v)}`);
    }
    return Math.trunc(n);
  }
}
