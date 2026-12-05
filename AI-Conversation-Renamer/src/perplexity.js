const perplexityRenamer = (() => {
  const renameLabel = /^(?:rename(?:\s+(?:thread|session|conversation))?|重命名(?:会话|對話|對談|對話串|對話執行緒)?|重新命名(?:會話|對話|對話串)?)$/iu;
  const optionsLabel = /^(?:(?:thread|session|conversation)\s+options|会话选项|對話選項|會話選項)$/iu;
  const renameInput = '[data-test-id="thread-rename-input"], [data-testid="thread-rename-input"]';

  function getThreadId(pathname = location.pathname) {
    return /^\/(?:search|session)\/([\w-]+)\/?$/u.exec(pathname)?.[1];
  }

  function findRenameTarget(event) {
    const item = event.target.closest?.('[role="menuitem"]');
    if (!item || !renameLabel.test((item.getAttribute('aria-label') || item.textContent).trim())) return;
    const menu = item.closest('[role="menu"][id]');
    if (!menu) return null;
    const trigger = document.querySelector('[aria-haspopup="menu"][aria-controls="' + CSS.escape(menu.id) + '"]');
    if (!trigger) return null;
    const label = trigger.getAttribute('aria-label') || trigger.getAttribute('title') || '';
    if (optionsLabel.test(label.trim())) return getThreadId() ?? null;

    // A sidebar menu can target a different conversation from the one on screen.
    let row = trigger;
    for (let depth = 0; depth < 5 && row && !row.matches('nav, aside, header, main, body'); depth++, row = row.parentElement) {
      const links = row.matches('a[href]') ? [row] : row.querySelectorAll('a[href]');
      const ids = new Set();
      for (const link of links) {
        const id = link.origin === location.origin && getThreadId(link.pathname);
        if (id) ids.add(id);
      }
      if (ids.size) return ids.size === 1 ? ids.values().next().value : null;
    }
    return null;
  }

  function findRenameInput(dialog) {
    for (const input of dialog.querySelectorAll(renameInput)) {
      if ((input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement && input.type === 'text') &&
        !input.disabled && !input.readOnly && input.getClientRects().length) return input;
    }
  }

  async function readThread(threadId) {
    const response = await fetch('/rest/thread/' + encodeURIComponent(threadId) + '?limit=1&from_first=true', {
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('Perplexity 会话读取失败。');
    return await response.json();
  }

  function finalAnswer(entry) {
    try {
      const steps = JSON.parse(entry.text);
      const final = steps.findLast(step => step.step_type === 'FINAL');
      return JSON.parse(final?.content?.answer)?.answer;
    } catch {
      return '';
    }
  }

  async function readOpeningMessages(threadId) {
    const first = threadId === getThreadId() ? document.querySelector('[data-workflow-entry="0"]') : null;
    const bubble = first?.querySelector('[data-message-bubble="right"]');
    let question = (bubble?.querySelector('[data-renderer]') || bubble)?.textContent;
    let answer = first?.parentElement?.parentElement?.nextElementSibling
      ?.querySelector('[data-workflow-final-text] .prose')?.innerText;
    if (!question?.trim()) {
      const thread = await readThread(threadId);
      const entry = thread.entries?.[0];
      question = entry?.query_str;
      answer = entry && finalAnswer(entry);
    }
    return [{ role: 'user', text: question }, { role: 'assistant', text: answer }];
  }

  function fillTitle(input, title) {
    if (input.value === title) return;
    if (input.maxLength >= 0) title = title.slice(0, input.maxLength).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
    if (!title) throw new Error('原生表单无法接受生成的标题。');
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setValue = Object.getOwnPropertyDescriptor(prototype, 'value').set;
    setValue.call(input, title);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  return { getThreadId, findRenameTarget, findRenameInput, readOpeningMessages, fillTitle };
})();
