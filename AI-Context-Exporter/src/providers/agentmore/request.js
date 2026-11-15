import { md5 } from "../../core/md5.js";
import "./route.js";

export const ORIGIN = globalThis.AIContextProviderRoutes.agentmore.origin;
export const parseShareUrl = globalThis.AIContextProviderRoutes.agentmore.parseUrl;

export function createHeaders(now = Date.now(), nonce = crypto.randomUUID().replaceAll("-", ""), deviceId = crypto.randomUUID().replaceAll("-", "")) {
  const digits = String(now);
  const check = ([...digits].reduce((sum, digit) => sum + Number(digit), 0) - Number(digits.at(-2))) % 10;
  const timestamp = digits.slice(0, -2) + check + digits.at(-1);
  return {
    "Content-Type": "application/json;charset=utf-8", "App-Name": "chatglm",
    "X-Device-Id": deviceId, "X-Request-Id": crypto.randomUUID().replaceAll("-", ""),
    "X-App-Platform": "pc", "X-App-Version": "0.0.1", "X-Timestamp": timestamp,
    "X-Nonce": nonce, "X-Sign": md5(`${timestamp}-${nonce}-8a1317a7468aa3ad86e997d08f3f31cb`)
  };
}

export async function fetchSharedConversation(source, fetcher = fetch) {
  const verified = parseShareUrl(source.shareUrl);
  if (!verified || source.shareId !== verified.shareId) throw new Error("分享链接无效，请使用含 share_conversation_id 的 AgentMore 单聊分享链接。");
  let response;
  try {
    response = await fetcher(verified.endpoint, {
      method: "GET", headers: createHeaders(), credentials: "omit", cache: "no-store",
      redirect: "error", signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" ? "接口请求超时，请稍后重试。" : "无法连接分享接口，请检查网络或分享链接是否仍有效。");
  }
  let payload;
  try { payload = await response.json(); } catch { throw new Error("接口未返回 JSON，可能需要重新打开分享页。"); }
  if (!response.ok || payload.status !== 0) {
    const code = String(payload.status ?? response.status);
    throw new Error(`分享接口返回错误（${code}）。请确认分享未失效；若持续出现 40001，站点请求签名可能已变更。`);
  }
  if (!Array.isArray(payload.result?.messages)) throw new Error("分享接口结构已变化：缺少 result.messages。为避免漏导，已停止导出。");
  if (!payload.result.messages.length) throw new Error("此分享没有可导出的消息。");
  return payload;
}
