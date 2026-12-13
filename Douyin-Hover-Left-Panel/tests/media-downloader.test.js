const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_SETTINGS, normalizeSettings } = require('../src/state.js');
const Media = require('../src/media.js');
const Downloader = require('../src/downloader.js');

test('normalizeSettings applies native download defaults and sanitizes paths', () => {
  const defaults = normalizeSettings();
  assert.deepEqual(defaults, DEFAULT_SETTINGS);
  assert.equal(defaults.downloadButtonEnabled, true);
  assert.equal(defaults.downloadAutoLike, false);
  assert.equal(defaults.downloadPreferH264, true);
  assert.equal(defaults.downloadSubdir, 'Douyin');
  assert.equal(defaults.videoFilenameTemplate, '{author}_{title}_{aweme_id}');
  assert.equal(defaults.galleryFolderTemplate, '{author}_{title}_{aweme_id}');
  assert.equal(defaults.galleryImageTemplate, '{index}');

  const custom = normalizeSettings({
    downloadButtonEnabled: false,
    downloadAutoLike: true,
    downloadPreferH264: false,
    downloadSubdir: '..\\Douyin\\{type}/{author}/',
    videoFilenameTemplate: '  {date}_{author}_{quality}  ',
    galleryFolderTemplate: '../{author}_{title}',
    galleryImageTemplate: '{title}_{index}'
  });
  assert.equal(custom.downloadButtonEnabled, false);
  assert.equal(custom.downloadAutoLike, true);
  assert.equal(custom.downloadPreferH264, false);
  assert.equal(custom.downloadSubdir, 'Douyin/{type}/{author}');
  assert.equal(custom.videoFilenameTemplate, '{date}_{author}_{quality}');
  assert.equal(custom.galleryFolderTemplate, '{author}_{title}');
  assert.equal(custom.galleryImageTemplate, '{title}_{index}');

  // Empty downloadSubdir is allowed (saves directly under browser default download folder)
  assert.equal(normalizeSettings({ downloadSubdir: '' }).downloadSubdir, '');
});

test('parsePayload extracts video multi-bitrate and gallery images from API JSON and RENDER_DATA', () => {
  const apiPayload = JSON.stringify({
    aweme_list: [
      {
        aweme_id: '7412345678901234567',
        aweme_type: 0,
        desc: '2011年卖3000美元的外星人 #硬件',
        create_time: 1700000000,
        user_digged: 0,
        author: { nickname: 'Tony的科技宇宙' },
        video: {
          width: 1920,
          height: 1080,
          bit_rate: [
            {
              gear_name: 'normal_720_0',
              bit_rate: 1331000,
              is_h265: 0,
              FPS: 30,
              play_addr: {
                width: 1280,
                height: 720,
                data_size: 112000000,
                url_list: ['https://v3-web.douyinvod.com/720p.mp4']
              }
            },
            {
              gear_name: 'adapt_1080_h265',
              bit_rate: 2200000,
              is_h265: 1,
              FPS: 30,
              play_addr: {
                width: 1920,
                height: 1080,
                data_size: 96000000,
                url_list: ['https://v3-web.douyinvod.com/1080p_h265.mp4']
              }
            },
            {
              gear_name: 'adapt_1080_h264',
              bit_rate: 1816000,
              is_h265: 0,
              FPS: 30,
              play_addr: {
                width: 1920,
                height: 1080,
                data_size: 153000000,
                url_list: [
                  'https://v3-web.douyinvod.com/1080p_h264_1.mp4',
                  'https://v26-web.douyinvod.com/1080p_h264_2.mp4'
                ]
              }
            }
          ]
        }
      },
      {
        aweme_id: '7499999999999999999',
        aweme_type: 68,
        desc: '一组高清壁纸分享',
        create_time: 1700100000,
        user_digged: 1,
        author: { nickname: '@壁纸君' },
        images: [
          {
            width: 1080,
            height: 1920,
            url_list: [
              'https://p3-sign.douyinpic.com/pic1.heic',
              'https://p3-sign.douyinpic.com/pic1.jpeg'
            ]
          },
          {
            width: 1080,
            height: 1920,
            download_url_list: ['https://p3-sign.douyinpic.com/pic2.png'],
            url_list: ['https://p3-sign.douyinpic.com/pic2.webp']
          }
        ]
      }
    ]
  });

  const awemes = Media.parsePayload(apiPayload);
  assert.equal(awemes.length, 2);

  const video = awemes.find((a) => a.awemeId === '7412345678901234567');
  assert.equal(video.type, 'video');
  assert.equal(video.author, 'Tony的科技宇宙');

  // With preferH264=true: same 1080p resolution picks H.264 first, keeping H.265 as fallback
  const planH264 = Media.selectBestVideoPlan(video, { preferH264: true });
  assert.equal(planH264.codec, 'h264');
  assert.equal(planH264.qualityLabel, '1080p');
  assert.equal(planH264.candidateUrls[0], 'https://v3-web.douyinvod.com/1080p_h264_1.mp4');
  assert.ok(planH264.candidateUrls.includes('https://v3-web.douyinvod.com/1080p_h265.mp4'));

  // With preferH264=false: picks highest bitrate 1080p stream (H.265 here)
  const planMax = Media.selectBestVideoPlan(video, { preferH264: false });
  assert.equal(planMax.codec, 'h265');
  assert.equal(planMax.candidateUrls[0], 'https://v3-web.douyinvod.com/1080p_h265.mp4');

  // Gallery item prefers jpeg/png over heic/webp
  const gallery = awemes.find((a) => a.awemeId === '7499999999999999999');
  assert.equal(gallery.type, 'gallery');
  assert.equal(gallery.author, '壁纸君');
  assert.equal(gallery.userDigged, true);
  assert.equal(gallery.images.length, 2);
  assert.equal(gallery.images[0].urls[0], 'https://p3-sign.douyinpic.com/pic1.jpeg');
  assert.equal(gallery.images[0].ext, '.jpg');
  assert.equal(gallery.images[1].urls[0], 'https://p3-sign.douyinpic.com/pic2.png');
  assert.equal(gallery.images[1].ext, '.png');

  // Also parses URL-encoded RENDER_DATA payloads
  const encoded = encodeURIComponent(
    JSON.stringify({
      app: {
        videoDetail: {
          aweme_id: '7488888888888888888',
          desc: '首屏直达详情页视频',
          author: { nickname: 'SSR作者' },
          video: {
            play_addr: { width: 1080, height: 1920, url_list: ['https://v3.douyinvod.com/ssr.mp4'] }
          }
        }
      }
    })
  );
  const ssrItems = Media.parsePayload(encoded);
  assert.equal(ssrItems.length, 1);
  assert.equal(ssrItems[0].awemeId, '7488888888888888888');
});

test('selectBestVideoPlan picks higher resolution H.265 over lower resolution H.264 even when preferH264 is true', () => {
  const aweme = {
    awemeId: '7411111111111111111',
    type: 'video',
    videoStreams: [
      {
        urls: ['https://v3.douyinvod.com/1080_h264.mp4'],
        width: 1920,
        height: 1080,
        bitRate: 1800000,
        codec: 'h264',
        qualityLabel: '1080p'
      },
      {
        urls: ['https://v3.douyinvod.com/4k_h265.mp4'],
        width: 3840,
        height: 2160,
        bitRate: 6000000,
        codec: 'h265',
        qualityLabel: '4K'
      }
    ]
  };
  const plan = Media.selectBestVideoPlan(aweme, { preferH264: true });
  assert.equal(plan.qualityLabel, '4K');
  assert.equal(plan.candidateUrls[0], 'https://v3.douyinvod.com/4k_h265.mp4');
});

test('buildVideoDownloadPath and buildGalleryImagePath render custom fields safely', () => {
  const now = new Date(2026, 11, 13, 18, 25, 9);
  const videoPath = Media.buildVideoDownloadPath({
    subdir: 'Douyin/{type}/{author}',
    videoFilenameTemplate: '{date}_{title}_{quality}_{aweme_id}',
    context: {
      author: '@Tony:科技/宇宙',
      title: '外星人电脑? <评测>|*',
      awemeId: '741234567890',
      quality: '1080p',
      now
    }
  });
  assert.equal(
    videoPath,
    'Douyin/视频/Tony_科技_宇宙/2026-12-13_外星人电脑_ _评测_1080p_741234567890.mp4'
  );

  const galleryImgPath = Media.buildGalleryImagePath({
    subdir: 'Douyin/{type}',
    galleryFolderTemplate: '{author}_{title}',
    galleryImageTemplate: '{index}_{aweme_id}',
    index: 3,
    ext: '.png',
    context: {
      author: 'CON',
      title: '壁纸合集.',
      awemeId: '749999999999',
      now
    }
  });
  assert.equal(galleryImgPath, 'Douyin/图文/CON_壁纸合集/03_749999999999.png');

  // Reserved Windows folder segment alone gets guarded
  const guarded = Media.buildGalleryImagePath({
    subdir: 'NUL',
    galleryFolderTemplate: 'CON',
    galleryImageTemplate: 'AUX',
    index: 1,
    ext: '.jpg',
    context: { awemeId: '1', now }
  });
  assert.equal(guarded, '_NUL/_CON/_AUX.jpg');
});

test('tryAutoLikeActivePost clicks only unliked posts and never unlikes already-liked posts', () => {
  function makeLikeRoot({ state, ariaPressed, ariaLabel, svgFill }) {
    let clicks = 0;
    const svgNode = svgFill ? { getAttribute: (k) => (k === 'fill' ? svgFill : null) } : null;
    const likeBtn = {
      closest: () => null,
      getAttribute(name) {
        if (name === 'data-e2e-state') return state ?? null;
        if (name === 'aria-pressed') return ariaPressed ?? null;
        if (name === 'aria-label') return ariaLabel ?? null;
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes('svg') && svgNode) return [svgNode];
        return [];
      },
      click() {
        clicks += 1;
      }
    };
    const root = {
      querySelectorAll(sel) {
        if (sel === '[data-e2e="video-player-digg"]') return [likeBtn];
        return [];
      }
    };
    return { root, getClicks: () => clicks };
  }

  // Case 1: Explicitly unliked -> clicks once
  const unliked = makeLikeRoot({ state: 'video-player-no-digged' });
  assert.deepEqual(Downloader.tryAutoLikeActivePost(unliked.root, { userDigged: false }), {
    status: 'liked'
  });
  assert.equal(unliked.getClicks(), 1);

  // Case 2: Explicitly already liked via data-e2e-state -> does NOT click
  const liked = makeLikeRoot({ state: 'video-player-is-digged' });
  assert.deepEqual(Downloader.tryAutoLikeActivePost(liked.root, { userDigged: false }), {
    status: 'already_liked'
  });
  assert.equal(liked.getClicks(), 0);

  // Case 3: Red heart SVG fill -> does NOT click
  const redHeart = makeLikeRoot({ svgFill: '#fe2c55' });
  assert.deepEqual(Downloader.tryAutoLikeActivePost(redHeart.root, { userDigged: false }), {
    status: 'already_liked'
  });
  assert.equal(redHeart.getClicks(), 0);

  // Case 4: Indeterminate DOM + cached userDigged=true -> does NOT click
  const cachedLiked = makeLikeRoot({});
  assert.deepEqual(Downloader.tryAutoLikeActivePost(cachedLiked.root, { userDigged: true }), {
    status: 'already_liked'
  });
  assert.equal(cachedLiked.getClicks(), 0);
});

test('clampFabPosition keeps draggable floating button inside viewport margins', () => {
  assert.deepEqual(Downloader.clampFabPosition(-100, -50, 48, 48, 1280, 720), { x: 12, y: 12 });
  assert.deepEqual(Downloader.clampFabPosition(2000, 1500, 48, 48, 1280, 720), { x: 1220, y: 660 });
  assert.equal(Downloader.extractAwemeIdFromPathname('/video/7412345678901234567'), '7412345678901234567');
  assert.equal(Downloader.extractAwemeIdFromPathname('/note/7499999999999999999'), '7499999999999999999');
});

test('background downloadVideoAweme falls back on 403/HTML mirrors and downloads verified MP4', async () => {
  const origFetch = globalThis.fetch;
  const origChrome = globalThis.chrome;
  const downloads = [];
  const dnrCalls = [];

  globalThis.DouyinMedia = Media;
  globalThis.chrome = {
    declarativeNetRequest: {
      async updateSessionRules(cfg) {
        dnrCalls.push(cfg);
      }
    },
    downloads: {
      async download(opts) {
        downloads.push(opts);
        return downloads.length;
      }
    }
  };

  function makeMockResponse({ ok = true, status = 200, contentType = 'video/mp4', bytes = [] }) {
    let readOnce = false;
    return {
      ok,
      status,
      headers: {
        get(name) {
          return name.toLowerCase() === 'content-type' ? contentType : null;
        }
      },
      body: {
        getReader() {
          return {
            async read() {
              if (readOnce) return { done: true, value: undefined };
              readOnce = true;
              return { done: false, value: new Uint8Array(bytes) };
            },
            async cancel() {}
          };
        },
        async cancel() {}
      }
    };
  }

  // Valid MP4 header: 4 size bytes + 'ftyp' + 'isom'
  const mp4Bytes = [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];
  globalThis.fetch = async (url) => {
    if (url.includes('broken403')) {
      return makeMockResponse({ ok: false, status: 403 });
    }
    if (url.includes('htmlpage')) {
      return makeMockResponse({ ok: true, status: 200, contentType: 'text/html', bytes: [60, 104, 116, 109, 108, 62] });
    }
    if (url.includes('good.mp4')) {
      return makeMockResponse({ ok: true, status: 200, contentType: 'video/mp4', bytes: mp4Bytes });
    }
    if (url.includes('img1')) {
      return makeMockResponse({ ok: true, status: 200, contentType: 'image/jpeg' });
    }
    if (url.includes('img2')) {
      return makeMockResponse({ ok: true, status: 200, contentType: 'image/png' });
    }
    return makeMockResponse({ ok: false, status: 404 });
  };

  try {
    delete require.cache[require.resolve('../src/background.js')];
    const bg = require('../src/background.js');

    const videoRes = await bg.downloadVideoAweme(
      {
        awemeId: '741234567890',
        type: 'video',
        author: '测试作者',
        title: '高画质视频',
        videoStreams: [
          {
            urls: [
              'https://v3.douyinvod.com/broken403.mp4',
              'https://v3.douyinvod.com/htmlpage.mp4',
              'https://v3.douyinvod.com/good.mp4'
            ],
            width: 1920,
            height: 1080,
            bitRate: 2000000,
            codec: 'h264',
            qualityLabel: '1080p'
          }
        ]
      },
      {
        downloadSubdir: 'Douyin',
        videoFilenameTemplate: '{author}_{title}_{quality}'
      }
    );

    assert.equal(videoRes.ok, true);
    assert.equal(videoRes.mediaType, 'video');
    assert.equal(videoRes.targetPath, 'Douyin/测试作者_高画质视频_1080p.mp4');
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].url, 'https://v3.douyinvod.com/good.mp4');
    assert.ok(dnrCalls.length >= 1);

    // Gallery download saves all images into dedicated folder
    const progressEvents = [];
    const galleryRes = await bg.downloadGalleryAweme(
      {
        awemeId: '749999999999',
        type: 'gallery',
        author: '图集作者',
        title: '风景合集',
        images: [
          { index: 1, urls: ['https://p3.douyinpic.com/broken404.jpg', 'https://p3.douyinpic.com/img1.jpg'], ext: '.jpg' },
          { index: 2, urls: ['https://p3.douyinpic.com/img2.png'], ext: '.png' }
        ]
      },
      {
        downloadSubdir: 'Douyin/图文',
        galleryFolderTemplate: '{author}_{title}',
        galleryImageTemplate: '{index}'
      },
      (done, total) => progressEvents.push([done, total])
    );

    assert.equal(galleryRes.ok, true);
    assert.equal(galleryRes.mediaType, 'gallery');
    assert.equal(galleryRes.downloadedCount, 2);
    assert.equal(galleryRes.totalCount, 2);
    assert.equal(galleryRes.failedCount, 0);
    assert.equal(galleryRes.targetPath, 'Douyin/图文/图集作者_风景合集');
    assert.equal(progressEvents.length, 2);
    assert.deepEqual(
      downloads.slice(1).map((d) => d.filename).sort(),
      [
        'Douyin/图文/图集作者_风景合集/01.jpg',
        'Douyin/图文/图集作者_风景合集/02.png'
      ]
    );
  } finally {
    globalThis.fetch = origFetch;
    globalThis.chrome = origChrome;
  }
});

test('author cleanup strips invisible chars before @ and video URL list prefers direct CDN over play redirect', () => {
  const path = Media.buildVideoDownloadPath({
    subdir: 'Douyin',
    videoFilenameTemplate: '{author}_{title}_{aweme_id}',
    context: {
      author: '\u200b @ACC',
      title: '#甜美纯欲风 叮~',
      awemeId: '7718668385819900133'
    }
  });
  assert.equal(path, 'Douyin/ACC_#甜美纯欲风 叮~_7718668385819900133.mp4');

  const aweme = Media.normalizeAweme({
    aweme_id: '7718668385819900133',
    desc: 'test',
    author: { nickname: ' @ACC' },
    video: {
      play_addr: {
        width: 720,
        height: 1280,
        url_list: [
          'https://www.douyin.com/aweme/v1/play/?video_id=abc',
          'https://v26-web.douyinvod.com/direct_video.mp4'
        ]
      }
    }
  });
  assert.equal(aweme.author, 'ACC');
  const plan = Media.selectBestVideoPlan(aweme);
  assert.equal(plan.candidateUrls[0], 'https://v26-web.douyinvod.com/direct_video.mp4');
  assert.equal(plan.candidateUrls[1], 'https://www.douyin.com/aweme/v1/play/?video_id=abc');
});

test('direct download failing with HTML/SERVER_FORBIDDEN erases stub and succeeds via offscreen blob fallback', async () => {
  const origFetch = globalThis.fetch;
  const origChrome = globalThis.chrome;
  const downloads = [];
  const erasedIds = [];
  const revokedUrls = [];
  const listeners = new Set();
  const itemStates = new Map();
  let offscreenCreated = 0;

  globalThis.DouyinMedia = Media;
  globalThis.chrome = {
    declarativeNetRequest: {
      async updateSessionRules() {}
    },
    offscreen: {
      async createDocument() {
        offscreenCreated += 1;
      }
    },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      async getContexts() {
        return offscreenCreated > 0 ? [{ documentUrl: 'chrome-extension://test/src/offscreen.html' }] : [];
      },
      async sendMessage(msg) {
        if (msg.target === 'dhlp-offscreen' && msg.type === 'FETCH_TO_BLOB_URL') {
          return { ok: true, blobUrl: 'blob:chrome-extension://test/video-123', size: 123456 };
        }
        if (msg.target === 'dhlp-offscreen' && msg.type === 'REVOKE_BLOB_URL') {
          revokedUrls.push(msg.blobUrl);
        }
        return { ok: true };
      }
    },
    downloads: {
      onChanged: {
        addListener(fn) {
          listeners.add(fn);
        },
        removeListener(fn) {
          listeners.delete(fn);
        }
      },
      async search({ id }) {
        return itemStates.has(id) ? [itemStates.get(id)] : [];
      },
      async cancel() {},
      async erase({ id }) {
        erasedIds.push(id);
      },
      async download(opts) {
        const id = downloads.length + 1;
        downloads.push({ id, ...opts });
        if (opts.url.startsWith('https://')) {
          // Simulate Chrome hitting 403 text/html on direct download
          itemStates.set(id, { id, state: 'interrupted', error: 'SERVER_FORBIDDEN', mime: 'text/html' });
          setTimeout(() => {
            for (const fn of listeners) {
              fn({ id, state: { current: 'interrupted' }, error: { current: 'SERVER_FORBIDDEN' } });
            }
          }, 10);
        } else {
          itemStates.set(id, { id, state: 'complete', bytesReceived: 123456, mime: 'video/mp4' });
        }
        return id;
      }
    }
  };

  const mp4Bytes = [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    url,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'video/mp4' : null) },
    body: {
      getReader() {
        let done = false;
        return {
          async read() {
            if (done) return { done: true, value: undefined };
            done = true;
            return { done: false, value: new Uint8Array(mp4Bytes) };
          },
          async cancel() {}
        };
      },
      async cancel() {}
    }
  });

  try {
    delete require.cache[require.resolve('../src/background.js')];
    const bg = require('../src/background.js');

    const res = await bg.downloadVideoAweme(
      {
        awemeId: '7718668385819900133',
        type: 'video',
        author: '@ACC',
        title: '#甜美纯欲风 叮~',
        videoStreams: [
          {
            urls: ['https://v26-web.douyinvod.com/blocked_direct.mp4'],
            width: 720,
            height: 1280,
            bitRate: 1200000,
            codec: 'h264',
            qualityLabel: '720p'
          }
        ]
      },
      {
        downloadSubdir: 'Douyin',
        videoFilenameTemplate: '{author}_{title}_{aweme_id}'
      }
    );

    assert.equal(res.ok, true);
    assert.equal(res.downloadMode, 'offscreen_blob');
    assert.equal(res.targetPath, 'Douyin/ACC_#甜美纯欲风 叮~_7718668385819900133.mp4');
    assert.deepEqual(erasedIds, [1]);
    assert.equal(downloads.length, 2);
    assert.equal(downloads[1].url, 'blob:chrome-extension://test/video-123');
    assert.equal(downloads[1].filename, 'Douyin/ACC_#甜美纯欲风 叮~_7718668385819900133.mp4');

    // Completing the blob download triggers automatic URL.revokeObjectURL cleanup
    for (const fn of listeners) {
      fn({ id: 2, state: { current: 'complete' } });
    }
    assert.deepEqual(revokedUrls, ['blob:chrome-extension://test/video-123']);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.chrome = origChrome;
  }
});
