import { Constructor, Exportable, ExportedEntry, METADATA_KEYS } from "../types";
import { isModule, readList } from "./metadata";

/**
 * 递归展开一个模块的 exports 白名单，产出带 owner 的配对名册。
 *
 * 三种条目形态归一化为"名字"：
 * - 类条目 → 本身；模块条目 → 递归进它的 exports，owner 随层级更新
 * - 裸 token → 本身；定义对象引用 → 只取 provide（导出的是名字不是定义）
 * visited 防环：自转发 / 互转发模块链在此截断（返回空集）。
 */
export function expandExports(
  source: Constructor<any>,
  visited: Set<Constructor<any>> = new Set(),
): ExportedEntry[] {
  if (visited.has(source)) return [];
  visited.add(source);
  return readList<Exportable>(source, METADATA_KEYS.exports).flatMap(
    (entry): ExportedEntry[] => {
      if (typeof entry === "function") {
        return isModule(entry)
          ? expandExports(entry, visited)
          : [{ provider: entry, source }];
      }
      // token 形态：裸 token 或定义对象引用，统一取名字
      const token =
        typeof entry === "object" && "provide" in entry ? entry.provide : entry;
      return [{ provider: token, source }];
    },
  );
}
