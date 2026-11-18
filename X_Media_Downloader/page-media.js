// 在 document_start 的 MAIN 环境观察 X 自身的响应，仅按请求返回目标推文的媒体。
(function () {
    'use strict';
    const parser = globalThis.XDownloaderMedia;
    const cache = new Map();
    const pending = new Map();
    const parsedScripts = new WeakSet();

    function reply(request, tweet) {
        window.postMessage({
            source: 'xmd-page', type: 'resolved-media', requestId: request.requestId,
            tweetId: request.tweetId, tweet
        }, location.origin);
    }

    function remember(tweets) {
        for (const tweet of tweets) {
            const best = parser.preferTweet(cache.get(tweet.tweetId), tweet);
            cache.delete(tweet.tweetId);
            cache.set(tweet.tweetId, best);
        }
        while (cache.size > 300) cache.delete(cache.keys().next().value);
        for (const [id, entry] of pending) {
            const tweet = cache.get(entry.request.tweetId);
            if (!tweet?.complete) continue;
            clearTimeout(entry.timer);
            pending.delete(id);
            reply(entry.request, tweet);
        }
    }

    function isDataRequest(input) {
        try {
            const url = new URL(typeof input === 'string' ? input : input?.url || input, location.href);
            return /(^|\.)(x|twitter)\.com$/.test(url.hostname)
                && /\/(?:i\/api\/|graphql\/|1\.1\/|2\/)/.test(url.pathname);
        } catch { return false; }
    }

    const originalFetch = window.fetch;
    window.fetch = function (...args) {
        const result = originalFetch.apply(this, args);
        if (isDataRequest(args[0])) {
            result.then(response => {
                if (response.ok) return response.clone().text().then(text => remember(parser.parsePayload(text)));
            }).catch(() => {});
        }
        return result;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    const urls = new WeakMap();
    XMLHttpRequest.prototype.open = function (method, url, ...args) {
        urls.set(this, url);
        return originalOpen.call(this, method, url, ...args);
    };
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (...args) {
        if (isDataRequest(urls.get(this))) {
            this.addEventListener('load', () => {
                try {
                    if (this.status < 200 || this.status >= 300) return;
                    if (this.responseType === 'json') remember(parser.collectTweets(this.response));
                    else if (!this.responseType || this.responseType === 'text') remember(parser.parsePayload(this.responseText));
                } catch { /* 解析失败不影响 X 自身请求 */ }
            }, { once: true });
        }
        return originalSend.apply(this, args);
    };

    function scanPage(tweetId) {
        if (cache.get(tweetId)?.complete) return;
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            if (parsedScripts.has(script) || !script.textContent) continue;
            parsedScripts.add(script);
            remember(parser.parsePayload(script.textContent));
        }
        if (window.__INITIAL_STATE__) remember(parser.collectTweets(window.__INITIAL_STATE__));
        if (cache.get(tweetId)?.complete) return;
        // 兼容已经渲染但响应不在缓存中的帖子；只读取对应 article 的 React 属性。
        for (const article of document.querySelectorAll('article')) {
            const ownTime = article.querySelector('time');
            if (ownTime?.closest('a')?.href?.match(/\/status\/(\d+)/)?.[1] !== tweetId) continue;
            const elements = [article, ...Array.from(article.querySelectorAll('*')).slice(0, 80)];
            const props = [];
            for (const element of elements) {
                for (const key of Object.keys(element)) {
                    if (key.startsWith('__reactProps$') || key.startsWith('__reactFiber$')) props.push(element[key]);
                }
            }
            remember(parser.collectTweets(props, 12000));
            break;
        }
    }

    window.addEventListener('message', event => {
        const request = event.data;
        if (event.source !== window || event.origin !== location.origin || request?.source !== 'xmd-content'
            || request.type !== 'resolve-media' || typeof request.requestId !== 'string' || request.requestId.length > 100
            || typeof request.tweetId !== 'string' || !/^\d+$/.test(request.tweetId)) return;
        scanPage(request.tweetId);
        const tweet = cache.get(request.tweetId);
        if (tweet?.complete) return reply(request, tweet);
        if (pending.has(request.requestId) || pending.size >= 32) return;
        // 如果用户比响应解析更快点下赞，等待正在进行的原生请求，而不另发解析请求。
        const timer = setTimeout(() => {
            pending.delete(request.requestId);
            reply(request, cache.get(request.tweetId) || null);
        }, 1200);
        pending.set(request.requestId, { request, timer });
    });
})();
