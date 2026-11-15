// Parse data only. No DOM, eval, Function, script execution or page-global access.
export function decodeHtmlAttribute(value) {
  const named = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">", nbsp: "\u00a0" };
  return value.replace(/&(#x[\da-f]+|#\d+|quot|apos|amp|lt|gt|nbsp);/gi, (entity, name) => {
    if (name[0] !== "#") return named[name.toLowerCase()] ?? entity;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  });
}

function attributes(tag) {
  const result = {};
  const pattern = /([^\s=<>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(pattern)) result[match[1].toLowerCase()] = decodeHtmlAttribute(match[2] ?? match[3] ?? match[4]);
  return result;
}
function decode(value) {
  let result = value;
  for (let i = 0; i < 3 && typeof result === "string"; i++) result = JSON.parse(result);
  return result;
}

export function extractDoubaoShare(html, source) {
  const payloads = [];
  let loaderBlockCount = 0, malformed = 0;
  // Quoted attribute values may contain >. Read every flush block, not just the first.
  const scriptTags = /<script\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  for (const match of html.matchAll(scriptTags)) {
    const attrs = attributes(match[0]);
    const knownLoader = attrs["data-fn-name"] === "mergeLoaderData";
    const loaderFallback = attrs["data-script-src"] === "modern-run-window-fn" && attrs["data-fn-args"]?.includes("share_info");
    if (!knownLoader && !loaderFallback) continue;
    loaderBlockCount++;
    if (!attrs["data-fn-args"]) continue;
    let args;
    try { args = decode(attrs["data-fn-args"]); }
    catch { malformed++; continue; }
    if (!Array.isArray(args) || !Array.isArray(args[1])) continue;
    // Only the thread page's shareInfo loader is relevant; layout tails are empty.
    const threadRoute = typeof args[0] === "string" && /thread.*\/page$/.test(args[0]);
    for (const entry of args[1]) {
      if (!threadRoute && entry?.key !== "shareInfo") continue;
      for (const value of Array.isArray(entry?.routerDataFnArgs) ? entry.routerDataFnArgs : []) {
        try {
          const inner = decode(value);
          if (inner?.data?.share_info) payloads.push(inner);
        } catch { malformed++; }
      }
    }
  }
  if (!payloads.length) throw new Error("豆包分享文档中未找到可读取的分享数据，页面可能失效、需要登录或加载结构已改变。请确认链接可以公开打开。");
  if (malformed) throw new Error("部分豆包分享加载块无法解析，已停止导出以避免遗漏。请重新打开分享页后重试。");
  for (const payload of payloads) {
    const info = payload.data.share_info;
    if (info.share_id !== source.shareId) throw new Error("豆包文档中的分享 ID 与当前链接不一致，已停止导出。");
    if (Number(info.share_status) !== 2) throw new Error(`豆包分享不可用（状态 ${String(info.share_status ?? "未提供")}），请检查分享是否已失效。`);
    if (!Array.isArray(payload.data.message_snapshot?.message_list)) throw new Error("豆包分享结构已变化：缺少 message_snapshot.message_list。");
  }
  const byId = new Map(), messages = [], threadSnapshots = [];
  for (const payload of payloads) {
    for (const message of payload.data.message_snapshot.message_list) {
      // Later streaming snapshots replace earlier versions at the same position.
      const key = typeof message?.message_id === "string" && message.message_id ? message.message_id : null;
      if (key && byId.has(key)) messages[byId.get(key)] = message;
      else { if (key) byId.set(key, messages.length); messages.push(message); }
    }
    const threads = payload.data.message_snapshot.thread_message_list;
    if (threads && typeof threads === "object" && Object.keys(threads).length) threadSnapshots.push(threads);
  }
  if (!messages.length) throw new Error("此豆包分享没有可导出的消息。");
  return {
    extraction: { method: "html_mergeLoaderData", documentUrl: source.shareUrl, loaderBlockCount, decodedPayloadCount: payloads.length },
    data: { share_info: payloads.at(-1).data.share_info, message_snapshot: { message_list: messages } },
    // Original decoded loader objects, not the HTML and never executable script bodies.
    loaderPayloads: payloads,
    threadSnapshots
  };
}
