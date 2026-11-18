const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const origin = 'https://x.com';
const url = 'https://video.twimg.com/ext_tw_video/42/pu/vid/1280x720/video.mp4';
const tweet = id => ({ rest_id: id, media_entities2: [{ type: 'video', video_info: { variants: [{ content_type: 'video/mp4', bitrate: 1000, url }] } }] });
const flush = () => new Promise(resolve => setImmediate(resolve));

function pageBridge() {
    const scripts = [], articles = [], responses = [], timers = new Map();
    let handler, nativePromise, nextTimer = 0;
    const pageWindow = {
        fetch() { nativePromise = Promise.resolve(new Response(JSON.stringify({ data: tweet('123') }))); return nativePromise; },
        addEventListener(type, callback) { if (type === 'message') handler = callback; },
        postMessage(message, target) { assert.equal(target, origin); responses.push(message); }
    };
    class XHR {
        open(method, url) { this.url = url; }
        send() { this.sent = true; }
        addEventListener(type, callback) { this.onLoad = callback; }
    }
    const document = { querySelectorAll: selector => selector === 'article' ? articles : scripts };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../page-media.js'), 'utf8'), {
        globalThis: { XDownloaderMedia: parser }, window: pageWindow, document, XMLHttpRequest: XHR, URL,
        location: { origin, href: origin + '/home' },
        setTimeout(callback) { timers.set(++nextTimer, callback); return nextTimer; },
        clearTimeout(id) { timers.delete(id); }
    });
    function request(tweetId, extra = {}) {
        handler({ source: pageWindow, origin, data: { source: 'xmd-content', type: 'resolve-media', requestId: 'test-' + tweetId, tweetId }, ...extra });
        return responses.at(-1)?.tweet;
    }
    function expire() { for (const callback of timers.values()) callback(); timers.clear(); }
    return { scripts, articles, responses, timers, pageWindow, XHR, request, expire, nativePromise: () => nativePromise };
}

test('bridge reads initial JSON and returns only the requested tweet', () => {
    const app = pageBridge();
    app.scripts.push({ textContent: JSON.stringify({ data: [tweet('123'), tweet('456')] }) });
    assert.equal(app.request('123').tweetId, '123');
    assert.equal(app.responses.length, 1);
    app.request('789'); app.expire();
    assert.equal(app.responses.at(-1).tweet, null);
    app.request('123', { origin: 'https://evil.test' });
    app.request('123', { source: {} });
    assert.equal(app.responses.length, 2);
});

test('captures fetch while preserving promise and readable response for X', async () => {
    const app = pageBridge();
    const promise = app.pageWindow.fetch('/i/api/graphql/query/HomeTimeline');
    assert.equal(promise, app.nativePromise());
    assert.equal((await (await promise).json()).data.rest_id, '123');
    await flush();
    assert.equal(app.request('123').tasks[0].url, url);
    assert.equal(app.timers.size, 0);
});

test('a like arriving before response parsing resolves as soon as data arrives', async () => {
    const app = pageBridge();
    app.request('123');
    assert.equal(app.responses.length, 0);
    await app.pageWindow.fetch(new URL(origin + '/i/api/graphql/query/TweetDetail'));
    await flush();
    assert.equal(app.responses[0].tweet.complete, true);
    assert.equal(app.timers.size, 0);
});

test('captures XHR JSON and text used in SPA and lazy loading', () => {
    const app = pageBridge();
    for (const [i, responseType] of ['json', 'text'].entries()) {
        const id = String(500 + i);
        const xhr = new app.XHR();
        xhr.open('GET', '/i/api/graphql/query/UserMedia');
        xhr.responseType = responseType;
        xhr.status = 200;
        xhr.response = { data: tweet(id) };
        xhr.responseText = JSON.stringify(xhr.response);
        xhr.send(); xhr.onLoad();
        assert.equal(xhr.sent, true);
        assert.equal(app.request(id).tweetId, id);
    }
});

test('ignores unrelated responses and malformed network data', async () => {
    const app = pageBridge();
    await app.pageWindow.fetch('https://evil.test/i/api/graphql/query/HomeTimeline');
    await app.pageWindow.fetch('/unrelated');
    await flush();
    app.request('123'); app.expire();
    assert.equal(app.responses[0].tweet, null);
    const xhr = new app.XHR();
    xhr.open('GET', '/i/api/graphql/query/HomeTimeline'); xhr.status = 200;
    xhr.responseText = '{invalid'; xhr.send();
    assert.doesNotThrow(() => xhr.onLoad());
});

test('finds already rendered tweet in React props when network cache missed it', () => {
    const app = pageBridge();
    const article = {
        __reactProps$test: { children: { props: { tweet: tweet('123') } } },
        querySelector: () => ({ closest: () => ({ href: origin + '/user/status/123' }) }),
        querySelectorAll: () => []
    };
    app.articles.push(article);
    assert.equal(app.request('123').tasks[0].url, url);
});

test('cache never downgrades complete tweet to thumbnail-only data', () => {
    const app = pageBridge();
    app.scripts.push({ textContent: JSON.stringify(tweet('123')) });
    app.request('123');
    app.scripts.push({ textContent: JSON.stringify({ rest_id: '123', legacy: { entities: { media: [{ type: 'photo', media_url_https: 'https://pbs.twimg.com/media/a.jpg' }] } } }) });
    assert.equal(app.request('123').tasks[0].mediaType, 'video');
});
