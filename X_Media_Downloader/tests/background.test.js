const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const videoTask = { url: 'https://video.twimg.com/ext_tw_video/42/pu/vid/1280x720/a.mp4', index: 2, ext: 'mp4', mediaType: 'video' };
const imageTask = { url: 'https://pbs.twimg.com/media/a.jpg?name=orig', index: 1, ext: 'jpg', mediaType: 'img' };

function background(settings = {}, failIndex = -1) {
    const downloads = [];
    let listener;
    const chrome = {
        runtime: { onMessage: { addListener(callback) { listener = callback; } } },
        storage: { local: { get(keys, callback) { callback(settings); } } },
        downloads: { download(options, callback) {
            downloads.push(options);
            chrome.runtime.lastError = downloads.length - 1 === failIndex ? { message: 'NETWORK_FAILED' } : undefined;
            callback(chrome.runtime.lastError ? undefined : downloads.length);
            chrome.runtime.lastError = undefined;
        } },
        windows: { onRemoved: { addListener() {} } }
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8'), {
        importScripts() {}, XDownloaderMedia: parser, chrome, console,
        fetch() { throw new Error('No API requests allowed during direct downloads'); }
    });
    function request(tasks, sender = { url: 'https://x.com/home', tab: { id: 1 } }) {
        return new Promise(resolve => listener({
            action: 'downloadMedia', tasks, username: 'tester', tweetId: '123',
            tweetTime: '2026-11-18T10-00-00Z', likeTime: '2026-11-18T11-00-00Z'
        }, sender, resolve));
    }
    return { downloads, request };
}

test('queues original image and MP4 directly with existing default filename tokens', async () => {
    const app = background();
    const result = await app.request([imageTask, videoTask]);
    assert.equal(result.ok, true);
    assert.equal(result.queued, 2);
    assert.equal(app.downloads[1].url, videoTask.url);
    assert.equal(app.downloads[1].filename, 'X/tester_123_2026-11-18T10-00-00Z_2026-11-18T11-00-00Z_video_2.mp4');
    assert.equal(app.downloads[1].saveAs, false);
});

test('queues 20 mixed attachments with the original attachment numbers', async () => {
    const app = background({ filenamePattern: '{mediaType}_{index}' });
    const photos = Array.from({ length: 19 }, (_, i) => ({
        ...imageTask, index: i + 1, url: `https://pbs.twimg.com/media/photo-${i + 1}.jpg?name=orig`
    }));
    const result = await app.request([...photos, { ...videoTask, index: 20 }]);
    assert.equal(result.ok, true);
    assert.equal(result.queued, 20);
    assert.deepEqual({ ...app.downloads.at(-1) }, { url: videoTask.url, filename: 'X/video_20.mp4', saveAs: false });
});

test('preserves custom folder, filename pattern and GIF type', async () => {
    const app = background({ folder: 'X/{username}', filenamePattern: '{tweetId}_{mediaType}_{index}' });
    await app.request([{ ...videoTask, mediaType: 'gif' }]);
    assert.equal(app.downloads[0].filename, 'X/tester/123_gif_2.mp4');
});

test('rejects all tasks before downloading if any URL or sender is invalid', async () => {
    const app = background();
    assert.equal((await app.request([imageTask, { ...videoTask, url: 'https://evil.test/a.mp4' }])).ok, false);
    assert.equal((await app.request([videoTask], { url: 'https://x.com.evil.test/', tab: { id: 1 } })).ok, false);
    assert.equal((await app.request([videoTask], { url: 'https://x.com/' })).ok, false);
    assert.equal(app.downloads.length, 0);
});

test('reports a queue error while preserving successfully queued items', async () => {
    const app = background({}, 1);
    const result = await app.request([imageTask, videoTask]);
    assert.equal(result.ok, false);
    assert.equal(result.queued, 1);
    assert.match(result.error, /NETWORK_FAILED/);
});
