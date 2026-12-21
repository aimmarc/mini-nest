import { Constructor, Exportable, METADATA_KEYS } from "../types";
import { findDefinition, isModule, readList } from "./metadata";

/**
 * Nest 铁律启动期校验（fail-fast，元数据写错时启动即报而不是注入期莫名炸）：
 * ① exported ⊆ 自身 providers —— exports 是许可，providers 是资格，两个名单都得写；
 *    三种条目形态（类 / 裸 token / 定义对象引用）统一按"名字在 providers 有户口"校验
 * ② 被 re-export 的模块 ∈ 自身 imports —— 转发的必须是自己看得见的模块
 */
export function assertModuleIntegrity(module: Constructor<any>): void {
  const providers = readList<Exportable>(module, METADATA_KEYS.providers);
  const imports = readList(module, METADATA_KEYS.imports);

  for (const entry of readList<Exportable>(module, METADATA_KEYS.exports)) {
    // 类条目：模块 → re-export 校验；普通 provider → 名单资格校验
    if (typeof entry === "function") {
      // isModule 守卫的 else 分支会把 Constructor 排除成 never，
      // 报错文案里用局部变量固定住类类型
      const cls: Constructor<any> = entry;
      if (isModule(entry)) {
        if (!imports.includes(entry)) {
          throw new Error(
            `${module.name} 转发了 ${cls.name}，但它不在自身 imports 中 —— ` +
              `re-export 的模块必须先被 import`,
          );
        }
        // 类条目三种资格：直接登记为 provider / 只作为某定义条目的 token（类作 token）
        // / 模块 re-export。findDefinition 按 provide === cls 查定义条目，
        // 复用 token 查找链的同一份谓词，避免比较方向写反
      } else if (!providers.includes(cls) && !findDefinition(module, cls)) {
        throw new Error(
          `${module.name} 导出了 ${cls.name}，但它不在自身 providers 中 —— ` +
            `exported provider 必须先登记为 provider`,
        );
      }
      continue;
    }
    // token 形态：裸 token 或定义对象引用 —— 统一取名字查户口
    const token =
      typeof entry === "object" && "provide" in entry ? entry.provide : entry;
    if (!providers.some((p) => typeof p === "object" && p.provide === token)) {
      throw new Error(
        `${module.name} 导出了 token "${String(token)}"，但它不在自身 providers 中 —— ` +
          `exported provider 必须先登记为 provider`,
      );
    }
  }
}
