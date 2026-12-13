import { resolveSource, isSupportedOrigin, contentFiles } from "./src/providers/catalog.js";

const toggle = document.querySelector("#enabled");
const status = document.querySelector("#status");
let currentTab;
function showStatus(text, error = false) { status.textContent = text; status.dataset.error = String(error); }
function describe() {
  if (!toggle.checked) return "尚未启用。启用后，在分享页点击右下角按钮导出。";
  const source = resolveSource(currentTab?.url);
  if (source) return `已启用。当前${source.platform}分享页右下角已显示「导出对话」。`;
  if (currentTab?.url?.startsWith("https://agentmore.chatglm.cn/shareDetail/")) return "已启用。此链接暂不支持，请使用包含 share_conversation_id 的单聊分享链接。";
  if (currentTab?.url?.startsWith("https://www.doubao.com/")) return "已启用。请打开豆包 /thread/<分享ID> 链接。";
  if (currentTab?.url?.startsWith("https://chat.deepseek.com/")) return "已启用。请打开 DeepSeek /share/<分享ID> 链接。";
  if (currentTab?.url?.startsWith("https://grok.com/")) return "已启用。请打开 Grok /share/<分享ID> 链接。";
  if (currentTab?.url?.startsWith("https://gemini.google.com/share/d/")) return "已启用。Google Drive 方式分享的 Gemini 链接暂不支持，请使用公开分享链接（/share/<分享ID>）。";
  if (currentTab?.url?.startsWith("https://gemini.google.com/share/continue/")) return "已启用。当前为继续对话页，请打开原始 Gemini /share/<分享ID> 分享链接。";
  if (currentTab?.url?.startsWith("https://gemini.google.com/")) return "已启用。请打开 Gemini /share/<分享ID> 链接（share.gemini.google 短链会自动跳转）。";
  return "已启用。请打开 AgentMore、豆包、DeepSeek、Grok 或 Gemini 的分享链接。";
}
async function notifyTab() {
  if (!currentTab?.id || !isSupportedOrigin(currentTab.url)) return;
  try { await chrome.tabs.sendMessage(currentTab.id, { type: "CONTEXT_SYNC" }); }
  catch {
    // Also supports a tab opened before the extension was installed/reloaded.
    await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: contentFiles });
  }
}
toggle.addEventListener("change", async () => {
  toggle.disabled = true;
  try {
    await chrome.storage.local.set({ enabled: toggle.checked });
    await notifyTab();
    showStatus(describe());
  } catch { showStatus("设置已保存，但当前页面未能连接。请刷新分享页重试。", true); }
  finally { toggle.disabled = false; }
});
try {
  const [{ enabled }, tabs] = await Promise.all([chrome.storage.local.get("enabled"), chrome.tabs.query({ active: true, currentWindow: true })]);
  currentTab = tabs[0];
  toggle.checked = enabled === true;
  if (toggle.checked) await notifyTab();
  showStatus(describe());
} catch { showStatus("无法读取当前页面状态，请刷新页面后重试。", true); }
