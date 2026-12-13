import { resolveProvider } from "./providers/index.js";
import { exportMarkdown, buildFilename, normalizeOptions } from "./core/export.js";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "CONTEXT_EXPORT") return;
  exportConversation(message, sender).then(
    result => sendResponse({ ok: true, ...result }),
    error => sendResponse({ ok: false, error: error.message || "导出失败，请稍后重试。" })
  );
  return true;
});

async function exportConversation(message, sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab?.id || sender.frameId !== 0) throw new Error("无效的导出请求来源。");
  const { enabled } = await chrome.storage.local.get("enabled");
  if (!enabled) throw new Error("请先点击扩展图标启用导出。");
  const tab = await chrome.tabs.get(sender.tab.id);
  const current = resolveProvider(tab.url), requested = resolveProvider(message.url), from = resolveProvider(sender.url);
  // Resolve all endpoints inside provider code. Never accept an arbitrary fetch URL.
  if (!current || !requested || !from || current.source.shareUrl !== requested.source.shareUrl || current.source.shareUrl !== from.source.shareUrl) {
    throw new Error("页面已切换或链接不受支持，请在 AgentMore、豆包、DeepSeek、Grok 或 Gemini 分享页重新导出。");
  }
  const raw = await current.provider.fetch(current.source);
  const document = current.provider.normalize(raw, current.source);
  const options = normalizeOptions(message.options);
  const text = exportMarkdown(document, options);
  // Chrome runtime messaging has a 64 MiB limit; leave room for JSON escaping.
  if (new TextEncoder().encode(JSON.stringify(text)).byteLength > 48 * 1024 * 1024) throw new Error("导出内容过大，请关闭工具或思考内容后重试。");
  return {
    text, filename: buildFilename(document), mime: "text/markdown",
    summary: {
      turns: document.conversation.turnCount, messages: document.conversation.messageCount,
      models: document.conversation.selectedModels, internalModels: document.conversation.internalModels,
      firstAt: document.conversation.firstSharedMessageAt, lastAt: document.conversation.lastSharedMessageAt,
      warnings: document.warnings
    }
  };
}
