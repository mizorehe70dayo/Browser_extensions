const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const origin = 'https://x.com';
const task = { url: 'https://video.twimg.com/ext_tw_video/42/pu/vid/1280x720/a.mp4', ext: 'mp4', mediaType: 'video', index: 1 };
const album = Array.from({ length: 19 }, (_, i) => ({
    type: 'photo', media_url_https: `https://pbs.twimg.com/media/photo-${i + 1}.jpg?name=small`
}));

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

test('accepts 19 photos and a video even when no media is mounted in the DOM', async () => {
    const app = client();
    const result = app.api.prepareDownload(app.article, '123');
    const video = { type: 'video', video_info: { variants: [{ url: task.url, content_type: 'video/mp4' }] } };
    app.respond(app.requests[0], parser.describeTweet({ rest_id: '123', media_entities2: [...album, video] }));
    const { tasks, missingVideos } = await result;
    assert.equal(tasks.length, 20);
    assert.deepEqual(tasks.at(-1), { ...task, index: 20 });
    assert.equal(missingVideos, undefined);
    assert.equal(app.timers.size, 0);
});

test('checks all attachment slots before deduplication and keeps the original numbers', async () => {
    const app = client();
    const result = app.api.prepareDownload(app.article, '123');
    const duplicate = { ...album[0], media_url_https: album[0].media_url_https.replace('small', 'large') };
    app.respond(app.requests[0], parser.describeTweet({ rest_id: '123', media_entities2: [album[0], duplicate, album[1]] }));
    const { tasks } = await result;
    assert.deepEqual(tasks.map(({ index }) => index), [1, 3]);
    assert.equal(tasks[0].url, 'https://pbs.twimg.com/media/photo-1.jpg?name=orig');

    const invalid = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[1], { tweetId: '123', complete: true, count: 2, tasks });
    await assert.rejects(invalid, /推文媒体数据不完整/);
});

test('reports the actual count and shared limit before queueing an oversized post', async () => {
    const app = client();
    const result = app.api.prepareDownload(app.article, '123');
    const count = parser.MAX_MEDIA_TASKS + 1;
    const media = Array.from({ length: count }, () => album[0]);
    app.respond(app.requests[0], parser.describeTweet({ rest_id: '123', media_entities2: media }));
    await assert.rejects(result, new RegExp(`${count} 个媒体.+最多支持 ${parser.MAX_MEDIA_TASKS} 个`));
});

test('simultaneous likes are matched by request ID and tweet ID', async () => {
    const app = client();
    const first = app.api.prepareDownload(app.article, '123');
    const second = app.api.prepareDownload(app.article, '456');
    app.respond(app.requests[0], { tweetId: '456', complete: true, count: 1, tasks: [task] });
    assert.equal(app.timers.size, 2);
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 1, tasks: [task] }, { origin: 'https://evil.test' });
    assert.equal(app.timers.size, 2);
    app.respond(app.requests[1], { tweetId: '456', complete: true, count: 1, tasks: [task] });
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 1, tasks: [task] });
    assert.equal((await first).tasks[0].url, task.url);
    assert.equal((await second).tasks[0].url, task.url);
});

test('offers photos when missing MP4s account for all unavailable attachments', async () => {
    const app = client();
    const missingVideo = { type: 'video', video_info: { variants: [{ url: 'https://video.twimg.com/video.m3u8' }] } };
    const result = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[0], parser.describeTweet({ rest_id: '123', media_entities2: [...album, missingVideo] }));
    const { tasks, missingVideos } = await result;
    assert.equal(missingVideos, 1);
    assert.equal(tasks.length, 19);
    assert.ok(tasks.every(task => task.mediaType === 'img'));

    const videoOnly = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[1], parser.describeTweet({ rest_id: '123', media_entities2: [missingVideo] }));
    await assert.rejects(videoOnly, /1 个视频缺少 MP4 直链/);
});

test('rejects incomplete metadata with other missing attachments', async () => {
    const app = client();
    const result = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[0], parser.describeTweet({
        rest_id: '123', media_entities2: [album[0], { type: 'video' }, { type: 'photo' }]
    }));
    await assert.rejects(result, /完整媒体直链/);
});

test('missing bridge with a blob video returns a useful error', async () => {
    const app = client();
    app.article.querySelectorAll = selector => selector.startsWith('video') ? [{ src: 'blob:https://x.com/id' }] : [];
    const result = app.api.prepareDownload(app.article, '123');
    app.expire();
    await assert.rejects(result, /MP4 直链/);
});

test('pure image DOM fallback remains available when metadata is absent', async () => {
    const app = client();
    app.article.querySelectorAll = selector => selector.startsWith('img') ? [{ src: 'https://pbs.twimg.com/media/a?format=png&name=small' }] : [];
    const result = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[0], null);
    const { tasks } = await result;
    assert.equal(tasks[0].url, 'https://pbs.twimg.com/media/a?format=png&name=orig');
    assert.equal(tasks[0].ext, 'png');
});

test('quote-only tweet with empty own media never downloads the quote', async () => {
    const app = client();
    const result = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[0], { tweetId: '123', complete: true, count: 0, tasks: [] });
    assert.equal((await result).tasks.length, 0);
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
    const result = app.api.prepareDownload(app.article, '123');
    app.respond(app.requests[0], null);
    assert.equal((await result).tasks.length, 0);
});
