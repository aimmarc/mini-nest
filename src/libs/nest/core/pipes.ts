import { ArgMeta } from "../types";

// pipes.ts —— 降级为纯函数（模块边界保留，只是不再独立成「一遍」）
export function applyPipes(value: any, meta: ArgMeta): any {
  let v = value;
  for (const pipe of meta.pipes ?? []) v = pipe.transform(v);
  return v;
}
