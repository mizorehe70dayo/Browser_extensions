// MAIN 环境中仅缓存媒体元数据。点赞消息仍由隔离环境发送给扩展后台。
(function () {
    'use strict';
    const parser = globalThis.ThreadsDownloaderMedia;
    if (!parser) return;
    const cache = new Map();
    const parsedScripts = new WeakSet();

    function remember(posts) {
        for (const post of posts) {
            const old = cache.get(post.code);
            if (old?.complete && !post.complete) continue;
            cache.delete(post.code);
            cache.set(post.code, post);
        }
        while (cache.size > 500) cache.delete(cache.keys().next().value);
    }

    function scanScripts() {
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            if (parsedScripts.has(script) || !script.textContent) continue;
            parsedScripts.add(script);
            if (/video_versions|image_versions2|carousel_media/.test(script.textContent)) remember(parser.parsePayload(script.textContent));
        }
    }

    function isPostRequest(input) {
        try {
            const url = new URL(typeof input === 'string' ? input : input.url || input, location.href);
            const sameSite = url.origin === location.origin || /(^|\.)(threads\.com|threads\.net)$/.test(url.hostname);
            return sameSite && /\/(graphql|api|ajax)\b/.test(url.pathname);
        } catch { return false; }
    }

    // 在 document_start 安装，保留滚动加载、SPA 路由中的帖子数据。
    const originalFetch = window.fetch;
    window.fetch = function (...args) {
        const result = originalFetch.apply(this, args);
        if (isPostRequest(args[0])) {
            result.then(response => {
                if (response.ok) return response.clone().text().then(text => remember(parser.parsePayload(text)));
            }).catch(() => {});
        }
        return result;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    const requestUrls = new WeakMap();
    XMLHttpRequest.prototype.open = function (method, url, ...args) {
        requestUrls.set(this, url);
        return originalOpen.call(this, method, url, ...args);
    };
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
        if (isPostRequest(requestUrls.get(this))) {
            this.addEventListener('load', () => {
                try {
                    if (this.status < 200 || this.status >= 300) return;
                    if (this.responseType === 'json') remember(parser.collectPosts(this.response));
                    else if (!this.responseType || this.responseType === 'text') remember(parser.parsePayload(this.responseText));
                } catch { /* 不影响网站请求 */ }
            }, { once: true });
        }
        return originalSend.apply(this, args);
    };

    if (document.readyState !== 'loading') scanScripts();
    document.addEventListener?.('DOMContentLoaded', scanScripts, { once: true });
    window.addEventListener('load', scanScripts, { once: true });

    window.addEventListener('message', event => {
        const request = event.data;
        if (event.source !== window || event.origin !== location.origin || request?.source !== 'threads-downloader-content'
            || request.type !== 'resolve-media' || typeof request.requestId !== 'string'
            || typeof request.code !== 'string' || !/^[\w-]+$/.test(request.code)) return;
        scanScripts();
        window.postMessage({
            source: 'threads-downloader-page', type: 'resolved-media', requestId: request.requestId,
            post: cache.get(request.code) || null
        }, location.origin);
    });
})();
