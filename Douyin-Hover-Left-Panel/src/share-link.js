(() => {
  'use strict';

  const shareGuide = /复制(?:此|该)(?:链接|口令)|打开\s*(?:抖音|dou\s*音)[\s，,]*(?:搜索|(?:直接)?观看|看看)/i;
  const shortLink = /https:\/\/v\.douyin\.com\/[a-z0-9_-]+\/(?![\w/%-])/i;

  // MAIN 环境通过共享 DOM 读取隔离环境同步的设置。
  function shouldCleanShareLink() {
    return !document.documentElement?.hasAttribute('data-dhlp-native-share');
  }

  function cleanShareText(text) {
    if (typeof text !== 'string' || !shareGuide.test(text)) return text;
    return shortLink.exec(text)?.[0] ?? text;
  }

  const clipboard = navigator.clipboard;
  if (clipboard?.writeText) {
    const writeText = clipboard.writeText;
    clipboard.writeText = function (text) {
      if (!arguments.length || !shouldCleanShareLink()) return writeText.apply(this, arguments);
      return writeText.call(this, cleanShareText(text));
    };
  }

  if (clipboard?.write && typeof ClipboardItem === 'function') {
    const write = clipboard.write;
    clipboard.write = async function (items) {
      // Chromium 一次写入一个 ClipboardItem，分享文本在其 text/plain 表示中。
      if (!shouldCleanShareLink() || this !== clipboard || !Array.isArray(items) || items.length !== 1) {
        return write.apply(this, arguments);
      }
      const [item] = items;
      if (!(item instanceof ClipboardItem) || !item.types.includes('text/plain')) {
        return write.call(this, items);
      }

      let text;
      try {
        const blob = await item.getType('text/plain');
        text = await blob.text();
      } catch {
        return write.call(this, items);
      }
      const link = cleanShareText(text);
      if (link === text || !shouldCleanShareLink()) return write.call(this, items);

      const cleanItem = new ClipboardItem({ 'text/plain': new Blob([link], { type: 'text/plain' }) });
      return write.call(this, [cleanItem]);
    };
  }

  // 给当前事件的剪贴板数据装上拦截，再让网页的复制处理器照常执行。
  window.addEventListener('copy', (event) => {
    if (!shouldCleanShareLink()) return;
    const data = event.clipboardData;
    if (!data) return;

    const setData = data.setData;
    let cleaned = false;

    // 有些网页处理器会停止传播，选区回退须在捕获阶段完成。
    if (!event.defaultPrevented) {
      const field = document.activeElement;
      const text = typeof field?.selectionStart === 'number'
        ? field.value.slice(field.selectionStart, field.selectionEnd)
        : window.getSelection()?.toString() ?? '';
      const link = cleanShareText(text);
      if (link !== text) {
        data.clearData();
        setData.call(data, 'text/plain', link);
        event.preventDefault();
        cleaned = true;
      }
    }

    data.setData = function (format, text) {
      if (arguments.length >= 2 && typeof format === 'string') {
        const type = format.toLowerCase();
        if (type === 'text/plain' || type === 'text') {
          const link = cleanShareText(text);
          cleaned = typeof text === 'string' && link !== text;
          if (cleaned) data.clearData('text/html');
          return setData.call(this, format, link);
        }
        if (cleaned && type === 'text/html') return;
      }
      return setData.apply(this, arguments);
    };
  }, true);
})();
