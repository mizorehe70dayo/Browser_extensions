const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('../media.js');
const origin = 'https://www.threads.com';
const video = code => ({ code, media_type: 2, video_versions: [{ url: 'https://scontent.cdninstagram.com/' + code + '.mp4' }] });

function pageBridge() {
    const scripts = [];
    const responses = [];
    const docListeners = {};
    const winListeners = {};
    let messageHandler, pendingFetch;
    const pageWindow = {
        fetch() { pendingFetch = Promise.resolve(new Response(JSON.stringify({ data: { post: video('fetched') } }))); return pendingFetch; },
        addEventListener(type, handler) {
            if (type === 'message') messageHandler = handler;
            (winListeners[type] ||= []).push(handler);
        },
        postMessage(message) { responses.push(message); }
    };
    const pageDocument = {
        readyState: 'loading',
        querySelectorAll: () => scripts,
        addEventListener(type, handler) { (docListeners[type] ||= []).push(handler); }
    };
    class XHR {
        open(method, url) { this.url = url; }
        send() { this.sent = true; }
        addEventListener(type, callback) { this.onLoad = callback; }
    }
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../page-media.js'), 'utf8'), {
        globalThis: { ThreadsDownloaderMedia: parser }, window: pageWindow,
        location: { origin, href: origin + '/' }, document: pageDocument, XMLHttpRequest: XHR, URL
    });
    function request(code, extra = {}) {
        responses.length = 0;
        messageHandler({ source: pageWindow, origin, data: { source: 'threads-downloader-content', type: 'resolve-media', requestId: 'test', code }, ...extra });
        return responses[0]?.post;
    }
    return {
        scripts, pageWindow, pageDocument, XHR, request,
        fireDomReady: () => { pageDocument.readyState = 'interactive'; (docListeners.DOMContentLoaded || []).forEach(fn => fn()); },
        pendingFetch: () => pendingFetch
    };
}

test('bridge reads initial hydration JSON and matches only the requested post', () => {
    const app = pageBridge();
    app.scripts.push({ textContent: JSON.stringify({ items: [video('target'), video('other')] }) });
    assert.equal(app.request('target').media[0].url, 'https://scontent.cdninstagram.com/target.mp4');
    assert.equal(app.request('missing'), null);
    assert.equal(app.request('target', { origin: 'https://other.test' }), undefined);
});

test('bridge captures lazy-loaded fetch responses without replacing their promise', async () => {
    const app = pageBridge();
    const promise = app.pageWindow.fetch('/api/graphql');
    assert.equal(promise, app.pendingFetch());
    assert.equal((await promise).status, 200);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.request('fetched').media[0].type, 'video');
});

test('bridge captures XHR JSON and text payloads used by SPA navigation', () => {
    const app = pageBridge();
    for (const responseType of ['json', 'text']) {
        const xhr = new app.XHR();
        xhr.open('POST', '/api/graphql');
        xhr.responseType = responseType;
        xhr.status = 200;
        xhr.response = { data: video(responseType) };
        xhr.responseText = 'for (;;);' + JSON.stringify(xhr.response);
        xhr.send();
        assert.equal(xhr.sent, true);
        xhr.onLoad();
        assert.equal(app.request(responseType).media[0].type, 'video');
    }
});

test('bridge scans SSR scripts on DOMContentLoaded before Meta removes them and captures /ajax/ routes', async () => {
    const app = pageBridge();
    app.scripts.push({ textContent: JSON.stringify({ items: [video('hydrated')] }) });
    app.fireDomReady();
    app.scripts.length = 0;
    assert.equal(app.request('hydrated').media[0].url, 'https://scontent.cdninstagram.com/hydrated.mp4');

    await app.pageWindow.fetch('/ajax/bulk-route-definitions/');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.request('fetched').media[0].type, 'video');
});

test('bridge ignores third-party network data and does not downgrade complete records', async () => {
    const app = pageBridge();
    await app.pageWindow.fetch('https://other.test/api/graphql');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.request('fetched'), null);
    app.scripts.push({ textContent: JSON.stringify(video('target')) });
    assert.equal(app.request('target').complete, true);
    app.scripts.push({ textContent: JSON.stringify({ code: 'target', media_type: 2, video_versions: null }) });
    assert.equal(app.request('target').complete, true);
});
