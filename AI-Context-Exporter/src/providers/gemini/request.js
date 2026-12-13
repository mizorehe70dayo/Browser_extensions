import "./route.js";
import { extractGeminiShare } from "./extract.js";

export const parseShareUrl = globalThis.AIContextProviderRoutes.gemini.parseUrl;

export function buildBatchExecuteBody(shareId) {
  const innerArgs = JSON.stringify([null, shareId, [4]]);
  const envelope = JSON.stringify([[["ujx1Bf", innerArgs, null, "generic"]]]);
  return `f.req=${encodeURIComponent(envelope)}`;
}

export async function fetchSharedConversation(source, fetcher = fetch) {
  const verified = parseShareUrl(source.shareUrl);
  if (!verified || verified.shareId !== source.shareId) {
    throw new Error("Gemini 分享链接无效，请使用 https://gemini.google.com/share/<分享ID>。");
  }

  let response, rawText;
  try {
    response = await fetcher(verified.endpoint, {
      method: "POST",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        "X-Same-Domain": "1"
      },
      body: buildBatchExecuteBody(verified.shareId),
      signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    throw new Error(error.name === "TimeoutError" || error.name === "AbortError"
      ? "Gemini 分享请求超时，请稍后重试。"
      : "无法连接 Gemini 分享接口，请检查网络及分享链接。");
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Gemini 分享接口返回 HTTP ${response.status}，可能无权公开访问或触发了访问验证。`);
    }
    if (response.status === 404) {
      throw new Error("Gemini 分享接口返回 HTTP 404，该分享链接可能已失效或接口路径已变更。");
    }
    if (response.status === 429) {
      throw new Error("Gemini 分享接口返回 HTTP 429（请求过于频繁），请稍后重试。");
    }
    throw new Error(`Gemini 分享接口返回 HTTP ${response.status}，请确认链接可公开访问后重试。`);
  }

  if (Number(response.headers?.get?.("content-length")) > 32 * 1024 * 1024) {
    throw new Error("Gemini 分享数据过大，无法在本次导出中处理。");
  }
  try { rawText = await response.text(); }
  catch { throw new Error("读取 Gemini 分享响应失败，请稍后重试。"); }
  if (new TextEncoder().encode(rawText).byteLength > 32 * 1024 * 1024) {
    throw new Error("Gemini 分享数据过大，无法在本次导出中处理。");
  }

  return extractGeminiShare(rawText, verified);
}
