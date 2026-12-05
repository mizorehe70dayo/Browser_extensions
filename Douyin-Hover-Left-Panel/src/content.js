(function () {
  'use strict';

  const StateApi = globalThis.DouyinHoverState;
  const DomApi = globalThis.DouyinHoverDOM;

  if (!StateApi || !DomApi) return;

  const STORAGE_KEY = 'dhlpSettings';
  const docEl = document.documentElement;

  let bypassTriggerClickGuard = false;
  let bypassNativeCloseGuard = false;
  let bypassEscapeGuard = false;
  let bypassCommentImageClickCapture = false;
  let activeVideoRoot = null;
  let activeSidebarEl = null;
  let pendingSyncTimer = null;
  let pendingPostCloseTimer = null;
  let pinToastTimer = null;
  let imagePreviewEl = null;
  let imagePreviewImgEl = null;
  let imagePreviewLoadedSrc = '';
  let imagePreviewTimer = null;
  let hoveredCommentImg = null;
  let activeHdCapture = null;
  let hdCaptureSeq = 0;
  let refreshScheduled = false;
  let openedByExtension = false;
  let lastPointer = { x: 0, y: 0 };

  const hdImageUrlCache = new Map();
  const noHdLightboxCache = new Set();
  const boundTriggers = new WeakMap();
  const boundSidebars = new WeakSet();
  const activeTriggers = {
    comment: null,
    ai: null,
    author: null
  };

  const controller = StateApi.createHoverController({
    settings: StateApi.DEFAULT_SETTINGS,
    onCommand: handleControllerCommand
  });

  function applySettingsStyles(settings) {
    docEl.classList.toggle('dhlp-enabled', Boolean(settings.enabled));
    docEl.toggleAttribute('data-dhlp-native-share', !settings.cleanShareLink);
    docEl.style.setProperty('--dhlp-panel-width', `${settings.panelWidthPx}px`);
    docEl.style.setProperty('--dhlp-panel-opacity', String(settings.panelOpacity));
    docEl.style.setProperty(
      '--dhlp-panel-blur',
      settings.panelBackdropBlur ? 'blur(18px)' : 'none'
    );
  }

  function updatePanelAnchorMetrics(videoRoot, sidebarEl) {
    const root = videoRoot || activeVideoRoot;
    if (!root) return;

    const triggers = DomApi.findActionTriggers(root);
    const containerEl = (sidebarEl && sidebarEl.offsetParent) || root;
    const containerRect = containerEl.getBoundingClientRect();

    const buttonLefts = [triggers.commentBtn, triggers.avatarBtn, triggers.aiBtn]
      .filter(Boolean)
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.width <= 160 && r.left >= containerRect.left)
      .map((r) => r.left);

    let anchorLeft = buttonLefts.length > 0 ? Math.min(...buttonLefts) : null;
    if (anchorLeft === null && triggers.actionBar) {
      const barRect = triggers.actionBar.getBoundingClientRect();
      if (barRect.width > 0 && barRect.width <= 160) {
        anchorLeft = barRect.left;
      }
    }

    let rightPx = 108;
    if (anchorLeft !== null && containerRect.width > 0) {
      rightPx = Math.max(84, Math.round(containerRect.right - anchorLeft + 12));
      const maxRightPx = Math.max(84, Math.round(containerRect.width - 240));
      rightPx = Math.min(rightPx, maxRightPx);
    }

    const topPx = containerRect.top < 40 ? 60 : 14;
    const bottomPx = 68;

    docEl.style.setProperty('--dhlp-panel-right', `${rightPx}px`);
    docEl.style.setProperty('--dhlp-panel-top', `${topPx}px`);
    docEl.style.setProperty('--dhlp-panel-bottom', `${bottomPx}px`);
  }

  function syncPinButtonState(state) {
    if (!activeSidebarEl) return;
    const pinBtn = activeSidebarEl.querySelector(':scope > [data-dhlp-control="true"] [data-dhlp-role="pin"]');
    if (!pinBtn) return;
    const pinned = Boolean(state && state.isOpen && state.isPinned);
    pinBtn.classList.toggle('is-active', pinned);
    pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    pinBtn.title = pinned
      ? '已钉住当前视频（双击窗口或点击取消）'
      : '钉住到当前视频前窗口（也可双击窗口）';
  }

  function syncRootClasses(state) {
    docEl.classList.toggle('dhlp-panel-open', Boolean(state.isOpen));
    docEl.classList.toggle('dhlp-panel-pinned', Boolean(state.isOpen && state.isPinned));
    syncPinButtonState(state);
  }

  function dispatchClick(el) {
    if (!el) return;
    if (typeof el.click === 'function') {
      el.click();
    } else {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    }
  }

  function runSyntheticTriggerClick(el) {
    if (!el) return;
    bypassTriggerClickGuard = true;
    try {
      dispatchClick(el);
    } finally {
      bypassTriggerClickGuard = false;
    }
  }

  function runSyntheticCloseClick(el) {
    if (!el) return;
    bypassNativeCloseGuard = true;
    try {
      dispatchClick(el);
    } finally {
      bypassNativeCloseGuard = false;
    }
  }

  function clearPendingSyncTimer() {
    if (pendingSyncTimer !== null) {
      clearTimeout(pendingSyncTimer);
      pendingSyncTimer = null;
    }
  }

  function clearPendingPostCloseTimer() {
    if (pendingPostCloseTimer !== null) {
      clearTimeout(pendingPostCloseTimer);
      pendingPostCloseTimer = null;
    }
  }

  function isPointerOverOtherAction() {
    if (typeof document.elementFromPoint !== 'function') return false;
    const hoveredEl = document.elementFromPoint(lastPointer.x, lastPointer.y);
    if (!hoveredEl || typeof hoveredEl.closest !== 'function') return false;
    return Boolean(
      hoveredEl.closest(
        '[data-e2e="video-player-share"], [data-e2e="video-player-collect"], [data-e2e="video-player-digg"], [data-e2e="video-play-more"], .semi-always-dark, .semi-popover, .semi-portal'
      )
    );
  }

  function createPinIconSvg() {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z');
    svg.appendChild(path);
    return svg;
  }

  function clearPinToastTimer() {
    if (pinToastTimer !== null) {
      clearTimeout(pinToastTimer);
      pinToastTimer = null;
    }
  }

  function showPinToast(sidebarEl, isPinned) {
    if (!sidebarEl) return;
    clearPinToastTimer();

    let toast = sidebarEl.querySelector(':scope > [data-dhlp-toast="true"]');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'dhlp-pin-toast';
      toast.setAttribute('data-dhlp-toast', 'true');
      sidebarEl.appendChild(toast);
    }

    toast.textContent = isPinned ? '已钉住当前视频（切换视频自动取消）' : '已取消钉住';
    toast.classList.toggle('is-pinned', Boolean(isPinned));
    toast.classList.add('is-visible');

    pinToastTimer = setTimeout(() => {
      pinToastTimer = null;
      if (toast && toast.isConnected) {
        toast.classList.remove('is-visible');
      }
    }, 1600);
  }

  function togglePinWithFeedback(sidebarEl) {
    const state = controller.getState();
    if (!state.isOpen) return;
    const pinned = controller.togglePin();
    showPinToast(sidebarEl || activeSidebarEl, pinned);
  }

  function clearImagePreviewTimer() {
    if (imagePreviewTimer !== null) {
      clearTimeout(imagePreviewTimer);
      imagePreviewTimer = null;
    }
  }

  function setBoundedCache(map, key, value, maxSize = 200) {
    if (map.has(key)) {
      map.delete(key);
    } else if (map.size >= maxSize) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) map.delete(oldestKey);
    }
    map.set(key, value);
  }

  function addBoundedSet(set, key, maxSize = 200) {
    if (set.has(key)) return;
    if (set.size >= maxSize) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    set.add(key);
  }

  function dispatchGuardedEscape() {
    bypassEscapeGuard = true;
    try {
      const target = document.activeElement || document.body || docEl;
      const evtInit = {
        key: 'Escape',
        code: 'Escape',
        keyCode: 27,
        which: 27,
        bubbles: true,
        cancelable: true
      };
      target.dispatchEvent(new KeyboardEvent('keydown', evtInit));
      target.dispatchEvent(new KeyboardEvent('keyup', evtInit));
    } finally {
      bypassEscapeGuard = false;
    }
  }

  function ensureImagePreviewOverlay() {
    if (imagePreviewEl && imagePreviewEl.isConnected && imagePreviewImgEl) {
      return imagePreviewEl;
    }
    const container = document.createElement('div');
    container.className = 'dhlp-image-preview';
    container.setAttribute('data-dhlp-preview', 'true');
    container.setAttribute('aria-hidden', 'true');

    const img = document.createElement('img');
    img.className = 'dhlp-image-preview__img';
    img.alt = '';
    img.addEventListener('load', () => {
      imagePreviewLoadedSrc = img.getAttribute('src') || img.currentSrc || '';
      if (hoveredCommentImg && container.classList.contains('is-visible')) {
        positionCommentImagePreview(hoveredCommentImg);
      }
    });

    container.appendChild(img);
    (document.body || docEl).appendChild(container);
    imagePreviewEl = container;
    imagePreviewImgEl = img;
    return container;
  }

  function positionCommentImagePreview(sourceImgEl) {
    if (!imagePreviewEl || !imagePreviewImgEl || !sourceImgEl) return;

    const imgRect = sourceImgEl.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return;

    const panelRect = activeSidebarEl ? activeSidebarEl.getBoundingClientRect() : null;
    const vw = window.innerWidth || docEl.clientWidth || 1280;
    const vh = window.innerHeight || docEl.clientHeight || 800;
    const gap = 14;
    const pad = 12;

    const anchorLeft = panelRect && panelRect.width > 0 ? panelRect.left : imgRect.left;
    const anchorRight = panelRect && panelRect.width > 0 ? panelRect.right : imgRect.right;

    const spaceLeft = anchorLeft - gap - 16;
    const spaceRight = vw - anchorRight - gap - 16;
    const placeOnLeft = spaceLeft >= 220 || spaceLeft >= spaceRight;
    const availableWidth = placeOnLeft ? spaceLeft : spaceRight;

    const maxPreviewW = Math.max(200, Math.min(760, availableWidth));
    const maxPreviewH = Math.max(200, Math.min(820, vh - 32));
    const innerMaxW = Math.max(120, maxPreviewW - pad);
    const innerMaxH = Math.max(120, maxPreviewH - pad);

    const currentPreviewSrc = imagePreviewImgEl.getAttribute('src') || '';
    const previewReady =
      Boolean(currentPreviewSrc) &&
      imagePreviewLoadedSrc === currentPreviewSrc &&
      imagePreviewImgEl.naturalWidth > 0 &&
      imagePreviewImgEl.naturalHeight > 0;
    const natW = previewReady
      ? imagePreviewImgEl.naturalWidth
      : sourceImgEl.naturalWidth || imgRect.width || 240;
    const natH = previewReady
      ? imagePreviewImgEl.naturalHeight
      : sourceImgEl.naturalHeight || imgRect.height || 240;

    let drawW = natW;
    let drawH = natH;
    const minDesiredSide = 440;
    if (drawW < minDesiredSide && drawH < minDesiredSide) {
      const upScale = Math.min(4.2, minDesiredSide / Math.max(1, drawW, drawH));
      drawW *= upScale;
      drawH *= upScale;
    }

    const downScale = Math.min(1, innerMaxW / Math.max(1, drawW), innerMaxH / Math.max(1, drawH));
    drawW = Math.max(80, Math.round(drawW * downScale));
    drawH = Math.max(80, Math.round(drawH * downScale));

    const cardW = drawW + pad;
    const cardH = drawH + pad;

    let left = placeOnLeft ? anchorLeft - gap - cardW : anchorRight + gap;
    left = Math.max(12, Math.min(vw - cardW - 12, Math.round(left)));

    const imgCenterY = imgRect.top + imgRect.height / 2;
    let top = Math.round(imgCenterY - cardH / 2);
    top = Math.max(16, Math.min(vh - cardH - 16, top));

    imagePreviewImgEl.style.width = `${drawW}px`;
    imagePreviewImgEl.style.height = `${drawH}px`;
    imagePreviewEl.style.left = `${left}px`;
    imagePreviewEl.style.top = `${top}px`;
  }

  function applyPreviewImageSrc(src) {
    if (!imagePreviewImgEl || !src) return;
    if (imagePreviewImgEl.getAttribute('src') !== src) {
      imagePreviewImgEl.setAttribute('src', src);
    }
    if (hoveredCommentImg) {
      positionCommentImagePreview(hoveredCommentImg);
    }
  }

  function captureHdImageViaLightbox(imgEl, thumbSrc) {
    if (!imgEl || !imgEl.isConnected || !thumbSrc) return;
    if (imgEl.closest && imgEl.closest('a[href]')) return;

    if (activeHdCapture) {
      activeHdCapture.abort(true);
      activeHdCapture = null;
    }

    const seq = (hdCaptureSeq += 1);
    const rootNode = document.body || docEl;
    const vw = window.innerWidth || docEl.clientWidth || 1280;
    const vh = window.innerHeight || docEl.clientHeight || 800;

    let clickTarget = imgEl;
    if (typeof document.elementFromPoint === 'function') {
      const ptEl = document.elementFromPoint(lastPointer.x, lastPointer.y);
      if (
        ptEl &&
        activeSidebarEl &&
        activeSidebarEl.contains(ptEl) &&
        DomApi.findCommentImageTarget(ptEl, activeSidebarEl) === imgEl
      ) {
        clickTarget = ptEl;
      }
    }

    const videoEl = activeVideoRoot ? activeVideoRoot.querySelector('video') : null;
    const wasVideoPlaying = Boolean(videoEl && !videoEl.paused && !videoEl.ended);
    const existingImgs = new Set(Array.from(document.querySelectorAll('img')));
    const hiddenLightboxNodes = new Set();

    let finished = false;
    let settleTimer = null;
    let timeoutTimer = null;
    let blobWaitTimer = null;

    function clearTimers() {
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (blobWaitTimer !== null) {
        clearTimeout(blobWaitTimer);
        blobWaitTimer = null;
      }
    }

    function unhideLightboxNodes() {
      for (const node of hiddenLightboxNodes) {
        if (node && node.removeAttribute) {
          node.removeAttribute('data-dhlp-hidden-lightbox');
        }
      }
    }

    function closeCapturedLightbox() {
      if (hiddenLightboxNodes.size === 0) return;

      for (const node of hiddenLightboxNodes) {
        if (!node || !node.isConnected) continue;
        const closeBtn = DomApi.findLightboxCloseButton(node, { width: vw, height: vh });
        if (closeBtn) {
          dispatchClick(closeBtn);
        }
      }

      setTimeout(() => {
        const stillVisible = Array.from(hiddenLightboxNodes).some((node) => {
          if (!node || !node.isConnected) return false;
          const r = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
          return Boolean(r && r.width > 0 && r.height > 0);
        });
        if (stillVisible) {
          dispatchGuardedEscape();
        }
      }, 40);

      setTimeout(() => {
        unhideLightboxNodes();
        if (wasVideoPlaying && videoEl && videoEl.isConnected && videoEl.paused) {
          videoEl.play().catch(() => {});
        }
      }, 180);
    }

    const observer = new MutationObserver((mutations) => {
      if (finished) return;
      const mutatedImgs = [];
      const modalCheckList = [];

      for (const m of mutations) {
        if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            if (!added || added.nodeType !== 1) continue;
            modalCheckList.push(added);
            if (added.tagName === 'IMG') {
              mutatedImgs.push(added);
            } else if (typeof added.querySelectorAll === 'function') {
              for (const childImg of added.querySelectorAll('img')) {
                mutatedImgs.push(childImg);
              }
            }
          }
          if (m.target && m.target.nodeType === 1) {
            modalCheckList.push(m.target);
          }
        } else if (m.type === 'attributes' && m.target && m.target.nodeType === 1) {
          modalCheckList.push(m.target);
          if (m.target.tagName === 'IMG') {
            mutatedImgs.push(m.target);
          }
        }
      }

      for (const node of modalCheckList) {
        if (
          DomApi.isOverlayModalCandidate(node, {
            sidebarRoot: activeSidebarEl,
            previewEl: imagePreviewEl,
            viewport: { width: vw, height: vh }
          })
        ) {
          hiddenLightboxNodes.add(node);
          node.setAttribute('data-dhlp-hidden-lightbox', 'true');
        }
      }

      const candidateImg = DomApi.findLightboxHighResImg(
        [...hiddenLightboxNodes, ...mutatedImgs],
        {
          thumbSrc,
          sidebarRoot: activeSidebarEl,
          previewEl: imagePreviewEl,
          existingImgs
        }
      );

      if (!candidateImg) return;
      const foundSrc = candidateImg.currentSrc || candidateImg.getAttribute('src') || '';
      if (!foundSrc) return;

      if (foundSrc !== thumbSrc) {
        if (foundSrc.startsWith('blob:')) {
          finished = true;
          observer.disconnect();
          clearTimers();
          if (hoveredCommentImg === imgEl && imagePreviewEl && imagePreviewEl.classList.contains('is-visible')) {
            applyPreviewImageSrc(foundSrc);
          }
          blobWaitTimer = setTimeout(() => {
            blobWaitTimer = null;
            if (activeHdCapture && activeHdCapture.seq === seq) {
              activeHdCapture = null;
            }
            closeCapturedLightbox();
          }, 180);
          return;
        }

        setBoundedCache(hdImageUrlCache, thumbSrc, foundSrc);
        finalize(true);
        if (hoveredCommentImg === imgEl && imagePreviewEl && imagePreviewEl.classList.contains('is-visible')) {
          applyPreviewImageSrc(foundSrc);
        }
      } else if (hiddenLightboxNodes.size > 0 && settleTimer === null) {
        settleTimer = setTimeout(() => {
          settleTimer = null;
          if (finished) return;
          setBoundedCache(hdImageUrlCache, thumbSrc, thumbSrc);
          finalize(true);
        }, 220);
      }
    });

    function finalize(shouldCloseLightbox) {
      if (finished) return;
      finished = true;
      observer.disconnect();
      clearTimers();
      if (activeHdCapture && activeHdCapture.seq === seq) {
        activeHdCapture = null;
      }
      if (shouldCloseLightbox) {
        closeCapturedLightbox();
      } else {
        unhideLightboxNodes();
      }
    }

    activeHdCapture = {
      seq,
      abort(shouldCloseLightbox) {
        finalize(shouldCloseLightbox);
      }
    };

    observer.observe(rootNode, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'src', 'hidden', 'aria-hidden']
    });

    timeoutTimer = setTimeout(() => {
      if (finished) return;
      if (hiddenLightboxNodes.size === 0) {
        addBoundedSet(noHdLightboxCache, thumbSrc);
      }
      finalize(true);
    }, 550);

    bypassCommentImageClickCapture = true;
    try {
      dispatchClick(clickTarget);
    } finally {
      bypassCommentImageClickCapture = false;
    }
  }

  function showCommentImagePreview(imgEl) {
    if (!imgEl || !imgEl.isConnected) return;
    const thumbSrc = imgEl.currentSrc || imgEl.getAttribute('src') || '';
    if (!thumbSrc) return;

    hoveredCommentImg = imgEl;
    const overlay = ensureImagePreviewOverlay();
    const cachedHdSrc = hdImageUrlCache.get(thumbSrc);
    const initialSrc = cachedHdSrc || thumbSrc;

    if (imagePreviewImgEl.getAttribute('src') !== initialSrc) {
      imagePreviewImgEl.setAttribute('src', initialSrc);
    }
    positionCommentImagePreview(imgEl);
    overlay.classList.add('is-visible');

    if (!cachedHdSrc && !noHdLightboxCache.has(thumbSrc)) {
      captureHdImageViaLightbox(imgEl, thumbSrc);
    }
  }

  function hideCommentImagePreview() {
    clearImagePreviewTimer();
    if (activeHdCapture) {
      activeHdCapture.abort(true);
      activeHdCapture = null;
    }
    hoveredCommentImg = null;
    if (imagePreviewEl) {
      imagePreviewEl.classList.remove('is-visible');
    }
  }

  function scheduleCommentImagePreview(imgEl) {
    clearImagePreviewTimer();
    if (!imgEl) {
      hideCommentImagePreview();
      return;
    }
    if (imgEl === hoveredCommentImg && imagePreviewEl && imagePreviewEl.classList.contains('is-visible')) {
      positionCommentImagePreview(imgEl);
      return;
    }
    imagePreviewTimer = setTimeout(() => {
      imagePreviewTimer = null;
      if (!activeSidebarEl || !imgEl.isConnected) return;
      const valid = DomApi.findCommentImageTarget(imgEl, activeSidebarEl);
      if (valid) {
        showCommentImagePreview(valid);
      }
    }, 60);
  }

  function ensureControlBar(sidebarEl) {
    if (!sidebarEl) return null;
    let bar = sidebarEl.querySelector(':scope > [data-dhlp-control="true"]');
    if (bar) {
      syncPinButtonState(controller.getState());
      return bar;
    }

    bar = document.createElement('div');
    bar.className = 'dhlp-control-bar';
    bar.setAttribute('data-dhlp-control', 'true');

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'dhlp-control-btn dhlp-control-btn--pin';
    pinBtn.setAttribute('data-dhlp-role', 'pin');
    pinBtn.setAttribute('aria-pressed', 'false');
    pinBtn.title = '钉住到当前视频前窗口（也可双击窗口）';
    pinBtn.appendChild(createPinIconSvg());

    pinBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePinWithFeedback(sidebarEl);
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dhlp-control-btn dhlp-control-btn--close';
    closeBtn.setAttribute('data-dhlp-role', 'close');
    closeBtn.title = '关闭窗口 (Esc)';
    closeBtn.textContent = '×';

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      controller.closeNow('panel_close_btn');
    });

    bar.appendChild(pinBtn);
    bar.appendChild(closeBtn);
    sidebarEl.appendChild(bar);
    syncPinButtonState(controller.getState());
    return bar;
  }

  function markNativeCloseButton(sidebarEl) {
    if (!sidebarEl) return;
    const existing = sidebarEl.querySelector('[data-dhlp-native-close="true"]');
    if (existing) return;
    const nativeClose = DomApi.findSidebarCloseButton(sidebarEl);
    if (nativeClose && !nativeClose.closest('[data-dhlp-control="true"]')) {
      nativeClose.setAttribute('data-dhlp-native-close', 'true');
    }
  }

  function attachSidebarListeners(sidebarEl) {
    if (!sidebarEl) return;
    activeSidebarEl = sidebarEl;
    sidebarEl.classList.add('dhlp-sidebar-relocated');
    updatePanelAnchorMetrics(activeVideoRoot, sidebarEl);
    requestAnimationFrame(() => updatePanelAnchorMetrics(activeVideoRoot, sidebarEl));
    ensureControlBar(sidebarEl);
    markNativeCloseButton(sidebarEl);

    if (boundSidebars.has(sidebarEl)) return;
    boundSidebars.add(sidebarEl);

    sidebarEl.addEventListener('mouseenter', () => {
      controller.onPanelEnter();
    });

    sidebarEl.addEventListener('mouseleave', () => {
      hideCommentImagePreview();
      controller.onPanelLeave();
    });

    sidebarEl.addEventListener('dblclick', (e) => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (
        target.closest(
          '[data-dhlp-control="true"], input, textarea, select, [contenteditable="true"], a, button, [role="tab"], [data-e2e*="digg" i], [data-e2e*="like" i], [data-e2e*="reply" i]'
        )
      ) {
        return;
      }
      togglePinWithFeedback(sidebarEl);
    });

    sidebarEl.addEventListener('mouseover', (e) => {
      const imgEl = DomApi.findCommentImageTarget(e.target, sidebarEl);
      if (imgEl) {
        scheduleCommentImagePreview(imgEl);
      } else {
        hideCommentImagePreview();
      }
    });

    sidebarEl.addEventListener('mouseout', (e) => {
      if (!hoveredCommentImg && imagePreviewTimer === null) return;
      const nextImg = e.relatedTarget ? DomApi.findCommentImageTarget(e.relatedTarget, sidebarEl) : null;
      if (nextImg && nextImg === hoveredCommentImg) return;
      hideCommentImagePreview();
    });

    sidebarEl.addEventListener(
      'scroll',
      () => {
        if (hoveredCommentImg || imagePreviewTimer !== null) {
          hideCommentImagePreview();
        }
      },
      { passive: true, capture: true }
    );

    sidebarEl.addEventListener(
      'click',
      (e) => {
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-dhlp-control="true"]')) return;

        if (!bypassCommentImageClickCapture && DomApi.findCommentImageTarget(target, sidebarEl)) {
          if (activeHdCapture) {
            activeHdCapture.abort(false);
          }
          clearImagePreviewTimer();
          hoveredCommentImg = null;
          if (imagePreviewEl) {
            imagePreviewEl.classList.remove('is-visible');
          }
          return;
        }

        const tabEl = target.closest('[role="tab"]');
        if (tabEl) {
          hideCommentImagePreview();
          const kind = DomApi.classifyTabElement(tabEl);
          if (kind) {
            controller.onPanelTabClick(kind);
          }
          return;
        }

        const nativeClose = DomApi.findSidebarCloseButton(sidebarEl);
        if (
          nativeClose &&
          (target === nativeClose || nativeClose.contains(target)) &&
          !bypassNativeCloseGuard
        ) {
          controller.closeNow('native_close');
        }
      },
      true
    );
  }

  function detachSidebarVisuals() {
    hideCommentImagePreview();
    clearPinToastTimer();
    if (activeSidebarEl) {
      activeSidebarEl.classList.remove('dhlp-sidebar-relocated');
      const bar = activeSidebarEl.querySelector(':scope > [data-dhlp-control="true"]');
      if (bar) bar.remove();
      const toast = activeSidebarEl.querySelector(':scope > [data-dhlp-toast="true"]');
      if (toast) toast.remove();
      const hiddenClose = activeSidebarEl.querySelector('[data-dhlp-native-close="true"]');
      if (hiddenClose) hiddenClose.removeAttribute('data-dhlp-native-close');
      activeSidebarEl = null;
    }
  }

  function clickSidebarTabIfNeeded(sidebarEl, targetTab) {
    if (!sidebarEl || !targetTab) return false;
    const tabs = DomApi.findSidebarTabs(sidebarEl);
    const tabEl = tabs[targetTab];
    if (!tabEl) return false;
    if (tabEl.getAttribute('aria-selected') !== 'true') {
      dispatchClick(tabEl);
    }
    return true;
  }

  /**
   * Opens or switches Douyin's native sidebar (#videoSideCard) and anchors it
   * immediately to the left of the right-side action buttons.
   */
  function ensureDouyinSidebarOpenAndTab(targetTab, alreadyOpen) {
    clearPendingSyncTimer();
    clearPendingPostCloseTimer();
    if (targetTab !== 'comment') {
      hideCommentImagePreview();
    }
    openedByExtension = true;

    const videoRoot = DomApi.findActiveVideoRoot(document);
    activeVideoRoot = videoRoot;
    updatePanelAnchorMetrics(videoRoot, null);

    if (!alreadyOpen) {
      docEl.classList.remove('dhlp-panel-open');
      docEl.classList.add('dhlp-probing');
    }

    const triggers = DomApi.findActionTriggers(videoRoot);
    let sidebarEl = alreadyOpen
      ? DomApi.findSidebarRoot(videoRoot, document)
      : DomApi.findSidebarRoot(videoRoot, document, { requireNativelyOpen: true });
    let fallbackTriggered = false;
    let retriedToggle = false;

    if (!sidebarEl) {
      if (targetTab === 'ai' && triggers.aiBtn) {
        runSyntheticTriggerClick(triggers.aiBtn);
      } else if (triggers.commentBtn) {
        runSyntheticTriggerClick(triggers.commentBtn);
      }
    }

    let attempts = 0;
    const maxAttempts = 22;

    function pollAndSync() {
      const state = controller.getState();
      if (!state.isOpen) {
        docEl.classList.remove('dhlp-probing');
        return;
      }

      const curRoot = DomApi.findActiveVideoRoot(document);
      activeVideoRoot = curRoot;
      const isAlreadyRelocated = docEl.classList.contains('dhlp-panel-open');
      sidebarEl = isAlreadyRelocated
        ? DomApi.findSidebarRoot(curRoot, document)
        : DomApi.findSidebarRoot(curRoot, document, { requireNativelyOpen: true });

      if (sidebarEl) {
        docEl.classList.remove('dhlp-probing');
        docEl.classList.add('dhlp-panel-open');
        attachSidebarListeners(sidebarEl);
        const switched = clickSidebarTabIfNeeded(sidebarEl, state.activeTab || targetTab);
        if (switched) {
          return;
        }
      } else if (
        targetTab === 'ai' &&
        !fallbackTriggered &&
        attempts >= 4 &&
        triggers.commentBtn
      ) {
        fallbackTriggered = true;
        runSyntheticTriggerClick(triggers.commentBtn);
      } else if (
        !retriedToggle &&
        attempts === 8 &&
        triggers.commentBtn
      ) {
        retriedToggle = true;
        runSyntheticTriggerClick(triggers.commentBtn);
      }

      attempts += 1;
      if (attempts < maxAttempts) {
        pendingSyncTimer = setTimeout(pollAndSync, attempts < 6 ? 40 : 85);
      } else {
        docEl.classList.remove('dhlp-probing');
      }
    }

    pollAndSync();
  }

  function closeNativeSidebarElement(sidebarEl, videoRoot, forceFallbackToggle) {
    if (!sidebarEl || !DomApi.isSidebarPopulated(sidebarEl)) return false;

    if (!forceFallbackToggle) {
      const nativeClose = DomApi.findSidebarCloseButton(sidebarEl);
      if (nativeClose) {
        runSyntheticCloseClick(nativeClose);
        return true;
      }
    }

    const triggers = DomApi.findActionTriggers(videoRoot);
    const activeNativeTab = DomApi.getActiveSidebarTab(sidebarEl);
    if (activeNativeTab === 'comment' && triggers.commentBtn) {
      runSyntheticTriggerClick(triggers.commentBtn);
      return true;
    }
    if (activeNativeTab === 'ai' && triggers.aiBtn) {
      runSyntheticTriggerClick(triggers.aiBtn);
      return true;
    }

    const tabs = DomApi.findSidebarTabs(sidebarEl);
    if (tabs.comment && triggers.commentBtn) {
      dispatchClick(tabs.comment);
      setTimeout(() => {
        if (!controller.getState().isOpen) {
          runSyntheticTriggerClick(triggers.commentBtn);
        }
      }, 30);
      return true;
    }
    return false;
  }

  function scheduleSinglePostCloseCheck(delayMs) {
    clearPendingPostCloseTimer();
    pendingPostCloseTimer = setTimeout(() => {
      pendingPostCloseTimer = null;
      if (controller.getState().isOpen || !controller.getSettings().enabled) return;
      if (isPointerOverOtherAction()) return;

      const curRoot = DomApi.findActiveVideoRoot(document);
      docEl.classList.add('dhlp-probing');
      const leakedSidebar = DomApi.findSidebarRoot(curRoot, document, { requireNativelyOpen: true });
      docEl.classList.remove('dhlp-probing');

      if (leakedSidebar) {
        closeNativeSidebarElement(leakedSidebar, curRoot, true);
      }
      openedByExtension = false;
    }, delayMs);
  }

  function closeDouyinSidebar() {
    clearPendingSyncTimer();
    docEl.classList.remove('dhlp-probing');
    const videoRoot = DomApi.findActiveVideoRoot(document);
    const prevSidebar = activeSidebarEl;
    const currentSidebar = DomApi.findSidebarRoot(videoRoot, document);

    closeNativeSidebarElement(currentSidebar, videoRoot, false);
    if (prevSidebar && prevSidebar !== currentSidebar) {
      closeNativeSidebarElement(prevSidebar, videoRoot, false);
    }

    detachSidebarVisuals();
    scheduleSinglePostCloseCheck(160);
  }

  function handleControllerCommand(cmd) {
    if (cmd.type === 'CLOSE_PANEL') {
      // Close native sidebar while it is still visible before CSS hides it.
      closeDouyinSidebar();
      syncRootClasses(cmd.state);
      return;
    }

    if (cmd.type === 'OPEN_PANEL') {
      if (cmd.wasOpen) {
        syncRootClasses(cmd.state);
      }
      ensureDouyinSidebarOpenAndTab(cmd.tab, Boolean(cmd.wasOpen));
      return;
    }

    syncRootClasses(cmd.state);

    switch (cmd.type) {
      case 'SETTINGS_UPDATED':
        applySettingsStyles(cmd.settings);
        break;
      case 'STATE_CHANGE':
        break;
    }
  }

  function isTriggerOnActiveVideo(el, kind) {
    if (kind && activeTriggers[kind] !== el) return false;
    if (!activeVideoRoot) return true;
    return activeVideoRoot.contains(el);
  }

  function bindTriggerElement(el, tabKind) {
    const prev = activeTriggers[tabKind];
    if (prev && prev !== el) {
      prev.removeAttribute('data-dhlp-trigger');
    }
    activeTriggers[tabKind] = el || null;

    if (!el) return;
    el.setAttribute('data-dhlp-trigger', tabKind);
    if (boundTriggers.get(el) === tabKind) return;

    const alreadyBound = boundTriggers.has(el);
    boundTriggers.set(el, tabKind);

    if (alreadyBound) return;

    el.addEventListener('mouseenter', (e) => {
      const currentKind = boundTriggers.get(el);
      if (!currentKind || !isTriggerOnActiveVideo(el, currentKind)) return;
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
        lastPointer = { x: e.clientX, y: e.clientY };
      }
      controller.onTriggerEnter(currentKind);
    });

    el.addEventListener('mouseleave', (e) => {
      const currentKind = boundTriggers.get(el);
      if (!currentKind || !isTriggerOnActiveVideo(el, currentKind)) return;
      const triggerRect = el.getBoundingClientRect();
      const panelRect = activeSidebarEl ? activeSidebarEl.getBoundingClientRect() : null;
      controller.onTriggerLeave(currentKind, {
        triggerRect,
        panelRect,
        pointer: { x: e.clientX, y: e.clientY },
        exitPoint: { ...lastPointer }
      });
    });

    el.addEventListener(
      'click',
      (e) => {
        const currentKind = boundTriggers.get(el);
        if (bypassTriggerClickGuard || !currentKind || !isTriggerOnActiveVideo(el, currentKind)) return;

        const outcome = controller.onTriggerClick(currentKind);
        if (outcome.preventDefault) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
        }
      },
      true
    );
  }

  function refreshActiveVideoBindings() {
    refreshScheduled = false;
    const videoRoot = DomApi.findActiveVideoRoot(document);
    activeVideoRoot = videoRoot;

    const videoKey = DomApi.computeVideoKey(videoRoot, document);
    const changeResult = controller.onVideoChange(videoKey);
    if (changeResult.changed && openedByExtension && !controller.getState().isOpen) {
      scheduleSinglePostCloseCheck(260);
    }

    if (!videoRoot) return;

    const triggers = DomApi.findActionTriggers(videoRoot);
    bindTriggerElement(triggers.commentBtn, 'comment');
    bindTriggerElement(triggers.aiBtn, 'ai');
    bindTriggerElement(triggers.avatarBtn, 'author');

    const state = controller.getState();
    if (state.isOpen && docEl.classList.contains('dhlp-panel-open')) {
      const sidebarEl = DomApi.findSidebarRoot(videoRoot, document);
      if (sidebarEl) {
        attachSidebarListeners(sidebarEl);
      } else {
        detachSidebarVisuals();
        updatePanelAnchorMetrics(videoRoot, null);
      }
    }

    if (
      hoveredCommentImg &&
      (!hoveredCommentImg.isConnected || !activeSidebarEl || !activeSidebarEl.contains(hoveredCommentImg))
    ) {
      hideCommentImagePreview();
    }
  }

  function scheduleRefresh() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    requestAnimationFrame(refreshActiveVideoBindings);
  }

  function setupGlobalListeners() {
    document.addEventListener(
      'mousemove',
      (e) => {
        lastPointer = { x: e.clientX, y: e.clientY };
        const panelRect = activeSidebarEl ? activeSidebarEl.getBoundingClientRect() : null;
        controller.onPointerMove(e.clientX, e.clientY, panelRect, Date.now());
      },
      { passive: true }
    );

    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && !bypassEscapeGuard) {
          controller.onEscape();
        }
      },
      true
    );

    document.addEventListener(
      'mousedown',
      (e) => {
        const state = controller.getState();
        if (!state.isOpen || state.isPinned) return;
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (activeSidebarEl && activeSidebarEl.contains(target)) return;
        if (target.closest('[data-dhlp-trigger], .semi-portal, [role="listbox"], [role="menu"]')) return;
        controller.onOutsideClick();
      },
      true
    );

    const observer = new MutationObserver(() => {
      scheduleRefresh();
    });
    observer.observe(document.body || docEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-e2e', 'aria-selected']
    });

    window.addEventListener('resize', scheduleRefresh, { passive: true });
    window.addEventListener('scroll', scheduleRefresh, { passive: true, capture: true });
    window.addEventListener('popstate', scheduleRefresh);

    const origPushState = history.pushState;
    if (typeof origPushState === 'function') {
      history.pushState = function () {
        const ret = origPushState.apply(this, arguments);
        scheduleRefresh();
        return ret;
      };
    }
  }

  function initStorage() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.get({ [STORAGE_KEY]: StateApi.DEFAULT_SETTINGS }, (items) => {
        const loaded = StateApi.normalizeSettings(items[STORAGE_KEY]);
        controller.updateSettings(loaded);
        applySettingsStyles(loaded);
      });

      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === 'sync' && changes[STORAGE_KEY]) {
          const updated = StateApi.normalizeSettings(changes[STORAGE_KEY].newValue);
          controller.updateSettings(updated);
          applySettingsStyles(updated);
        }
      });
    } else {
      applySettingsStyles(controller.getSettings());
    }
  }

  initStorage();
  setupGlobalListeners();
  refreshActiveVideoBindings();
})();
