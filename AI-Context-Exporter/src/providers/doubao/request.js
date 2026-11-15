import "./route.js";
import { extractDoubaoShare } from "./extract.js";

export const parseShareUrl = globalThis.AIContextProviderRoutes.doubao.parseUrl;

export async function fetchSharedConversation(source, fetcher = fetch) {
  const verified = parseShareUrl(source.shareUrl);
  if (!verified || verified.shareId !== source.shareId) throw new Error("豆包分享链接无效，请使用 https://www.doubao.com/thread/<分享ID>。");
  let response, html;
  try {
    response = await fetcher(verified.shareUrl, { method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get("content-length")) > 32 * 1024 * 1024) throw new Error("HTML_TOO_LARGE");
    html = await response.text();
  } catch (error) {
    if (error.message === "HTML_TOO_LARGE") throw new Error("豆包分享文档过大，无法在本次导出中处理。");
    if (error.name === "TimeoutError" || error.name === "AbortError") throw new Error("读取豆包分享文档超时，请稍后重试。");
    throw new Error(`无法读取豆包分享文档${/^HTTP \d+$/.test(error.message) ? `（${error.message}）` : ""}。请检查网络及链接是否仍可公开访问。`);
  }
  if (new TextEncoder().encode(html).byteLength > 32 * 1024 * 1024) throw new Error("豆包分享文档过大，无法在本次导出中处理。");
  return extractDoubaoShare(html, verified);
}
