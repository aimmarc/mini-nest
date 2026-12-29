/**
 * 手写 JWT（HS256）：sign / verify，只依赖 node:crypto。
 *
 * 三段式 header.payload.signature，base64url 编码；
 * 签名 = HMAC-SHA256(header.payload)，验签用 timingSafeEqual 防时序攻击。
 * 验签失败统一抛 HttpError(401)——守卫/路由分发的 catch 会按 status 响应。
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../../libs/nest";

/** 默认密钥：环境变量优先（生产必须显式注入，缺省值只用于本地跑通） */
const DEFAULT_SECRET = process.env.JWT_SECRET ?? "mini-nest-dev-secret";

export interface JwtPayload {
  sub: string; // subject：用户唯一标识（对齐 RFC 7519）
  [key: string]: any;
}

function b64url(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function b64urlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

/** 签发 JWT：payload 追加 iat/exp 后编码 + HMAC 签名 */
export function signJwt(
  payload: JwtPayload,
  expiresInSec = 3600,
  secret: string = DEFAULT_SECRET,
): string {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSec };
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(body));
  const sig = createHmac("sha256", secret)
    .update(`${h}.${p}`)
    .digest("base64url");
  return `${h}.${p}.${sig}`;
}

/** 验签：格式 → 签名（timing-safe）→ payload 合法性 → 过期。任一失败抛 401 */
export function verifyJwt(
  token: string,
  secret: string = DEFAULT_SECRET,
): JwtPayload {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((s) => s === "")) {
    throw new HttpError(401, "token 格式非法");
  }
  const [h, p, s] = parts;

  const expected = createHmac("sha256", secret)
    .update(`${h}.${p}`)
    .digest();
  const provided = b64urlDecode(s);
  // 先比长度再 timingSafeEqual：两者长度不等时后者直接抛异常
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new HttpError(401, "token 签名不匹配");
  }

  let payload: JwtPayload;
  try {
    payload = JSON.parse(b64urlDecode(p).toString("utf8"));
  } catch {
    throw new HttpError(401, "token payload 非法");
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < now) {
    throw new HttpError(401, "token 已过期");
  }
  return payload;
}
