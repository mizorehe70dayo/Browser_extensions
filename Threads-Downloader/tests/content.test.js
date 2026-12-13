const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const parser = require('../media.js');

class FakeElement {
    constructor(tagName, attrs = {}, textContent = '') {
        this.tagName = tagName;
        this.attrs = { ...attrs };
        this.textContent = textContent;
        this.children = [];
        this.parentElement = null;
        this.style = {};
    }
    appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
    }
    remove() {
        if (!this.parentElement) return;
        this.parentElement.children = this.parentElement.children.filter(c => c !== this);
        this.parentElement = null;
    }
    getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    }
    setAttribute(name, value) {
        this.attrs[name] = String(value);
    }
    matches(selector) {
        return selector.split(',').some(part => {
            const s = part.trim();
            if (!s) return false;
            if (s === 'a[href*="/post/"]') {
                return this.tagName.toLowerCase() === 'a' && (this.getAttribute('href') || '').includes('/post/');
            }
            if (s === 'script[type="application/json"]') {
                return this.tagName.toLowerCase() === 'script' && this.getAttribute('type') === 'application/json';
            }
            const attrEq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
            if (attrEq) return this.getAttribute(attrEq[1]) === attrEq[2];
            const attrOnly = s.match(/^\[([^=\]]+)\]$/);
            if (attrOnly) return this.getAttribute(attrOnly[1]) !== null;
            return this.tagName.toLowerCase() === s.toLowerCase();
        });
    }
    closest(selector) {
        let node = this;
        while (node) {
            if (node.matches(selector)) return node;
            node = node.parentElement;
        }
        return null;
    }
    querySelectorAll(selector) {
        const result = [];
        const walk = node => {
            for (const child of node.children) {
                if (child.matches(selector)) result.push(child);
                walk(child);
            }
        };
        walk(this);
        return result;
    }
    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }
}

function createContentEnv({ pathname = '/', postsByCode = {}, bridgeResponds = true } = {}) {
    const body = new FakeElement('body');
    const idMap = new Map();
    const downloads = [];
    const errors = [];
    const logs = [];
    const listeners = new Map();

    const win = {
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        postMessage(data, targetOrigin) {
            if (data?.source === 'threads-downloader-content' && data.type === 'resolve-media' && bridgeResponds) {
                setImmediate(() => {
                    for (const fn of [...(listeners.get('message') || [])]) {
                        fn({
                            source: win,
                            origin: targetOrigin,
                            data: {
                                source: 'threads-downloader-page',
                                type: 'resolved-media',
                                requestId: data.requestId,
                                post: postsByCode[data.code] || null
                            }
                        });
                    }
                });
            }
        }
    };

    const doc = {
        body,
        createElement: tag => new FakeElement(tag),
        querySelector: sel => body.querySelector(sel),
        querySelectorAll: sel => body.querySelectorAll(sel),
        getElementById: id => idMap.get(id) || null
    };

    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8'), {
        globalThis: { ThreadsDownloaderMedia: parser },
        window: win,
        document: doc,
        Element: FakeElement,
        location: { origin: 'https://www.threads.com', pathname },
        crypto,
        URL,
        setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 10)),
        clearTimeout,
        console: {
            log: (...args) => logs.push(args.join(' ')),
            error: (...args) => errors.push(args.join(' '))
        },
        chrome: {
            runtime: {
                sendMessage: async msg => {
                    downloads.push(msg);
                    return { ok: true, downloadId: downloads.length };
                }
            }
        }
    });

    function click(target) {
        for (const fn of [...(listeners.get('click') || [])]) {
            fn({ target });
        }
    }

    return { body, idMap, downloads, errors, logs, click };
}

const samplePost = (code, url = 'https://scontent.cdninstagram.com/pic.jpg') => ({
    code,
    username: 'alice',
    takenAt: 1700000000,
    media: [{ url, type: 'image', index: 1 }],
    unresolvedVideos: 0,
    complete: true
});

test('content.js triggers download when Like button has multiple SVGs or Text node click target', async () => {
    const env = createContentEnv({ postsByCode: { POST1: samplePost('POST1') } });
    const card = env.body.appendChild(new FakeElement('div', { role: 'button' }));
    const link = card.appendChild(new FakeElement('a', { href: '/@alice/post/POST1' }));
    link.appendChild(new FakeElement('time', { datetime: '2026-12-13T08:00:00Z' }));
    const likeBtn = card.appendChild(new FakeElement('div', { role: 'button' }));
    likeBtn.appendChild(new FakeElement('svg')); // decorative first SVG without label
    const heartSvg = likeBtn.appendChild(new FakeElement('svg', { 'aria-label': '赞' }));
    heartSvg.appendChild(new FakeElement('title', {}, '赞'));
    const countSpan = likeBtn.appendChild(new FakeElement('span', {}, '12'));

    // Simulate clicking a Text node inside the count span
    env.click({ parentElement: countSpan });
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(env.errors.length, 0);
    assert.equal(env.downloads.length, 1);
    assert.equal(env.downloads[0].url, 'https://scontent.cdninstagram.com/pic.jpg');
});

test('content.js triggers download when Like SVG sits inside a post-level role="button" without its own button wrapper', async () => {
    const env = createContentEnv({ postsByCode: { POST2: samplePost('POST2') } });
    const card = env.body.appendChild(new FakeElement('div', { role: 'button' }));
    card.appendChild(new FakeElement('svg', { 'aria-label': '已认证' })); // earlier unrelated SVG in card
    const link = card.appendChild(new FakeElement('a', { href: '/@alice/post/POST2' }));
    link.appendChild(new FakeElement('time', { datetime: '2026-12-13T08:00:00Z' }));
    const heartSvg = card.appendChild(new FakeElement('svg', { 'aria-label': '赞' }));
    const pathEl = heartSvg.appendChild(new FakeElement('path'));

    env.click(pathEl);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(env.errors.length, 0);
    assert.equal(env.downloads.length, 1);
});

test('content.js triggers download for Threads zh-CN "表示心动" button and ignores "取消表示心动"', async () => {
    const env = createContentEnv({ postsByCode: { HEART1: samplePost('HEART1') } });
    const card = env.body.appendChild(new FakeElement('div'));
    const link = card.appendChild(new FakeElement('a', { href: '/@alice/post/HEART1' }));
    link.appendChild(new FakeElement('time', { datetime: '2026-12-13T08:00:00Z' }));

    const likeBtn = card.appendChild(new FakeElement('div', { role: 'button', tabindex: '0' }));
    const svg = likeBtn.appendChild(new FakeElement('svg', { role: 'img', title: '表示心动' }));
    svg.appendChild(new FakeElement('title', {}, '表示心动'));
    const pathEl = svg.appendChild(new FakeElement('path'));

    const unlikeBtn = card.appendChild(new FakeElement('div', { role: 'button', tabindex: '0' }));
    const unlikeSvg = unlikeBtn.appendChild(new FakeElement('svg', { role: 'img', title: '取消表示心动' }));
    unlikeSvg.appendChild(new FakeElement('title', {}, '取消表示心动'));

    env.click(unlikeSvg);
    env.click(pathEl);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(env.errors.length, 0);
    assert.equal(env.downloads.length, 1);
    assert.equal(env.downloads[0].url, 'https://scontent.cdninstagram.com/pic.jpg');
});

test('content.js ignores Unlike, aria-pressed=true, and View Likes buttons', async () => {
    const env = createContentEnv({ postsByCode: { POST3: samplePost('POST3') } });
    const card = env.body.appendChild(new FakeElement('div'));
    const link = card.appendChild(new FakeElement('a', { href: '/@alice/post/POST3' }));
    link.appendChild(new FakeElement('time', { datetime: '2026-12-13T08:00:00Z' }));

    const unlikeBtn = card.appendChild(new FakeElement('div', { role: 'button' }));
    unlikeBtn.appendChild(new FakeElement('svg', { 'aria-label': '取消赞' }));
    const pressedBtn = card.appendChild(new FakeElement('div', { role: 'button', 'aria-pressed': 'true' }));
    const pressedSvg = pressedBtn.appendChild(new FakeElement('svg', { 'aria-label': '赞' }));
    const viewLikesBtn = card.appendChild(new FakeElement('div', { role: 'button', 'aria-label': '查看赞' }));

    env.click(unlikeBtn);
    env.click(pressedSvg);
    env.click(viewLikesBtn);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(env.downloads.length, 0);
    assert.equal(env.errors.length, 0);
});

test('content.js resolves post detail page with quoted post and media lightbox via location.pathname', async () => {
    const env = createContentEnv({
        pathname: '/@alice/post/MAIN99/media',
        postsByCode: { MAIN99: samplePost('MAIN99', 'https://scontent.cdninstagram.com/main.jpg') }
    });
    const modal = env.body.appendChild(new FakeElement('div'));
    const likeBtn = modal.appendChild(new FakeElement('div', { role: 'button', 'aria-labelledby': 'lbl-like' }));
    env.idMap.set('lbl-like', new FakeElement('span', {}, 'Like'));

    env.click(likeBtn);
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(env.errors.length, 0);
    assert.equal(env.downloads.length, 1);
    assert.equal(env.downloads[0].url, 'https://scontent.cdninstagram.com/main.jpg');
});

test('content.js reports page-bridge timeout distinctly when MAIN script is unavailable', async () => {
    const env = createContentEnv({ bridgeResponds: false });
    const card = env.body.appendChild(new FakeElement('div'));
    const link = card.appendChild(new FakeElement('a', { href: '/@alice/post/NO_BRIDGE' }));
    link.appendChild(new FakeElement('time', { datetime: '2026-12-13T08:00:00Z' }));
    const likeBtn = card.appendChild(new FakeElement('div', { role: 'button', 'aria-label': '赞' }));

    env.click(likeBtn);
    await new Promise(resolve => setTimeout(resolve, 100));

    assert.equal(env.downloads.length, 0);
    assert.match(env.errors[0] || '', /页面媒体监听未响应/);
});
