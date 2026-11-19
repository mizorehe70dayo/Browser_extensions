(function () {
  'use strict';

  const StateApi = globalThis.DouyinHoverState;
  const DomApi = globalThis.DouyinHoverDOM;

  if (!StateApi || !DomApi) return;

  const STORAGE_KEY = 'dhlpSettings';
  const docEl = document.documentElement;

  let bypassTriggerClickGuard = false;
  let bypassNativeCloseGuard = false;
  let activeVideoRoot = null;
  let activeSidebarEl = null;
  let pendingSyncTimer = null;
  let pendingPostCloseTimer = null;
  let refreshScheduled = false;
  let openedByExtension = false;
  let lastPointer = { x: 0, y: 0 };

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

  function syncRootClasses(state) {
    docEl.classList.toggle('dhlp-panel-open', Boolean(state.isOpen));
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

  function ensureControlBar(sidebarEl) {
    if (!sidebarEl) return null;
    let bar = sidebarEl.querySelector(':scope > [data-dhlp-control="true"]');
    if (bar) return bar;

    bar = document.createElement('div');
    bar.className = 'dhlp-control-bar';
    bar.setAttribute('data-dhlp-control', 'true');

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'dhlp-control-btn--close';
    closeBtn.setAttribute('data-dhlp-role', 'close');
    closeBtn.title = '关闭窗口 (Esc)';
    closeBtn.textContent = '×';

    closeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      controller.closeNow('panel_close_btn');
    });

    bar.appendChild(closeBtn);
    sidebarEl.appendChild(bar);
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
      controller.onPanelLeave();
    });

    sidebarEl.addEventListener(
      'click',
      (e) => {
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-dhlp-control="true"]')) return;

        const tabEl = target.closest('[role="tab"]');
        if (tabEl) {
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
    if (activeSidebarEl) {
      activeSidebarEl.classList.remove('dhlp-sidebar-relocated');
      const bar = activeSidebarEl.querySelector(':scope > [data-dhlp-control="true"]');
      if (bar) bar.remove();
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
        if (e.key === 'Escape') {
          controller.onEscape();
        }
      },
      true
    );

    document.addEventListener(
      'mousedown',
      (e) => {
        const state = controller.getState();
        if (!state.isOpen) return;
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
