const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const origin = 'https://x.com';
const task = { url: 'https://video.twimg.com/ext_tw_video/42/pu/vid/1280x720/a.mp4', ext: 'mp4', mediaType: 'video', index: 1 };

function client() {
    let handler, sequence = 0;
    const requests = [], timers = new Map();
    const pageWindow = {
        addEventListener(type, callback) { handler = callback; },
        postMessage(message) { requests.push(message); }
    };
    const root = { XDownloaderMedia: parser };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../media-client.js'), 'utf8'), {
        globalThis: root, window: pageWindow, location: { origin }, crypto: { randomUUID: () => String(++sequence) },
        setTimeout(callback) { const id = Symbol(); timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); }
    });
    const article = { querySelector: () => null, querySelectorAll: () => [] };
    function respond(request, tweet, overrides = {}) {
        handler({ source: pageWindow, origin, data: {
            source: 'xmd-page', type: 'resolved-media', requestId: request.requestId, tweetId: request.tweetId, tweet
        }, ...overrides });
    }
    return {
        api: root.XDownloaderClient, article, requests, respond, timers,
        expire() { for (const callback of timers.values()) callback(); timers.clear(); }
    };
}

test('uses all structured variants even when no video is mounted in the DOM', async () => {
    const app = client();
    const result = app.api.getTasks(app.article, '123');
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 2, tasks: [task, { ...task, url: task.url.replace('a.mp4', 'b.mp4'), index: 2 }] });
    assert.equal((await result).length, 2);
    assert.equal(app.timers.size, 0);
});

test('simultaneous likes are matched by request ID and tweet ID', async () => {
    const app = client();
    const first = app.api.getTasks(app.article, '123');
    const second = app.api.getTasks(app.article, '456');
    app.respond(app.requests[0], { tweetId: '456', complete: true, count: 1, tasks: [task] });
    assert.equal(app.timers.size, 2);
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 1, tasks: [task] }, { origin: 'https://evil.test' });
    assert.equal(app.timers.size, 2);
    app.respond(app.requests[1], { tweetId: '456', complete: true, count: 1, tasks: [task] });
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 1, tasks: [task] });
    assert.equal((await first)[0].url, task.url);
    assert.equal((await second)[0].url, task.url);
});

test('rejects incomplete mixed media instead of quietly saving only photos', async () => {
    const app = client();
    const result = app.api.getTasks(app.article, '123');
    app.respond(app.requests[0], { tweetId: '123', complete: false, count: 2, tasks: [task] });
    await assert.rejects(result, /完整媒体直链/);
});

test('missing bridge with a blob video returns a useful error', async () => {
    const app = client();
    app.article.querySelectorAll = selector => selector.startsWith('video') ? [{ src: 'blob:https://x.com/id' }] : [];
    const result = app.api.getTasks(app.article, '123');
    app.expire();
    await assert.rejects(result, /MP4 直链/);
});

test('pure image DOM fallback remains available when metadata is absent', async () => {
    const app = client();
    app.article.querySelectorAll = selector => selector.startsWith('img') ? [{ src: 'https://pbs.twimg.com/media/a?format=png&name=small' }] : [];
    const result = app.api.getTasks(app.article, '123');
    app.respond(app.requests[0], null);
    const tasks = await result;
    assert.equal(tasks[0].url, 'https://pbs.twimg.com/media/a?format=png&name=orig');
    assert.equal(tasks[0].ext, 'png');
});

test('quote-only tweet with empty own media never downloads the quote', async () => {
    const app = client();
    const result = app.api.getTasks(app.article, '123');
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 0, tasks: [] });
    assert.equal((await result).length, 0);
});

test('DOM fallback excludes quote media inside nested links', async () => {
    const app = client();
    const quote = { parentElement: app.article, getAttribute: name => name === 'role' ? 'link' : null,
        querySelector: () => ({ href: origin + '/other/status/456' }) };
    const image = { src: 'https://pbs.twimg.com/media/quote.jpg', parentElement: {
        getAttribute: () => null, parentElement: quote
    } };
    const video = { parentElement: quote };
    app.article.querySelectorAll = selector => selector.startsWith('img') ? [image] : [video];
    const result = app.api.getTasks(app.article, '123');
    app.respond(app.requests[0], null);
    assert.equal((await result).length, 0);
});
