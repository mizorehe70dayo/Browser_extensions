import "./route.js";
export const parseShareUrl = globalThis.AIContextProviderRoutes.grok.parseUrl;

export async function fetchSharedConversation(source, fetcher = fetch) {
  const verified = parseShareUrl(source.shareUrl);
  if (!verified || verified.shareId !== source.shareId) {
    throw new Error("Grok 分享链接无效，请使用 https://grok.com/share/<分享ID>。");
  }
  let response;
  try {
    response = await fetcher(verified.endpoint, {
      method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" || error.name === "AbortError"
      ? "Grok 分享请求超时，请稍后重试。"
      : "无法连接 Grok 分享接口，请检查网络及分享链接。");
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Grok 分享接口返回 HTTP ${response.status}，可能为需登录的 Grok Business 团队空间链接，或触发了访问验证/限流。`);
    }
    if (response.status === 404) {
      throw new Error("Grok 分享接口返回 HTTP 404，该分享链接可能已失效或已撤销。");
    }
    throw new Error(`Grok 分享接口返回 HTTP ${response.status}，请确认链接可公开访问后重试。`);
  }
  let payload;
  try { payload = await response.json(); }
  catch { throw new Error("Grok 分享接口未返回 JSON，可能遇到访问验证或接口结构变化。"); }
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.responses)) {
    throw new Error("Grok 分享结构已变化：缺少 responses 数组，已停止导出。");
  }
  if (!payload.responses.length) {
    throw new Error("该 Grok 分享链接已失效、已撤销或不包含可导出的对话内容。");
  }
  return payload;
}
