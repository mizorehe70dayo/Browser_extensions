const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const cdn = 'https://scontent.cdninstagram.com/';
const image = name => ({ media_type: 1, image_versions2: { candidates: [{ url: cdn + name, width: 1080, height: 1080 }] } });
const video = (versions = [{ url: cdn + 'clip.mp4', width: 720, height: 1280 }]) => ({
    media_type: 2, video_versions: versions, image_versions2: { candidates: [{ url: cdn + 'cover.jpg' }] }
});

test('video uses the highest resolution rendition and never its thumbnail', () => {
    const post = parser.describePost({ code: 'target', ...video([
        { url: cdn + 'small.mp4', width: 360, height: 640 },
        { url: cdn + 'large.mp4', width: 1080, height: 1920 },
        { url: cdn + 'medium.mp4', width: 720, height: 1280 }
    ]) });
    assert.equal(post.complete, true);
    assert.deepEqual(post.media, [{ type: 'video', url: cdn + 'large.mp4', index: 1 }]);
});

test('video accepts extensionless Meta CDN URLs while still rejecting manifests and images', () => {
    const extensionless = cdn + 'o1/v/t2/f2/m86/AQN9xExampleToken123';
    const post = parser.describePost({
        code: 'target',
        media_type: 2,
        video_versions: [{ url: extensionless, width: 1080, height: 1920 }],
        image_versions2: { candidates: [{ url: cdn + 'cover.jpg' }] }
    });
    assert.equal(post.complete, true);
    assert.deepEqual(post.media, [{ type: 'video', url: extensionless, index: 1 }]);
    assert.equal(parser.mediaUrl(cdn, true), null);
    assert.equal(parser.mediaUrl(cdn + 'o1/v/t2/', true), null);
});

test('collectPosts parses image_versions2-only fragments and string media_type values', () => {
    const posts = parser.collectPosts({
        items: [
            { code: 'imgOnly', image_versions2: { candidates: [{ url: cdn + 'only.jpg', width: 1080, height: 1080 }] } },
            { code: 'strVid', media_type: 'VIDEO', video_versions: [{ url: cdn + 'str.mp4', width: 720, height: 1280 }] }
        ]
    });
    assert.equal(posts.find(p => p.code === 'imgOnly').media[0].url, cdn + 'only.jpg');
    assert.equal(posts.find(p => p.code === 'strVid').media[0].type, 'video');
});

test('unloaded/blob-only/DASH-only video fails instead of falling back to cover', () => {
    for (const versions of [null, [], [{ url: 'blob:https://www.threads.com/id' }], [{ url: cdn + 'clip.mpd' }], [{ url: cdn + 'cover.jpg' }]]) {
        const post = parser.describePost({ code: 'target', ...video(versions) });
        assert.equal(post.complete, false);
        assert.equal(post.unresolvedVideos, 1);
        assert.deepEqual(post.media, []);
    }
});

test('mixed carousel includes all slides in order, retaining photos next to videos', () => {
    const post = parser.describePost({ code: 'target', media_type: 8, carousel_media: [image('photo.jpg'), video(), image('last.webp')] });
    assert.equal(post.complete, true);
    assert.deepEqual(post.media.map(item => [item.type, item.url]), [
        ['image', cdn + 'photo.jpg'], ['video', cdn + 'clip.mp4'], ['image', cdn + 'last.webp']
    ]);
});

test('incomplete carousel cannot silently download only its cover or a subset', () => {
    assert.equal(parser.describePost({ code: 'target', media_type: 8, image_versions2: { candidates: [{ url: cdn + 'cover.jpg' }] } }).complete, false);
    assert.equal(parser.describePost({ code: 'target', media_type: 8, carousel_media_count: 3, carousel_media: [image('first.jpg')] }).complete, false);
});

test('nested payload keeps target, quote and replies separate by exact shortcode', () => {
    const data = { require: [['ScheduledServerJS', { thread_items: [
        { post: { code: 'target', ...video(), quoted_post: { code: 'quoted', ...image('quoted.jpg') } } },
        { post: { code: 'reply', ...image('reply.jpg') } }
    ] }]] };
    const posts = parser.collectPosts(data);
    assert.equal(posts.length, 3);
    assert.deepEqual(posts.find(post => post.code === 'target').media.map(item => item.url), [cdn + 'clip.mp4']);
});

test('JSON escaping, GraphQL prefix and incremental payloads preserve signed URL', () => {
    const url = cdn + 'clip.mp4?signature=example&expires=123';
    const data = { code: 'target', ...video([{ url }]) };
    const escaped = JSON.stringify(data).replaceAll('&', '\\u0026').replaceAll('/', '\\/');
    assert.equal(parser.parsePayload('for (;;);' + escaped)[0].media[0].url, url);
    assert.equal(parser.parsePayload(JSON.stringify(data) + '\n' + JSON.stringify({ code: 'next', ...image('next.jpg') })).length, 2);
    assert.deepEqual(parser.parsePayload('<html>Login</html>'), []);
});

test('rejects foreign URLs, non-HTTPS, partial ranges and manifests', () => {
    for (const url of ['https://cdninstagram.com.evil.test/a.mp4', 'http://scontent.cdninstagram.com/a.mp4', cdn + 'a.mp4?bytestart=0', cdn + 'a.mp4?byteend=1024', cdn + 'a.mp4?range=0-1', cdn + 'a.m3u8']) {
        assert.equal(parser.mediaUrl(url, true), null);
    }
});

function background(fetchResponse, rejectDownload = false) {
    let listener;
    const downloads = [];
    const fetchCalls = [];
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8'), {
        importScripts() {}, ThreadsDownloaderMedia: parser, AbortSignal,
        fetch: async (...args) => { fetchCalls.push(args); return fetchResponse(); },
        chrome: {
            runtime: { onMessage: { addListener: fn => { listener = fn; } } },
            downloads: { download: async options => { downloads.push(options); if (rejectDownload) throw new Error('DOWNLOAD_DENIED'); return 42; }, onChanged: { addListener() {} } }
        },
        console: { log() {}, error() {} }
    });
    return { downloads, fetchCalls, send: request => new Promise(resolve => {
        assert.equal(listener(request, {}, resolve), true);
    }) };
}

test('background validates MP4 bytes before requesting the entire download', async () => {
    const app = background(() => new Response(Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 0, 0, 0]), { status: 206, headers: { 'Content-Type': 'video/mp4' } }));
    const reply = await app.send({ action: 'download', mediaType: 'video', url: cdn + 'clip.mp4', filename: 'clip.mp4' });
    assert.equal(reply.ok, true);
    assert.equal(reply.downloadId, 42);
    assert.equal(app.fetchCalls[0][1].headers.Range, 'bytes=0-63');
    assert.equal(app.downloads[0].url, cdn + 'clip.mp4');
    assert.equal(app.downloads[0].filename, 'Threads/clip.mp4');
    assert.equal(app.downloads[0].headers, undefined);
});

test('background rejects a JPEG or HTML response even when URL ends in mp4', async () => {
    for (const payload of [Buffer.from([255, 216, 255, 224, 0, 0, 0, 0, 0, 0, 0, 0]), '<html>Login</html>']) {
        const app = background(() => new Response(payload));
        const reply = await app.send({ action: 'download', mediaType: 'video', url: cdn + 'fake.mp4', filename: 'fake.mp4' });
        assert.equal(reply.ok, false);
        assert.match(reply.error, /MP4/);
        assert.equal(app.downloads.length, 0);
    }
});

test('background reports CDN expiry/network failure and download API rejection', async () => {
    for (const fetchResponse of [() => new Response('', { status: 403 }), () => { throw new Error('NETWORK_FAILED'); }]) {
        const app = background(fetchResponse);
        assert.equal((await app.send({ action: 'download', mediaType: 'video', url: cdn + 'clip.mp4', filename: 'clip.mp4' })).ok, false);
        assert.equal(app.downloads.length, 0);
    }
    const app = background(() => assert.fail('Images need no video fetch'), true);
    const reply = await app.send({ action: 'download', mediaType: 'image', url: cdn + 'photo.jpg', filename: 'photo.jpg' });
    assert.equal(reply.ok, false);
    assert.equal(reply.error, 'DOWNLOAD_DENIED');
});
