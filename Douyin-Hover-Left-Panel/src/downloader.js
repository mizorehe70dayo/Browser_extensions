(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DouyinNativeDownloader = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'dhlpSettings';
  const FAB_POS_KEY = 'dhlpFabPosition';
  const DRAG_THRESHOLD_PX = 6;
  const VIEWPORT_MARGIN_PX = 12;
  const RESOLVE_TIMEOUT_MS = 1600;

  function safeQuery(rootEl, selector) {
    if (!rootEl || typeof rootEl.querySelector !== 'function') return null;
    try {
      return rootEl.querySelector(selector);
    } catch {
      return null;
    }
  }

  function safeQueryAll(rootEl, selector) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return [];
    try {
      return Array.from(rootEl.querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  function isInsideSidebar(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(
      el.closest('#videoSideCard, #videoSideBar, #relatedVideoCard, [data-e2e="comment-list"]')
    );
  }

  function extractAwemeIdFromPathname(pathname) {
    const match = String(pathname || '').match(/\/(?:video|note)\/(\d{6,})/);
    return match ? match[1] : '';
  }

  function extractActivePostHint(videoRoot, doc) {
    let awemeId = '';
    let author = '';
    let title = '';
    let videoSrc = '';

    if (videoRoot) {
      const attrId =
        videoRoot.getAttribute?.('data-e2e-vid') ||
        videoRoot.getAttribute?.('data-aweme-id') ||
        safeQuery(videoRoot, '[data-e2e-vid]')?.getAttribute?.('data-e2e-vid') ||
        safeQuery(videoRoot, '[data-aweme-id]')?.getAttribute?.('data-aweme-id');
      if (attrId && /^\d{6,}$/.test(String(attrId).trim())) {
        awemeId = String(attrId).trim();
      }

      if (!awemeId) {
        const cls = typeof videoRoot.className === 'string' ? videoRoot.className : '';
        const clsMatch = cls.match(/\bvideo_(\d{6,})\b/);
        if (clsMatch) awemeId = clsMatch[1];
      }

      const authorEl = safeQuery(videoRoot, '[data-e2e="feed-video-nickname"], a[href*="/user/"]');
      if (authorEl) {
        author = String(authorEl.textContent || '')
          .trim()
          .replace(/^@+/, '');
      }

      const descEl = safeQuery(videoRoot, '[data-e2e="video-desc"]');
      if (descEl) {
        title = String(descEl.textContent || '').trim();
      }

      const videoEl = safeQuery(videoRoot, 'video');
      if (videoEl) {
        videoSrc = String(videoEl.currentSrc || videoEl.getAttribute?.('src') || '').trim();
      }
    }

    if (!awemeId && doc && doc.location) {
      awemeId = extractAwemeIdFromPathname(doc.location.pathname);
    }

    return { awemeId, author, title, videoSrc };
  }

  function findLikeButton(videoRoot) {
    if (!videoRoot) return null;
    const selectors = [
      '[data-e2e="video-player-digg"]',
      '[data-e2e="feed-like"]',
      '[data-e2e="feed-like-icon"]'
    ];
    for (const sel of selectors) {
      const matches = safeQueryAll(videoRoot, sel);
      for (const el of matches) {
        if (!isInsideSidebar(el)) {
          return el;
        }
      }
    }
    return null;
  }

  function isRedLikeColor(colorValue) {
    const val = String(colorValue || '').trim().toLowerCase();
    if (!val) return false;
    if (
      val.includes('#fe2c55') ||
      val.includes('#ff2c55') ||
      val.includes('#f9355c') ||
      val.includes('#ff3b5c')
    ) {
      return true;
    }
    const rgbMatch = val.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (rgbMatch) {
      const r = Number(rgbMatch[1]);
      const g = Number(rgbMatch[2]);
      const b = Number(rgbMatch[3]);
      return r >= 220 && g <= 90 && b >= 55 && b <= 125;
    }
    return false;
  }

  /**
   * Returns:
   * - true: confirmed already liked
   * - false: confirmed not liked
   * - null: indeterminate
   */
  function getLikeButtonState(likeBtn) {
    if (!likeBtn) return null;

    const e2eState = String(likeBtn.getAttribute?.('data-e2e-state') || '').trim().toLowerCase();
    if (e2eState) {
      if (e2eState === 'video-player-is-digged' || /(?:^|[-_])is[-_]?digged(?:$|[-_])/.test(e2eState)) {
        return true;
      }
      if (e2eState === 'video-player-no-digged' || /(?:^|[-_])(?:no|un)[-_]?digged(?:$|[-_])/.test(e2eState)) {
        return false;
      }
    }

    const ariaPressed = String(likeBtn.getAttribute?.('aria-pressed') || '').trim().toLowerCase();
    if (ariaPressed === 'true') return true;
    if (ariaPressed === 'false') return false;

    const ariaLabel = String(
      likeBtn.getAttribute?.('aria-label') || likeBtn.getAttribute?.('title') || ''
    ).trim();
    if (/取消点赞|已点赞|已赞/.test(ariaLabel)) return true;

    // Inspect inner SVG path fills for active Douyin red heart
    const svgNodes = safeQueryAll(likeBtn, 'svg, path, use');
    for (const node of svgNodes) {
      const fillAttr = node.getAttribute?.('fill');
      if (isRedLikeColor(fillAttr)) return true;
      if (typeof globalThis.getComputedStyle === 'function') {
        try {
          const computed = globalThis.getComputedStyle(node);
          if (isRedLikeColor(computed.fill) || isRedLikeColor(computed.color)) {
            return true;
          }
        } catch {
          // ignore
        }
      }
    }

    return null;
  }

  function tryAutoLikeActivePost(videoRoot, aweme) {
    const likeBtn = findLikeButton(videoRoot);
    if (!likeBtn) {
      return { status: 'button_not_found' };
    }

    const domLiked = getLikeButtonState(likeBtn);
    if (domLiked === true) {
      return { status: 'already_liked' };
    }

    // If DOM state could not be determined and cached aweme says already liked, skip to avoid unliking
    if (domLiked === null && aweme && aweme.userDigged === true) {
      return { status: 'already_liked' };
    }

    if (typeof likeBtn.click === 'function') {
      likeBtn.click();
    } else if (typeof likeBtn.dispatchEvent === 'function' && typeof MouseEvent === 'function') {
      likeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    } else {
      return { status: 'click_unsupported' };
    }

    return { status: 'liked' };
  }

  function clampFabPosition(x, y, width, height, viewportWidth, viewportHeight) {
    const vw = Math.max(200, Number(viewportWidth) || 1280);
    const vh = Math.max(200, Number(viewportHeight) || 720);
    const w = Math.max(36, Number(width) || 52);
    const h = Math.max(36, Number(height) || 52);
    const maxX = Math.max(VIEWPORT_MARGIN_PX, vw - w - VIEWPORT_MARGIN_PX);
    const maxY = Math.max(VIEWPORT_MARGIN_PX, vh - h - VIEWPORT_MARGIN_PX);
    return {
      x: Math.round(Math.min(maxX, Math.max(VIEWPORT_MARGIN_PX, Number(x) || 0))),
      y: Math.round(Math.min(maxY, Math.max(VIEWPORT_MARGIN_PX, Number(y) || 0)))
    };
  }

  function buildDomFallbackMedia(videoRoot, hint) {
    const MediaApi = globalThis.DouyinMedia;
    if (!videoRoot || !MediaApi) return null;

    // 1. Check for slide gallery images directly in active container
    const slideImgs = safeQueryAll(
      videoRoot,
      '.swiper-slide img, [data-e2e="slide-item"] img, .focusPanel img'
    ).filter((img) => {
      if (isInsideSidebar(img)) return false;
      const src = img.currentSrc || img.getAttribute?.('src') || '';
      if (!MediaApi.isValidHttpUrl(src)) return false;
      if (typeof img.closest === 'function' && img.closest('a[href*="/user/"], [data-e2e="video-avatar"]')) {
        return false;
      }
      const rect = typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0 && (rect.width < 120 || rect.height < 120)) {
        return false;
      }
      return true;
    });

    if (slideImgs.length > 0) {
      const seen = new Set();
      const images = [];
      for (const img of slideImgs) {
        const src = (img.currentSrc || img.getAttribute?.('src') || '').trim();
        if (!src || seen.has(src)) continue;
        seen.add(src);
        images.push({
          index: images.length + 1,
          urls: [src],
          width: Number(img.naturalWidth) || 0,
          height: Number(img.naturalHeight) || 0,
          ext: MediaApi.detectImageExtension(src),
          liveVideoUrls: []
        });
      }
      if (images.length > 0) {
        return {
          awemeId: hint?.awemeId || String(Date.now()),
          type: 'gallery',
          author: hint?.author || '',
          title: hint?.title || '',
          createTime: 0,
          userDigged: false,
          videoStreams: [],
          images
        };
      }
    }

    // 2. Check for direct non-blob <video> / <source> HTTP(S) URLs
    const urls = [];
    const videoEl = safeQuery(videoRoot, 'video');
    if (videoEl) {
      const candidates = [
        videoEl.currentSrc,
        videoEl.getAttribute?.('src'),
        ...safeQueryAll(videoEl, 'source').map((s) => s.getAttribute?.('src'))
      ];
      for (const raw of candidates) {
        if (MediaApi.isValidHttpUrl(raw) && !urls.includes(raw)) {
          urls.push(raw);
        }
      }
    }

    if (urls.length > 0) {
      const width = Number(videoEl?.videoWidth) || 0;
      const height = Number(videoEl?.videoHeight) || 0;
      return {
        awemeId: hint?.awemeId || String(Date.now()),
        type: 'video',
        author: hint?.author || '',
        title: hint?.title || '',
        createTime: 0,
        userDigged: false,
        videoStreams: [
          {
            urls,
            width,
            height,
            bitRate: 0,
            dataSize: 0,
            fps: 0,
            codec: 'h264',
            gearName: 'dom_fallback',
            qualityLabel: MediaApi.formatQualityLabel(width, height, '')
          }
        ],
        images: []
      };
    }

    return null;
  }

  function createDownloadSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.classList.add('dhlp-dl-fab__icon');

    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M12 3v12');
    const p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'm7 11 5 5 5-5');
    const p3 = document.createElementNS(ns, 'path');
    p3.setAttribute('d', 'M5 20h14');

    svg.appendChild(p1);
    svg.appendChild(p2);
    svg.appendChild(p3);
    return svg;
  }

  function initBrowserDownloader() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const StateApi = globalThis.DouyinHoverState;
    const DomApi = globalThis.DouyinHoverDOM;
    const MediaApi = globalThis.DouyinMedia;
    if (!MediaApi) return;

    let settings = StateApi
      ? StateApi.normalizeSettings(StateApi.DEFAULT_SETTINGS)
      : {
          downloadButtonEnabled: true,
          downloadAutoLike: false,
          downloadPreferH264: true,
          downloadSubdir: 'Douyin',
          videoFilenameTemplate: '{author}_{title}_{aweme_id}',
          galleryFolderTemplate: '{author}_{title}_{aweme_id}',
          galleryImageTemplate: '{index}'
        };

    let fabEl = null;
    let fabBadgeEl = null;
    let toastEl = null;
    let toastTimer = null;
    let isDownloading = false;
    let activeDownloadReqId = null;
    let savedPosRatio = null;
    let statusResetTimer = null;
    let lastPreviewKey = '';
    let previewRefreshScheduled = false;

    const pendingResolveMap = new Map();

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (
        event.source !== window ||
        event.origin !== location.origin ||
        !msg ||
        msg.source !== 'dhlp-page' ||
        msg.type !== 'resolved-media'
      ) {
        return;
      }
      const resolver = pendingResolveMap.get(msg.requestId);
      if (resolver) {
        pendingResolveMap.delete(msg.requestId);
        resolver(msg.media || null);
      }
    });

    function requestMediaFromPage(hint) {
      return new Promise((resolve) => {
        const requestId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const timerId = setTimeout(() => {
          pendingResolveMap.delete(requestId);
          resolve(null);
        }, RESOLVE_TIMEOUT_MS);

        pendingResolveMap.set(requestId, (media) => {
          clearTimeout(timerId);
          resolve(media);
        });

        window.postMessage(
          {
            source: 'dhlp-content',
            type: 'resolve-media',
            requestId,
            awemeId: hint?.awemeId || '',
            author: hint?.author || '',
            title: hint?.title || '',
            videoSrc: hint?.videoSrc || ''
          },
          location.origin
        );
      });
    }

    function ensureToast() {
      if (toastEl && toastEl.isConnected) return toastEl;
      const el = document.createElement('div');
      el.className = 'dhlp-dl-toast';
      el.setAttribute('data-dhlp-dl-toast', 'true');
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      (document.body || document.documentElement).appendChild(el);
      toastEl = el;
      return el;
    }

    function showToast(text, variant = 'info', durationMs = 3000) {
      const el = ensureToast();
      if (toastTimer !== null) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      el.textContent = text;
      el.classList.remove('is-success', 'is-error');
      if (variant === 'success') el.classList.add('is-success');
      if (variant === 'error') el.classList.add('is-error');
      el.classList.add('is-visible');

      if (durationMs > 0) {
        toastTimer = setTimeout(() => {
          toastTimer = null;
          if (toastEl && toastEl.isConnected) {
            toastEl.classList.remove('is-visible');
          }
        }, durationMs);
      }
    }

    function getDefaultFabCoords() {
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const width = fabEl?.offsetWidth || 50;
      const height = fabEl?.offsetHeight || 50;
      return clampFabPosition(vw - width - 24, Math.round(vh * 0.26), width, height, vw, vh);
    }

    function applyFabPosition() {
      if (!fabEl) return;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      const width = fabEl.offsetWidth || 50;
      const height = fabEl.offsetHeight || 50;

      let coords;
      if (
        savedPosRatio &&
        Number.isFinite(savedPosRatio.leftRatio) &&
        Number.isFinite(savedPosRatio.topRatio)
      ) {
        coords = clampFabPosition(
          savedPosRatio.leftRatio * vw,
          savedPosRatio.topRatio * vh,
          width,
          height,
          vw,
          vh
        );
      } else {
        coords = getDefaultFabCoords();
      }

      fabEl.style.left = `${coords.x}px`;
      fabEl.style.top = `${coords.y}px`;
    }

    function saveFabPosition(x, y) {
      const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
      const vh = window.innerHeight || document.documentElement.clientHeight || 720;
      savedPosRatio = {
        leftRatio: Math.max(0, Math.min(1, x / vw)),
        topRatio: Math.max(0, Math.min(1, y / vh))
      };
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ [FAB_POS_KEY]: savedPosRatio });
      }
    }

    function resetFabPosition() {
      savedPosRatio = null;
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.remove(FAB_POS_KEY);
      }
      applyFabPosition();
    }

    function setFabState(state, badgeText) {
      if (!fabEl) return;
      fabEl.classList.toggle('is-loading', state === 'loading');
      fabEl.classList.toggle('is-done', state === 'done');
      fabEl.classList.toggle('is-error', state === 'error');
      if (fabBadgeEl && typeof badgeText === 'string') {
        fabBadgeEl.textContent = badgeText;
        fabBadgeEl.classList.toggle('is-visible', badgeText.length > 0);
      }
    }

    async function refreshFabBadgeForActivePost() {
      previewRefreshScheduled = false;
      if (!fabEl || !settings.downloadButtonEnabled || isDownloading) return;
      const videoRoot = DomApi ? DomApi.findActiveVideoRoot(document) : null;
      const hint = extractActivePostHint(videoRoot, document);
      const key = `${hint.awemeId}|${hint.author}|${hint.title.slice(0, 24)}`;
      if (!hint.awemeId && !hint.title) {
        fabEl.title = '点击下载当前视频/图文 · 按住拖动可移动位置';
        return;
      }
      if (key === lastPreviewKey) return;
      lastPreviewKey = key;

      const media = await requestMediaFromPage(hint);
      if (isDownloading || !fabEl) return;

      if (media?.type === 'gallery') {
        const count = media.images?.length || 0;
        setFabState('idle', count > 0 ? `${count}图` : '图文');
        fabEl.title = `点击下载图文（共 ${count} 张原图到独立文件夹） · 按住拖动可移动`;
      } else if (media?.type === 'video') {
        const plan = MediaApi.selectBestVideoPlan(media, {
          preferH264: settings.downloadPreferH264
        });
        const label = plan?.qualityLabel || '视频';
        setFabState('idle', label);
        fabEl.title = `点击下载最高质量视频（${label}） · 按住拖动可移动`;
      } else {
        setFabState('idle', '');
        fabEl.title = '点击下载当前视频/图文 · 按住拖动可移动位置';
      }
    }

    function schedulePreviewRefresh() {
      if (previewRefreshScheduled || !settings.downloadButtonEnabled) return;
      previewRefreshScheduled = true;
      requestAnimationFrame(refreshFabBadgeForActivePost);
    }

    async function handleDownloadClick() {
      if (isDownloading) return;
      isDownloading = true;
      if (statusResetTimer !== null) {
        clearTimeout(statusResetTimer);
        statusResetTimer = null;
      }

      const videoRoot = DomApi ? DomApi.findActiveVideoRoot(document) : null;
      const hint = extractActivePostHint(videoRoot, document);

      setFabState('loading', '...');
      showToast('正在解析最高质量媒体资源...', 'info', 6000);

      try {
        let media = await requestMediaFromPage(hint);
        if (!media) {
          media = buildDomFallbackMedia(videoRoot, hint);
        }

        if (!media) {
          setFabState('error', '失败');
          showToast('未捕获到当前作品媒体数据，请刷新页面或切换一次视频后再试', 'error', 3600);
          return;
        }

        // Fill missing metadata from DOM if API lacked it
        const enrichedMedia = {
          ...media,
          author: media.author || hint.author || '',
          title: media.title || hint.title || ''
        };

        if (enrichedMedia.type === 'gallery') {
          const total = enrichedMedia.images?.length || 0;
          setFabState('loading', `0/${total}`);
          showToast(`正在下载图文（共 ${total} 张原图）...`, 'info', 10000);
        }

        const requestId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        activeDownloadReqId = requestId;

        const res = await chrome.runtime.sendMessage({
          type: 'DHLP_DOWNLOAD_AWEME',
          requestId,
          aweme: enrichedMedia,
          settings: {
            downloadPreferH264: settings.downloadPreferH264,
            downloadSubdir: settings.downloadSubdir,
            videoFilenameTemplate: settings.videoFilenameTemplate,
            galleryFolderTemplate: settings.galleryFolderTemplate,
            galleryImageTemplate: settings.galleryImageTemplate
          }
        });

        activeDownloadReqId = null;

        if (!res || !res.ok) {
          setFabState('error', '失败');
          showToast(`下载失败：${res?.error || '未知错误'}`, 'error', 3800);
          return;
        }

        let likeSuffix = '';
        if (settings.downloadAutoLike) {
          const likeOutcome = tryAutoLikeActivePost(videoRoot, enrichedMedia);
          if (likeOutcome.status === 'liked') {
            likeSuffix = ' · 已自动点赞';
          } else if (likeOutcome.status === 'already_liked') {
            likeSuffix = ' · 已赞';
          }
        }

        setFabState('done', '完成');
        if (res.mediaType === 'gallery') {
          const failPart = res.failedCount > 0 ? `（${res.failedCount} 张失败）` : '';
          showToast(
            `图文已保存 ${res.downloadedCount}/${res.totalCount} 张至 ${res.targetPath}${failPart}${likeSuffix}`,
            'success',
            4000
          );
        } else {
          showToast(
            `视频（${res.qualityLabel}）已开始保存至 ${res.targetPath}${likeSuffix}`,
            'success',
            3800
          );
        }
      } catch (err) {
        activeDownloadReqId = null;
        setFabState('error', '失败');
        const msg = /Extension context invalidated/i.test(String(err?.message || err))
          ? '扩展已更新，请刷新当前页面后重试'
          : `下载异常：${err?.message || '请稍后重试'}`;
        showToast(msg, 'error', 3800);
      } finally {
        isDownloading = false;
        statusResetTimer = setTimeout(() => {
          statusResetTimer = null;
          lastPreviewKey = '';
          setFabState('idle', '');
          schedulePreviewRefresh();
        }, 2200);
      }
    }

    function ensureFab() {
      if (fabEl && fabEl.isConnected) return fabEl;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dhlp-dl-fab';
      btn.setAttribute('data-dhlp-dl-fab', 'true');
      btn.setAttribute('aria-label', '下载当前抖音视频或图文');
      btn.title = '点击下载当前视频/图文 · 按住拖动可移动位置';

      btn.appendChild(createDownloadSvg());

      const badge = document.createElement('span');
      badge.className = 'dhlp-dl-fab__badge';
      btn.appendChild(badge);

      let dragging = false;
      let pointerActive = false;
      let startX = 0;
      let startY = 0;
      let origLeft = 0;
      let origTop = 0;

      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        pointerActive = true;
        dragging = false;
        startX = e.clientX;
        startY = e.clientY;
        const rect = btn.getBoundingClientRect();
        origLeft = rect.left;
        origTop = rect.top;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      });

      btn.addEventListener('pointermove', (e) => {
        if (!pointerActive) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
          dragging = true;
          btn.classList.add('is-dragging');
        }
        if (dragging) {
          const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
          const vh = window.innerHeight || document.documentElement.clientHeight || 720;
          const clamped = clampFabPosition(
            origLeft + dx,
            origTop + dy,
            btn.offsetWidth,
            btn.offsetHeight,
            vw,
            vh
          );
          btn.style.left = `${clamped.x}px`;
          btn.style.top = `${clamped.y}px`;
        }
      });

      const finishPointer = (e, cancelled) => {
        if (!pointerActive) return;
        pointerActive = false;
        try {
          btn.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        if (dragging) {
          btn.classList.remove('is-dragging');
          const rect = btn.getBoundingClientRect();
          saveFabPosition(rect.left, rect.top);
          dragging = false;
          return;
        }
        if (!cancelled) {
          handleDownloadClick();
        }
      };

      btn.addEventListener('pointerup', (e) => finishPointer(e, false));
      btn.addEventListener('pointercancel', (e) => finishPointer(e, true));
      btn.addEventListener('mousedown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });

      (document.body || document.documentElement).appendChild(btn);
      fabEl = btn;
      fabBadgeEl = badge;
      applyFabPosition();
      return btn;
    }

    function syncVisibility() {
      if (settings.downloadButtonEnabled) {
        const btn = ensureFab();
        btn.classList.remove('is-hidden');
        applyFabPosition();
        schedulePreviewRefresh();
      } else if (fabEl) {
        fabEl.classList.add('is-hidden');
      }
    }

    function applySettings(raw) {
      settings = StateApi ? StateApi.normalizeSettings(raw) : { ...settings, ...(raw || {}) };
      lastPreviewKey = '';
      syncVisibility();
    }

    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local?.get({ [FAB_POS_KEY]: null }, (items) => {
        if (items && items[FAB_POS_KEY]) {
          savedPosRatio = items[FAB_POS_KEY];
          applyFabPosition();
        }
      });

      chrome.storage.sync?.get(
        { [STORAGE_KEY]: StateApi ? StateApi.DEFAULT_SETTINGS : settings },
        (items) => {
          applySettings(items[STORAGE_KEY]);
        }
      );

      chrome.storage.onChanged?.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes[STORAGE_KEY]) {
          applySettings(changes[STORAGE_KEY].newValue);
        }
        if (areaName === 'local' && changes[FAB_POS_KEY]) {
          savedPosRatio = changes[FAB_POS_KEY].newValue || null;
          applyFabPosition();
        }
      });
    } else {
      syncVisibility();
    }

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message) => {
        if (!message || typeof message.type !== 'string') return;
        if (message.type === 'DHLP_RESET_FAB_POS') {
          resetFabPosition();
          showToast('已重置悬浮下载按钮位置', 'info', 1800);
        } else if (
          message.type === 'DHLP_DOWNLOAD_PROGRESS' &&
          message.requestId === activeDownloadReqId &&
          isDownloading
        ) {
          setFabState('loading', `${message.done}/${message.total}`);
        }
      });
    }

    window.addEventListener('resize', applyFabPosition, { passive: true });
    window.addEventListener('scroll', schedulePreviewRefresh, { passive: true, capture: true });
    window.addEventListener('popstate', schedulePreviewRefresh);

    const observer = new MutationObserver(() => {
      schedulePreviewRefresh();
    });
    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-e2e', 'data-e2e-vid']
    });
  }

  initBrowserDownloader();

  return {
    extractAwemeIdFromPathname,
    extractActivePostHint,
    findLikeButton,
    isRedLikeColor,
    getLikeButtonState,
    tryAutoLikeActivePost,
    clampFabPosition,
    buildDomFallbackMedia
  };
});
