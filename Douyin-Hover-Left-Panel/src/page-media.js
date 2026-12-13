(function () {
  'use strict';

  const MediaApi = globalThis.DouyinMedia;
  if (!MediaApi) return;

  const MAX_CACHE_SIZE = 600;
  const cache = new Map();
  const parsedScripts = new WeakSet();

  function scoreRichness(item) {
    if (!item) return 0;
    let score = 0;
    score += (item.images?.length || 0) * 10;
    score += (item.videoStreams?.length || 0) * 5;
    if (item.videoStreams?.some((s) => s.bitRate > 0)) score += 30;
    if (item.author) score += 5;
    if (item.title) score += 5;
    return score;
  }

  function rememberAwemes(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    for (const item of items) {
      if (!item || !item.awemeId) continue;
      const existing = cache.get(item.awemeId);
      if (existing && scoreRichness(existing) > scoreRichness(item)) {
        continue;
      }
      cache.delete(item.awemeId);
      cache.set(item.awemeId, item);
    }
    while (cache.size > MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }

  function scanInitialData() {
    // 1. Check inline SSR script payloads (RENDER_DATA, application/json, etc.)
    const scripts = document.querySelectorAll('script#RENDER_DATA, script[type="application/json"]');
    for (const script of scripts) {
      if (parsedScripts.has(script) || !script.textContent) continue;
      parsedScripts.add(script);
      rememberAwemes(MediaApi.parsePayload(script.textContent));
    }

    // 2. Check known global SSR state objects if exposed
    for (const key of ['_ROUTER_DATA', '__INITIAL_STATE__']) {
      try {
        const obj = window[key];
        if (obj && typeof obj === 'object') {
          rememberAwemes(MediaApi.collectAwemes(obj));
        }
      } catch {
        // ignore read errors
      }
    }
  }

  function isDouyinApiUrl(input) {
    try {
      const rawUrl = typeof input === 'string' ? input : input?.url || '';
      if (!rawUrl) return false;
      const url = new URL(rawUrl, location.href);
      const isDouyinHost =
        url.origin === location.origin || /(^|\.)douyin\.com$/i.test(url.hostname);
      if (!isDouyinHost) return false;
      return /\/(aweme|web\/api)\/v\d+\/web\/|\/aweme\/v\d+\//i.test(url.pathname);
    } catch {
      return false;
    }
  }

  // Passive read-only hook on fetch (never modifies request or response)
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function (...args) {
      const promise = originalFetch.apply(this, args);
      if (isDouyinApiUrl(args[0])) {
        promise
          .then((response) => {
            if (!response || !response.ok) return;
            return response
              .clone()
              .text()
              .then((text) => rememberAwemes(MediaApi.parsePayload(text)));
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Passive read-only hook on XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const xhrUrls = new WeakMap();

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    xhrUrls.set(this, url);
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = xhrUrls.get(this);
    if (isDouyinApiUrl(url)) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            if (this.responseType === 'json' && this.response) {
              rememberAwemes(MediaApi.collectAwemes(this.response));
            } else if (!this.responseType || this.responseType === 'text') {
              rememberAwemes(MediaApi.parsePayload(this.responseText));
            }
          } catch {
            // Never interfere with Douyin network handlers
          }
        },
        { once: true }
      );
    }
    return originalSend.apply(this, args);
  };

  function findByMetadataFallback(query) {
    const wantAuthor = String(query?.author || '')
      .trim()
      .replace(/^@+/, '')
      .toLowerCase();
    const wantTitle = String(query?.title || '').trim().slice(0, 32).toLowerCase();
    const wantSrc = String(query?.videoSrc || '').trim();

    if (!wantAuthor && !wantTitle && !wantSrc) return null;

    const entries = Array.from(cache.values()).reverse();

    if (wantSrc && /^https?:\/\//i.test(wantSrc)) {
      for (const item of entries) {
        if (
          item.videoStreams?.some((s) =>
            s.urls?.some((u) => u === wantSrc || u.split('?')[0] === wantSrc.split('?')[0])
          )
        ) {
          return item;
        }
      }
    }

    let best = null;
    let bestScore = 0;
    for (const item of entries) {
      let score = 0;
      const itemAuthor = String(item.author || '').toLowerCase();
      const itemTitle = String(item.title || '').toLowerCase();
      if (wantAuthor && itemAuthor && (itemAuthor === wantAuthor || itemAuthor.includes(wantAuthor))) {
        score += 3;
      }
      if (wantTitle && itemTitle && (itemTitle.includes(wantTitle) || wantTitle.includes(itemTitle.slice(0, 20)))) {
        score += 5;
      }
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    return bestScore >= 5 ? best : null;
  }

  if (document.readyState !== 'loading') {
    scanInitialData();
  }
  document.addEventListener('DOMContentLoaded', scanInitialData, { once: true });
  window.addEventListener('load', scanInitialData, { once: true });

  window.addEventListener('message', (event) => {
    const req = event.data;
    if (
      event.source !== window ||
      event.origin !== location.origin ||
      !req ||
      req.source !== 'dhlp-content' ||
      req.type !== 'resolve-media' ||
      typeof req.requestId !== 'string'
    ) {
      return;
    }

    scanInitialData();

    let media = null;
    const awemeId = typeof req.awemeId === 'string' ? req.awemeId.trim() : '';
    if (awemeId && /^\d{6,}$/.test(awemeId)) {
      media = cache.get(awemeId) || null;
    }
    if (!media) {
      media = findByMetadataFallback(req);
    }

    window.postMessage(
      {
        source: 'dhlp-page',
        type: 'resolved-media',
        requestId: req.requestId,
        media: media || null,
        cacheSize: cache.size
      },
      location.origin
    );
  });
})();
