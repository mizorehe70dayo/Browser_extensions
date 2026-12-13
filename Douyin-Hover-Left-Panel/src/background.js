'use strict';

if (typeof importScripts === 'function') {
  importScripts('media.js');
}

const DOUYIN_REFERER_RULE_ID = 9101;
const DOUYIN_CDN_DOMAINS = [
  'douyinvod.com',
  'douyinpic.com',
  'bytecdn.cn',
  'zjcdn.com',
  'snssdk.com',
  'ixigua.com',
  'toutiaovod.com',
  'ibytedtos.com',
  'byteimg.com',
  'amemv.com',
  'bytedance.com'
];

const GALLERY_CONCURRENCY = 3;

async function ensureDouyinRefererRule() {
  if (
    typeof chrome === 'undefined' ||
    !chrome.declarativeNetRequest ||
    !chrome.declarativeNetRequest.updateSessionRules
  ) {
    return;
  }
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [DOUYIN_REFERER_RULE_ID],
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
            tabIds: [-1],
            requestDomains: DOUYIN_CDN_DOMAINS,
            resourceTypes: ['xmlhttprequest', 'media', 'image', 'other']
          }
        }
      ]
    });
  } catch (err) {
    console.warn('[DHLP] Failed to install Referer DNR session rule:', err);
  }
}

async function verifyVideoCandidate(url) {
  const response = await fetch(url, {
    headers: { Range: 'bytes=0-63' },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    await response.body?.cancel();
    throw new Error(`Invalid content-type: ${contentType}`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    return true;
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
  return true;
}

async function verifyImageCandidate(url) {
  const response = await fetch(url, {
    headers: { Range: 'bytes=0-31' },
    signal: AbortSignal.timeout(12000)
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  await response.body?.cancel();

  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(`Invalid image content-type: ${contentType}`);
  }

  if (contentType.includes('image/png')) return '.png';
  if (contentType.includes('image/webp')) return '.webp';
  if (contentType.includes('image/gif')) return '.gif';
  if (contentType.includes('image/jpeg') || contentType.includes('image/jpg')) return '.jpg';
  return '';
}

async function downloadVideoAweme(aweme, settings) {
  const MediaApi = globalThis.DouyinMedia;
  if (!MediaApi) throw new Error('媒体解析模块未就绪');

  await ensureDouyinRefererRule();

  const plan = MediaApi.selectBestVideoPlan(aweme, {
    preferH264: settings?.downloadPreferH264 !== false
  });
  if (!plan || plan.candidateUrls.length === 0) {
    throw new Error('未找到可用的视频下载地址');
  }

  let workingUrl = null;
  let lastError = null;
  for (const candidateUrl of plan.candidateUrls) {
    try {
      await verifyVideoCandidate(candidateUrl);
      workingUrl = candidateUrl;
      break;
    } catch (err) {
      lastError = err;
    }
  }

  if (!workingUrl) {
    throw new Error(`所有视频源校验失败（${lastError?.message || '未知错误'}）`);
  }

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

  const downloadId = await chrome.downloads.download({
    url: workingUrl,
    filename,
    saveAs: false,
    conflictAction: 'uniquify'
  });

  return {
    ok: true,
    mediaType: 'video',
    downloadId,
    downloadedCount: 1,
    totalCount: 1,
    failedCount: 0,
    targetPath: filename,
    qualityLabel: plan.qualityLabel,
    codec: plan.codec
  };
}

async function downloadGalleryAweme(aweme, settings, notifyProgress) {
  const MediaApi = globalThis.DouyinMedia;
  if (!MediaApi) throw new Error('媒体解析模块未就绪');

  await ensureDouyinRefererRule();

  const images = Array.isArray(aweme?.images) ? aweme.images : [];
  if (images.length === 0) {
    throw new Error('未找到可用的图文图片列表');
  }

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

      let workingUrl = null;
      let detectedExt = imageItem?.ext || '.jpg';

      for (const candidateUrl of urls) {
        try {
          const mimeExt = await verifyImageCandidate(candidateUrl);
          workingUrl = candidateUrl;
          detectedExt = mimeExt || MediaApi.detectImageExtension(candidateUrl) || '.jpg';
          break;
        } catch {
          // Try next mirror
        }
      }

      if (!workingUrl) {
        failedCount += 1;
        continue;
      }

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

      try {
        await chrome.downloads.download({
          url: workingUrl,
          filename,
          saveAs: false,
          conflictAction: 'uniquify'
        });
        downloadedCount += 1;
        if (!firstTargetPath) {
          firstTargetPath = filename;
        }
        if (typeof notifyProgress === 'function') {
          notifyProgress(downloadedCount, totalCount);
        }
      } catch {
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
  });
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    ensureDouyinRefererRule,
    verifyVideoCandidate,
    verifyImageCandidate,
    downloadVideoAweme,
    downloadGalleryAweme
  };
}
