(() => {
  const adapters = [perplexityRenamer];
  const dialogSelector = '[role="dialog"], [role="alertdialog"], dialog';
  const contextLimit = 4000;
  const editors = new Map();
  let pendingTarget;
  let frame;

  function openingTranscript(messages) {
    if (messages[0]?.role !== 'user' || typeof messages[0].text !== 'string' || !messages[0].text.trim()) {
      throw new Error('无法读取本会话的第一条消息。');
    }
    let transcript = '';
    for (const { role, text } of messages) {
      if (typeof text !== 'string' || !text.trim()) continue;
      const prefix = (transcript ? '\n\n' : '') + (role === 'user' ? '用户：' : '助手：');
      const remaining = contextLimit - transcript.length - prefix.length;
      if (remaining <= 0) break;
      transcript += prefix + text.trim().slice(0, remaining).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
    }
    return transcript;
  }

  function isOpen(dialog) {
    return dialog.isConnected && dialog.getClientRects().length > 0 &&
      !dialog.matches('[hidden], [aria-hidden="true"], [data-state="closed"]');
  }

  async function generate(editor) {
    const { adapter, dialog, input, button, status, threadId, pathname } = editor;
    if (button.hasAttribute('aria-busy') || !isOpen(dialog) || location.pathname !== pathname) return;
    if (!threadId) {
      status.textContent = '请打开要重命名的会话，再使用 AI 生成。';
      return;
    }
    const original = input.value;
    let edited = false;
    const trackEdit = () => { edited = true; };
    const current = () => editors.get(dialog) === editor && isOpen(dialog) &&
      dialog.contains(input) && location.pathname === pathname && !input.disabled && !input.readOnly;
    input.addEventListener('input', trackEdit, { once: true });
    button.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
    status.textContent = '正在生成标题…';
    try {
      const transcript = openingTranscript(await adapter.readOpeningMessages(threadId));
      if (!current()) return;
      const result = await chrome.runtime.sendMessage({ type: 'generate-title', transcript });
      if (!current()) return;
      if (edited || input.value !== original) {
        status.textContent = '已保留你编辑的标题。';
        return;
      }
      if (!result?.title) throw new Error(result?.error || '扩展未返回标题，请刷新页面后重试。');
      adapter.fillTitle(input, result.title);
      status.textContent = '标题已填入。';
      if (document.activeElement === button) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(input.value.length, input.value.length);
      }
    } catch (error) {
      if (current()) status.textContent = error.message;
    } finally {
      input.removeEventListener('input', trackEdit);
      button.removeAttribute('aria-busy');
      button.removeAttribute('aria-disabled');
      if (!current()) status.textContent = '';
    }
  }

  function mount(dialog, input, adapter) {
    const parent = input.parentElement;
    const pathname = location.pathname;
    const target = pendingTarget;
    pendingTarget = undefined;
    const threadId = target && target.adapter === adapter && target.pathname === pathname &&
      performance.now() - target.time < 10000 ? target.threadId : adapter.getThreadId();

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-conversation-rename-generate';
    button.title = 'AI 生成';
    button.setAttribute('aria-label', 'AI 生成');
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const sparkles = document.createElementNS(ns, 'path');
    sparkles.setAttribute('d', 'M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8L10 3ZM19 12v7m-3.5-3.5h7M16 2v4m-2-2h4');
    icon.append(sparkles);
    button.append(icon);

    const status = document.createElement('p');
    status.className = 'ai-conversation-rename-status';
    status.setAttribute('role', 'status');
    const editor = { adapter, dialog, input, button, status, parent, threadId, pathname };
    button.addEventListener('click', event => {
      if (event.isTrusted) void generate(editor);
    });
    parent.classList.add('ai-conversation-rename-field');
    input.classList.add('ai-conversation-rename-input');
    input.after(button);
    dialog.append(status);
    editors.set(dialog, editor);
  }

  document.addEventListener('click', event => {
    for (const adapter of adapters) {
      const threadId = adapter.findRenameTarget(event);
      if (threadId === undefined) continue;
      pendingTarget = { adapter, threadId, pathname: location.pathname, time: performance.now() };
      scheduleScan();
      break;
    }
  }, true);

  function scan() {
    frame = undefined;
    for (const [dialog, editor] of editors) {
      if (isOpen(dialog) && dialog.contains(editor.input) && editor.input.parentElement === editor.parent &&
        editor.button.parentElement === editor.parent) continue;
      editors.delete(dialog);
      editor.parent.classList.remove('ai-conversation-rename-field');
      editor.input.classList.remove('ai-conversation-rename-input');
      editor.button.remove();
      editor.status.remove();
    }
    for (const dialog of document.querySelectorAll(dialogSelector)) {
      if (editors.has(dialog) || !isOpen(dialog)) continue;
      for (const adapter of adapters) {
        const input = adapter.findRenameInput(dialog);
        if (!input || input.closest(dialogSelector) !== dialog) continue;
        mount(dialog, input, adapter);
        break;
      }
    }
  }

  function scheduleScan() {
    frame ??= requestAnimationFrame(scan);
  }

  new MutationObserver(records => {
    if ([...editors.keys()].some(dialog => !dialog.isConnected) || records.some(record =>
      record.target.closest?.(dialogSelector) || [...record.addedNodes].some(node =>
        node instanceof Element && (node.matches(dialogSelector) || node.querySelector(dialogSelector)),
      ),
    )) scheduleScan();
  }).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden', 'aria-hidden', 'data-state'],
  });
  scheduleScan();
})();
