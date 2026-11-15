(() => {
  const KEY = "__aiContextExporterV1";
  if (globalThis[KEY]) { globalThis[KEY].sync(); return; }
  let enabled = false, host = null, root = null, panel = null, status = null, detail = null;
  let busy = false, lastUrl = location.href, disposed = false;
  let thinking, tools, download, fab, badge;

  function currentSource() {
    for (const route of Object.values(globalThis.AIContextProviderRoutes ?? {})) {
      const source = route.parseUrl(location.href);
      if (source) return source;
    }
    return null;
  }
  function shareKey() { return currentSource()?.shareUrl ?? null; }
  function element(tag, text, attributes = {}) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }
  function icon(name) {
    const paths = {
      file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z", "M14 2v6h6M8 13h8M8 17h5"],
      download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5M12 15V3"],
      close: ["M18 6 6 18M6 6l12 12"],
      lock: ["M7 10h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z", "M8 10V7a4 4 0 0 1 8 0v3"],
      loader: ["M12 3a9 9 0 1 1-9 9"]
    };
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: name === "loader" ? "icon spin" : "icon" })) svg.setAttribute(key, value);
    for (const d of paths[name]) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }
  function downloadLabel(loading = false) {
    download.replaceChildren(icon(loading ? "loader" : "download"), document.createTextNode(loading ? "正在读取分享内容…" : "导出并下载"));
    download.setAttribute("aria-busy", String(loading));
  }
  function checkbox(text, description) {
    const label = element("label", undefined, { class: "option" });
    const input = element("input", undefined, { type: "checkbox" });
    const copy = element("span");
    copy.append(element("strong", text), element("small", description));
    label.append(input, copy);
    return { label, input };
  }
  function togglePanel(open = panel.hidden) {
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    if (open) panel.querySelector("button.close").focus();
    else fab.focus();
  }
  function mount() {
    if (host?.isConnected) return;
    host = element("div", undefined, { "data-ai-context-exporter": "" });
    host.style.cssText = "all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647;color-scheme:light dark";
    root = host.attachShadow({ mode: "closed" });
    const style = element("style", `
      :host{--background:#fff;--foreground:#18181b;--muted:#f4f4f5;--muted-foreground:#71717a;--border:#e4e4e7;--primary:#18181b;--primary-foreground:#fafafa;--primary-hover:#27272a;--ring:#a1a1aa;--destructive:#b91c1c}
      *{box-sizing:border-box} [hidden]{display:none!important} button,input{font:inherit} button{cursor:pointer}
      .panel,.fab{font:13px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:normal}
      button:focus-visible,input:focus-visible{outline:2px solid var(--ring);outline-offset:3px}
      .icon{display:block;width:16px;height:16px;flex-shrink:0}
      .fab{display:flex;align-items:center;justify-content:center;gap:8px;margin-left:auto;border:1px solid transparent;background:var(--primary);color:var(--primary-foreground);height:42px;padding:0 16px;border-radius:8px;box-shadow:0 2px 8px #00000012;font-weight:500}
      .fab:hover,.download:hover{background:var(--primary-hover)}
      .panel{width:min(368px,calc(100vw - 40px));max-height:calc(100dvh - 100px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;margin-bottom:10px;border:1px solid var(--border);border-radius:12px;background:var(--background);color:var(--foreground);box-shadow:0 4px 6px -1px #00000006,0 16px 36px -8px #0000001a;padding:20px;text-align:left}
      header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px} h2{margin:0;font-size:16px;font-weight:600;line-height:1.5;letter-spacing:-.3px} header p{margin:5px 0 0;color:var(--muted-foreground);font-size:11px;line-height:1.7}
      .close{display:grid;place-items:center;flex-shrink:0;width:26px;height:26px;margin:-3px -5px 0 0;padding:0;border:0;background:transparent;color:var(--muted-foreground);border-radius:5px}.close:hover{background:var(--muted);color:var(--foreground)}
      .badge{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--border);color:var(--muted-foreground);border-radius:5px;padding:1px 7px;font-size:10px;font-weight:500;margin:14px 0 0}
      .options-title{display:block;font-size:12px;font-weight:500;margin:0 0 8px}
      .options{padding:18px 0 4px}.options-title{margin-bottom:14px}.option{display:flex;align-items:flex-start;gap:10px;margin:0 0 15px;cursor:pointer}
      .option input{appearance:none;position:relative;flex-shrink:0;width:15px;height:15px;border:1px solid var(--ring);border-radius:4px;background:var(--background);margin:3px 0 0;cursor:pointer;box-shadow:0 1px 2px #00000005}
      .option input:checked{background:var(--primary);border-color:var(--primary)}.option input:checked::after{content:"";position:absolute;left:4px;top:1px;width:4px;height:8px;border:solid var(--primary-foreground);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
      .option strong{display:block;font-size:12px;font-weight:500;line-height:1.6}.option small{display:block;font-size:11px;color:var(--muted-foreground);line-height:1.6;margin-top:3px}.option:has(input:disabled){opacity:.45;cursor:default}.option input:disabled{cursor:default}
      .actions{border-top:1px solid var(--border);padding-top:16px}.download{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:38px;border:1px solid transparent;border-radius:6px;background:var(--primary);color:var(--primary-foreground);padding:0 12px;font-size:12px;font-weight:500;box-shadow:0 1px 2px #0000000d}button:disabled{cursor:wait;opacity:.6}
      .status{font-size:11px;color:var(--muted-foreground);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;padding:10px 12px;border-radius:6px;background:var(--muted);margin:12px 0 0}.status[data-error="true"]{color:var(--destructive)}
      .detail{font-size:11px;color:var(--muted-foreground);white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7;margin-top:10px;max-height:150px;overflow:auto}.detail:empty{display:none}.note{display:flex;align-items:center;justify-content:center;gap:6px;margin:14px 0 0;color:var(--muted-foreground);font-size:10px}.note .icon{width:12px;height:12px}
      @media(prefers-color-scheme:dark){:host{--background:#09090b;--foreground:#fafafa;--muted:#18181b;--muted-foreground:#a1a1aa;--border:#27272a;--primary:#fafafa;--primary-foreground:#18181b;--primary-hover:#e4e4e7;--ring:#71717a;--destructive:#f87171}.panel{box-shadow:0 12px 40px #00000040}}
      @media(max-width:480px){.panel{padding:18px}} @media(prefers-reduced-motion:no-preference){button,input{transition:background-color .15s,border-color .15s}.spin{animation:context-spin 1s linear infinite}@keyframes context-spin{to{transform:rotate(360deg)}}}
    `);
    panel = element("section", undefined, { class: "panel", "aria-label": "导出当前分享对话" });
    panel.hidden = true;
    const header = element("header"), title = element("div");
    title.append(element("h2", "导出对话"), element("p", "将当前分享保存为 Markdown（.md）文件。"));
    const close = element("button", undefined, { class: "close", type: "button", "aria-label": "关闭导出面板" });
    close.append(icon("close"));
    close.addEventListener("click", () => togglePanel(false));
    header.append(title, close);
    thinking = checkbox("包含思考内容", "仅包含分享数据中已提供的思考文本。");
    tools = checkbox("包含工具调用与结果", "需要还原执行过程时开启，内容可能较长。");
    const options = element("div", undefined, { class: "options" });
    options.append(element("p", "包含内容", { class: "options-title" }), thinking.label, tools.label);
    download = element("button", undefined, { class: "download", type: "button" });
    downloadLabel();
    download.addEventListener("click", runExport);
    status = element("p", "默认保留完整正文、附件与引用，省略思考及工具记录。", { class: "status", role: "status", "aria-live": "polite" });
    detail = element("div", "", { class: "detail" });
    const note = element("p", undefined, { class: "note" });
    note.append(icon("lock"), document.createTextNode("仅导出已分享内容 · 文件在本地生成"));
    const actions = element("div", undefined, { class: "actions" });
    actions.append(download, status, detail, note);
    badge = element("span", `${currentSource()?.platform ?? "AI"} · 分享快照`, { class: "badge" });
    panel.append(header, badge, options, actions);
    fab = element("button", undefined, { class: "fab", type: "button", "aria-expanded": "false", "aria-label": "导出对话" });
    fab.append(icon("file"), document.createTextNode("导出对话"));
    fab.addEventListener("click", () => togglePanel());
    root.append(style, panel, fab);
    root.addEventListener("keydown", event => { if (event.key === "Escape" && !panel.hidden) togglePanel(false); });
    document.documentElement.append(host);
  }
  async function runExport() {
    if (busy) return;
    const startKey = shareKey(), startUrl = location.href;
    if (!startKey) return;
    busy = true;
    const controls = [thinking.input, tools.input, download];
    controls.forEach(control => { control.disabled = true; });
    downloadLabel(true);
    status.dataset.error = "false";
    status.textContent = "正在读取分享数据，请稍候。";
    detail.textContent = "";
    try {
      const result = await chrome.runtime.sendMessage({
        type: "CONTEXT_EXPORT", url: startUrl,
        options: { includeThinking: thinking.input.checked, includeTools: tools.input.checked }
      });
      if (!result?.ok) throw new Error(result?.error || "未收到扩展响应，请刷新页面后重试。");
      if (!enabled || shareKey() !== startKey || disposed) throw new Error("页面或启用状态已变化，已取消本次下载，请重新导出。");
      const blob = new Blob([result.text], { type: `${result.mime};charset=utf-8` });
      const url = URL.createObjectURL(blob), anchor = element("a", undefined, { href: url, download: result.filename });
      root.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status.textContent = `已发起下载 · ${result.summary.turns} 轮 / ${result.summary.messages} 条消息\n${result.filename}`;
      detail.textContent = `选择模型：${result.summary.models.join("、") || "未提供"}\n内部标识：${result.summary.internalModels.join("、") || "未提供"}\n消息时间：${result.summary.firstAt || "未提供"} 至 ${result.summary.lastAt || "未提供"}\n${result.summary.warnings.join("\n")}`;
    } catch (error) {
      status.dataset.error = "true";
      status.textContent = error.message?.includes("Extension context invalidated") ? "扩展已重新加载，请刷新分享页。" : error.message;
    } finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
      downloadLabel();
    }
  }
  function refresh() {
    const changed = lastUrl !== location.href;
    lastUrl = location.href;
    if (!enabled || !shareKey()) { host?.remove(); return; }
    mount();
    badge.textContent = `${currentSource().platform} · 分享快照`;
    if (changed && !busy) { status.textContent = "分享页面已切换，可重新导出当前对话。"; status.dataset.error = "false"; detail.textContent = ""; }
  }
  async function sync() {
    try { enabled = (await chrome.storage.local.get("enabled")).enabled === true; refresh(); }
    catch { dispose(); }
  }
  function onStorage(changes, area) { if (area === "local" && changes.enabled) { enabled = changes.enabled.newValue === true; refresh(); } }
  function onMessage(message, _sender, respond) { if (message?.type === "CONTEXT_SYNC") { sync(); respond({ ok: true }); } }
  const timer = setInterval(() => { if (!chrome.runtime?.id) { dispose(); return; } refresh(); }, 1000);
  function dispose() {
    disposed = true;
    clearInterval(timer); host?.remove();
    chrome.storage.onChanged.removeListener(onStorage);
    chrome.runtime.onMessage.removeListener(onMessage);
    delete globalThis[KEY];
  }
  globalThis[KEY] = { sync };
  chrome.storage.onChanged.addListener(onStorage);
  chrome.runtime.onMessage.addListener(onMessage);
  sync();
})();
