'use strict';

if (typeof importScripts === 'function') {
  importScripts('media.js');
}

const DOUYIN_REFERER_RULE_ID = 9101;
const DYNAMIC_REFERER_RULE_ID = 9102;
const OFFSCREEN_PATH = 'src/offscreen.html';
const DOWNLOAD_HEALTH_TIMEOUT_MS = 5000;
const BLOB_REVOKE_SAFETY_MS = 5 * 60 * 1000;

const DOUYIN_CDN_DOMAINS = [
  'douyin.com',
  'douyinvod.com',
  'douyincdn.com',
  'douyinpic.com',
  'bytecdn.cn',
  'bytefcdnrd.com',
  'bytedtos.com',
  'bytevcloudapi.com',
  'zjcdn.com',
  'snssdk.com',
  'ixigua.com',
  'toutiaovod.com',
  'ibytedtos.com',
  'byteimg.com',
  'amemv.com',
  'bytedance.com',
  'bytedance.net',
  'pstatp.com',
  'tosv.byted.org',
  'volces.com'
];

const DNR_RESOURCE_TYPES = [
  'main_frame',
  'sub_frame',
  'xmlhttprequest',
  'media',
  'image',
  'other'
];

const GALLERY_CONCURRENCY = 3;

let creatingOffscreenPromise = null;
const activeBlobUrlsByDownloadId = new Map();
const extraAllowedHosts = new Set();

function extractHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function ensureDouyinRefererRule(extraUrls) {
  if (
    typeof chrome === 'undefined' ||
    !chrome.declarativeNetRequest ||
    !chrome.declarativeNetRequest.updateSessionRules
  ) {
    return;
  }

  if (Array.isArray(extraUrls)) {
    for (const u of extraUrls) {
      const host = extractHostname(u);
      if (host) extraAllowedHosts.add(host);
    }
    while (extraAllowedHosts.size > 40) {
      const oldest = extraAllowedHosts.values().next().value;
      if (!oldest) break;
      extraAllowedHosts.delete(oldest);
    }
  }

  const allDomains = Array.from(new Set([...DOUYIN_CDN_DOMAINS, ...extraAllowedHosts]));

  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [DOUYIN_REFERER_RULE_ID, DYNAMIC_REFERER_RULE_ID],
      addRules: [
        {
          id: DOUYIN_REFERER_RULE_ID,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              {
                header: 'Referer',
                operation: 'set',
                value: 'https://www.douyin.com/'
              }
            ]
          },
          condition: {
            requestDomains: allDomains,
            resourceTypes: DNR_RESOURCE_TYPES
          }
        }
      ]
    });
  } catch (err) {
    console.warn('[DHLP] Failed to install Referer DNR session rule:', err);
  }
}

async function ensureOffscreenDocument() {
  if (typeof chrome === 'undefined' || !chrome.offscreen || !chrome.offscreen.createDocument) {
    throw new Error('offscreen_unavailable');
  }

  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (existing.length > 0) return;
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_PATH,
        reasons: ['BLOBS'],
        justification: 'Fetch verified Douyin media as a local Blob URL when direct download is blocked by CDN'
      });
    } catch (err) {
      if (!/single offscreen document/i.test(String(err?.message || err))) {
        throw err;
      }
    }
  })();

  try {
    await creatingOffscreenPromise;
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function revokeBlobUrlInOffscreen(blobUrl) {
  if (!blobUrl || typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  try {
    await chrome.runtime.sendMessage({
      target: 'dhlp-offscreen',
      type: 'REVOKE_BLOB_URL',
      blobUrl
    });
  } catch {
    // Offscreen document may already be closed
  }
}

function trackBlobUrlForDownload(downloadId, blobUrl) {
  const timerId = setTimeout(() => {
    if (activeBlobUrlsByDownloadId.has(downloadId)) {
      activeBlobUrlsByDownloadId.delete(downloadId);
      revokeBlobUrlInOffscreen(blobUrl);
    }
  }, BLOB_REVOKE_SAFETY_MS);

  if (timerId && typeof timerId.unref === 'function') {
    timerId.unref();
  }

  activeBlobUrlsByDownloadId.set(downloadId, { blobUrl, timerId });
}

async function verifyVideoCandidate(url) {
  await ensureDouyinRefererRule([url]);
  const response = await fetch(url, {
    headers: { Range: 'bytes=0-63' },
    credentials: 'include',
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }

  const finalUrl = response.url || url;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    await response.body?.cancel();
    throw new Error(`Invalid content-type: ${contentType}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return { finalUrl };
  }

  const prefix = [];
  try {
    while (prefix.length < 12) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        prefix.push(...value.subarray(0, 12 - prefix.length));
      }
    }
  } finally {
    await reader.cancel();
  }

  // Check MP4/ISO BMFF ('ftyp' at offset 4..8) or Matroska/WebM (0x1A 0x45 0xDF 0xA3) or valid video/* MIME
  const isMp4 = prefix.length >= 8 && String.fromCharCode(...prefix.slice(4, 8)) === 'ftyp';
  const isWebm =
    prefix.length >= 4 &&
    prefix[0] === 0x1a &&
    prefix[1] === 0x45 &&
    prefix[2] === 0xdf &&
    prefix[3] === 0xa3;

  if (!isMp4 && !isWebm && !contentType.startsWith('video/') && !contentType.includes('octet-stream')) {
    throw new Error('Response header does not match video binary');
  }

  if (finalUrl !== url) {
    await ensureDouyinRefererRule([finalUrl]);
  }
  return { finalUrl };
}

async function verifyImageCandidate(url) {
  await ensureDouyinRefererRule([url]);
  const response = await fetch(url, {
    headers: { Range: 'bytes=0-31' },
    credentials: 'include',
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }

  const finalUrl = response.url || url;
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  await response.body?.cancel();

  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(`Invalid image content-type: ${contentType}`);
  }

  if (finalUrl !== url) {
    await ensureDouyinRefererRule([finalUrl]);
  }

  let ext = '';
  if (contentType.includes('image/png')) ext = '.png';
  else if (contentType.includes('image/webp')) ext = '.webp';
  else if (contentType.includes('image/gif')) ext = '.gif';
  else if (contentType.includes('image/jpeg') || contentType.includes('image/jpg')) ext = '.jpg';

  return { finalUrl, ext };
}

async function cleanupFailedDownload(downloadId) {
  if (typeof downloadId !== 'number' || typeof chrome === 'undefined' || !chrome.downloads) return;
  try {
    if (chrome.downloads.cancel) {
      await chrome.downloads.cancel(downloadId);
    }
  } catch {
    // May already be interrupted
  }
  try {
    if (chrome.downloads.erase) {
      await chrome.downloads.erase({ id: downloadId });
    }
  } catch {
    // Ignore erase error
  }
}

function isBadDownloadMime(mime) {
  const lower = String(mime || '').toLowerCase();
  return lower.includes('text/html') || lower.includes('application/xhtml');
}

async function inspectDownloadItem(downloadId) {
  if (!chrome?.downloads?.search) return null;
  try {
    const items = await chrome.downloads.search({ id: downloadId });
    return Array.isArray(items) && items.length > 0 ? items[0] : null;
  } catch {
    return null;
  }
}

function waitForDirectDownloadHealth(downloadId) {
  if (!chrome?.downloads?.onChanged || !chrome?.downloads?.search) {
    return Promise.resolve({ ok: true });
  }

  return new Promise((resolve) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      if (pollTimer !== null) clearInterval(pollTimer);
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      try {
        chrome.downloads.onChanged.removeListener(onChanged);
      } catch {
        // ignore
      }
      resolve(outcome);
    };

    const evaluateItem = (item) => {
      if (!item) return;
      if (isBadDownloadMime(item.mime)) {
        finish({ ok: false, error: `Unexpected HTML MIME: ${item.mime}` });
        return;
      }
      if (item.state === 'complete') {
        finish({ ok: true });
        return;
      }
      if (item.state === 'interrupted' || item.error) {
        finish({ ok: false, error: item.error || 'DOWNLOAD_INTERRUPTED' });
        return;
      }
      if (item.state === 'in_progress' && Number(item.bytesReceived) > 0) {
        finish({ ok: true });
      }
    };

    const onChanged = (delta) => {
      if (!delta || delta.id !== downloadId) return;
      if (delta.mime?.current && isBadDownloadMime(delta.mime.current)) {
        finish({ ok: false, error: `Unexpected HTML MIME: ${delta.mime.current}` });
        return;
      }
      if (delta.error?.current) {
        finish({ ok: false, error: delta.error.current });
        return;
      }
      if (delta.state?.current === 'complete') {
        finish({ ok: true });
        return;
      }
      if (delta.state?.current === 'interrupted') {
        finish({ ok: false, error: 'DOWNLOAD_INTERRUPTED' });
        return;
      }
      inspectDownloadItem(downloadId).then(evaluateItem).catch(() => {});
    };

    chrome.downloads.onChanged.addListener(onChanged);

    pollTimer = setInterval(() => {
      inspectDownloadItem(downloadId).then(evaluateItem).catch(() => {});
    }, 250);

    inspectDownloadItem(downloadId).then(evaluateItem).catch(() => {});

    timeoutTimer = setTimeout(async () => {
      const item = await inspectDownloadItem(downloadId);
      if (!item) {
        finish({ ok: true });
        return;
      }
      if (isBadDownloadMime(item.mime) || item.state === 'interrupted' || item.error) {
        finish({ ok: false, error: item.error || 'DIRECT_DOWNLOAD_FAILED' });
        return;
      }
      if (item.state === 'complete' || Number(item.bytesReceived) > 0) {
        finish({ ok: true });
        return;
      }
      finish({ ok: false, error: 'DIRECT_DOWNLOAD_STALLED' });
    }, DOWNLOAD_HEALTH_TIMEOUT_MS);
  });
}

async function downloadViaOffscreenBlob(url, filename, mediaType) {
  await ensureDouyinRefererRule([url]);
  await ensureOffscreenDocument();

  const blobRes = await chrome.runtime.sendMessage({
    target: 'dhlp-offscreen',
    type: 'FETCH_TO_BLOB_URL',
    url,
    mediaType
  });

  if (!blobRes || !blobRes.ok || !blobRes.blobUrl) {
    throw new Error(blobRes?.error || 'offscreen_blob_failed');
  }

  try {
    const downloadId = await chrome.downloads.download({
      url: blobRes.blobUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    trackBlobUrlForDownload(downloadId, blobRes.blobUrl);
    return downloadId;
  } catch (err) {
    await revokeBlobUrlInOffscreen(blobRes.blobUrl);
    throw err;
  }
}

async function downloadUrlWithFallback(url, filename, mediaType) {
  await ensureDouyinRefererRule([url]);

  // Tier 1: Fast native streaming download via chrome.downloads
  let directId = null;
  let directError = null;
  try {
    directId = await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    const health = await waitForDirectDownloadHealth(directId);
    if (health.ok) {
      return { downloadId: directId, mode: 'direct' };
    }
    directError = health.error || 'direct_download_failed';
    await cleanupFailedDownload(directId);
  } catch (err) {
    directError = err?.message || 'direct_download_error';
    if (directId !== null) {
      await cleanupFailedDownload(directId);
    }
  }

  // Tier 2: Offscreen document fetch -> local Blob URL -> chrome.downloads
  try {
    const blobDownloadId = await downloadViaOffscreenBlob(url, filename, mediaType);
    return { downloadId: blobDownloadId, mode: 'offscreen_blob' };
  } catch (blobErr) {
    throw new Error(`直连失败(${directError})，兜底拉取失败(${blobErr?.message || '未知错误'})`);
  }
}

async function downloadVideoAweme(aweme, settings) {
  const MediaApi = globalThis.DouyinMedia;
  if (!MediaApi) throw new Error('媒体解析模块未就绪');

  const plan = MediaApi.selectBestVideoPlan(aweme, {
    preferH264: settings?.downloadPreferH264 !== false
  });
  if (!plan || plan.candidateUrls.length === 0) {
    throw new Error('未找到可用的视频下载地址');
  }

  await ensureDouyinRefererRule(plan.candidateUrls);

  const filename = MediaApi.buildVideoDownloadPath({
    subdir: settings?.downloadSubdir ?? 'Douyin',
    videoFilenameTemplate: settings?.videoFilenameTemplate ?? '{author}_{title}_{aweme_id}',
    context: {
      author: aweme.author,
      title: aweme.title,
      awemeId: aweme.awemeId,
      createTime: aweme.createTime,
      quality: plan.qualityLabel,
      now: new Date()
    }
  });

  let lastError = null;
  for (const candidateUrl of plan.candidateUrls) {
    try {
      const probe = await verifyVideoCandidate(candidateUrl);
      const targetUrl = probe?.finalUrl || candidateUrl;
      const dl = await downloadUrlWithFallback(targetUrl, filename, 'video');
      return {
        ok: true,
        mediaType: 'video',
        downloadId: dl.downloadId,
        downloadMode: dl.mode,
        downloadedCount: 1,
        totalCount: 1,
        failedCount: 0,
        targetPath: filename,
        qualityLabel: plan.qualityLabel,
        codec: plan.codec
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(`所有视频源下载失败（${lastError?.message || '未知错误'}）`);
}

async function downloadGalleryAweme(aweme, settings, notifyProgress) {
  const MediaApi = globalThis.DouyinMedia;
  if (!MediaApi) throw new Error('媒体解析模块未就绪');

  const images = Array.isArray(aweme?.images) ? aweme.images : [];
  if (images.length === 0) {
    throw new Error('未找到可用的图文图片列表');
  }

  await ensureDouyinRefererRule(images.flatMap((img) => img?.urls || []));

  const now = new Date();
  const totalCount = images.length;
  let downloadedCount = 0;
  let failedCount = 0;
  let firstTargetPath = '';
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < totalCount) {
      const currentPos = nextIdx;
      nextIdx += 1;
      const imageItem = images[currentPos];
      const urls = Array.isArray(imageItem?.urls) ? imageItem.urls : [];

      let saved = false;
      for (const candidateUrl of urls) {
        try {
          const probe = await verifyImageCandidate(candidateUrl);
          const targetUrl = probe?.finalUrl || candidateUrl;
          const detectedExt = probe?.ext || MediaApi.detectImageExtension(targetUrl) || '.jpg';

          const filename = MediaApi.buildGalleryImagePath({
            subdir: settings?.downloadSubdir ?? 'Douyin',
            galleryFolderTemplate: settings?.galleryFolderTemplate ?? '{author}_{title}_{aweme_id}',
            galleryImageTemplate: settings?.galleryImageTemplate ?? '{index}',
            index: currentPos + 1,
            ext: detectedExt,
            context: {
              author: aweme.author,
              title: aweme.title,
              awemeId: aweme.awemeId,
              createTime: aweme.createTime,
              quality: '原图',
              now
            }
          });

          await downloadUrlWithFallback(targetUrl, filename, 'image');
          saved = true;
          downloadedCount += 1;
          if (!firstTargetPath) {
            firstTargetPath = filename;
          }
          if (typeof notifyProgress === 'function') {
            notifyProgress(downloadedCount, totalCount);
          }
          break;
        } catch {
          // Try next mirror
        }
      }

      if (!saved) {
        failedCount += 1;
      }
    }
  }

  const workerCount = Math.min(GALLERY_CONCURRENCY, totalCount);
  const runners = [];
  for (let i = 0; i < workerCount; i += 1) {
    runners.push(worker());
  }
  await Promise.all(runners);

  if (downloadedCount === 0) {
    throw new Error('图文图片全部下载失败，请稍后重试');
  }

  const folderPath = firstTargetPath.includes('/')
    ? firstTargetPath.slice(0, firstTargetPath.lastIndexOf('/'))
    : firstTargetPath;

  return {
    ok: true,
    mediaType: 'gallery',
    downloadedCount,
    totalCount,
    failedCount,
    targetPath: folderPath,
    qualityLabel: '原图'
  };
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled?.addListener(() => {
    ensureDouyinRefererRule();
  });
  chrome.runtime.onStartup?.addListener(() => {
    ensureDouyinRefererRule();
  });

  chrome.runtime.onMessage?.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== 'DHLP_DOWNLOAD_AWEME') return false;

    (async () => {
      try {
        const aweme = message.aweme;
        const settings = message.settings || {};
        const tabId = sender?.tab?.id;

        const notifyProgress = (done, total) => {
          if (typeof tabId === 'number' && chrome.tabs?.sendMessage) {
            chrome.tabs
              .sendMessage(tabId, {
                type: 'DHLP_DOWNLOAD_PROGRESS',
                requestId: message.requestId,
                done,
                total
              })
              .catch(() => {});
          }
        };

        const result =
          aweme?.type === 'gallery'
            ? await downloadGalleryAweme(aweme, settings, notifyProgress)
            : await downloadVideoAweme(aweme, settings);

        sendResponse(result);
      } catch (err) {
        sendResponse({
          ok: false,
          error: err?.message || '下载失败'
        });
      }
    })();

    return true;
  });
}

if (typeof chrome !== 'undefined' && chrome.downloads && chrome.downloads.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    if (delta.error) {
      console.warn('[DHLP] Download interrupted:', delta.id, delta.error.current);
    }
    const state = delta.state?.current;
    if (state === 'complete' || state === 'interrupted') {
      const tracked = activeBlobUrlsByDownloadId.get(delta.id);
      if (tracked) {
        clearTimeout(tracked.timerId);
        activeBlobUrlsByDownloadId.delete(delta.id);
        revokeBlobUrlInOffscreen(tracked.blobUrl);
      }
    }
  });
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    ensureDouyinRefererRule,
    verifyVideoCandidate,
    verifyImageCandidate,
    waitForDirectDownloadHealth,
    downloadUrlWithFallback,
    downloadVideoAweme,
    downloadGalleryAweme
  };
}
