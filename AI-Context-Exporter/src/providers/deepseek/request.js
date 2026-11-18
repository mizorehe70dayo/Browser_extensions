import "./route.js";
export const parseShareUrl = globalThis.AIContextProviderRoutes.deepseek.parseUrl;

export async function fetchSharedConversation(source, fetcher = fetch) {
  const verified = parseShareUrl(source.shareUrl);
  if (!verified || verified.shareId !== source.shareId) throw new Error("DeepSeek 分享链接无效，请使用 https://chat.deepseek.com/share/<分享ID>。");
  let response;
  try {
    response = await fetcher(verified.endpoint, {
      method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
      headers: { Accept: "application/json", "x-client-version": "2.8.0", "x-client-platform": "web", "x-client-locale": "zh_CN" },
      signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" || error.name === "AbortError" ? "DeepSeek 分享请求超时，请稍后重试。" : "无法连接 DeepSeek 分享接口，请检查网络及分享链接。");
  }
  if (!response.ok) throw new Error(`DeepSeek 分享接口返回 HTTP ${response.status}，请确认链接可公开访问；如遇限流或访问验证，请稍后手动重试。`);
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error("DeepSeek 分享接口未返回 JSON，可能遇到访问验证或页面结构变化。"); }
  if (payload?.code !== 0 || payload.data?.biz_code !== 0) {
    throw new Error(`DeepSeek 分享不可用（code=${String(payload?.code ?? "缺失")}，biz_code=${String(payload?.data?.biz_code ?? "缺失")}），请检查分享是否已失效。`);
  }
  if (!Array.isArray(payload.data.biz_data?.messages)) throw new Error("DeepSeek 分享结构已变化：缺少 data.biz_data.messages，已停止导出。");
  if (!payload.data.biz_data.messages.length) throw new Error("此 DeepSeek 分享没有可导出的消息。");
  return payload;
}
