(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DouyinHoverState = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    cleanShareLink: true,
    hoverDelayMs: 150,
    crossGraceMs: 500,
    outsideTriangleGraceMs: 80,
    panelLeaveGraceMs: 200,
    panelWidthPx: 480,
    panelOpacity: 0.9,
    panelBackdropBlur: true,
    downloadButtonEnabled: true,
    downloadAutoLike: false,
    downloadPreferH264: true,
    downloadSubdir: 'Douyin',
    videoFilenameTemplate: '{author}_{title}_{aweme_id}',
    galleryFolderTemplate: '{author}_{title}_{aweme_id}',
    galleryImageTemplate: '{index}'
  });

  const VALID_TABS = new Set(['comment', 'ai', 'author', 'related']);

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, num));
  }

  function normalizePathSetting(raw, fallback, allowEmpty) {
    if (typeof raw !== 'string') return fallback;
    const segments = raw
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.trim())
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .map((seg) =>
        seg
          .replace(/[\r\n\t]+/g, ' ')
          .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
          .trim()
          .replace(/^[.\s]+|[.\s]+$/g, '')
      )
      .filter(Boolean);
    const joined = segments.join('/').slice(0, 140);
    if (!joined && !allowEmpty) return fallback;
    return joined;
  }

  function normalizeTemplateSetting(raw, fallback) {
    if (typeof raw !== 'string') return fallback;
    const cleaned = raw
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .slice(0, 160);
    return cleaned || fallback;
  }

  function normalizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: input.enabled === undefined ? DEFAULT_SETTINGS.enabled : Boolean(input.enabled),
      cleanShareLink: input.cleanShareLink === undefined
        ? DEFAULT_SETTINGS.cleanShareLink
        : Boolean(input.cleanShareLink),
      hoverDelayMs: clampNumber(input.hoverDelayMs, 0, 1000, DEFAULT_SETTINGS.hoverDelayMs),
      crossGraceMs: clampNumber(input.crossGraceMs, 150, 3000, DEFAULT_SETTINGS.crossGraceMs),
      outsideTriangleGraceMs: clampNumber(
        input.outsideTriangleGraceMs,
        0,
        500,
        DEFAULT_SETTINGS.outsideTriangleGraceMs
      ),
      panelLeaveGraceMs: clampNumber(
        input.panelLeaveGraceMs,
        50,
        2000,
        DEFAULT_SETTINGS.panelLeaveGraceMs
      ),
      panelWidthPx: clampNumber(input.panelWidthPx, 300, 760, DEFAULT_SETTINGS.panelWidthPx),
      panelOpacity: clampNumber(input.panelOpacity, 0.4, 1, DEFAULT_SETTINGS.panelOpacity),
      panelBackdropBlur:
        input.panelBackdropBlur === undefined
          ? DEFAULT_SETTINGS.panelBackdropBlur
          : Boolean(input.panelBackdropBlur),
      downloadButtonEnabled:
        input.downloadButtonEnabled === undefined
          ? DEFAULT_SETTINGS.downloadButtonEnabled
          : Boolean(input.downloadButtonEnabled),
      downloadAutoLike:
        input.downloadAutoLike === undefined
          ? DEFAULT_SETTINGS.downloadAutoLike
          : Boolean(input.downloadAutoLike),
      downloadPreferH264:
        input.downloadPreferH264 === undefined
          ? DEFAULT_SETTINGS.downloadPreferH264
          : Boolean(input.downloadPreferH264),
      downloadSubdir:
        input.downloadSubdir === undefined
          ? DEFAULT_SETTINGS.downloadSubdir
          : normalizePathSetting(input.downloadSubdir, DEFAULT_SETTINGS.downloadSubdir, true),
      videoFilenameTemplate:
        input.videoFilenameTemplate === undefined
          ? DEFAULT_SETTINGS.videoFilenameTemplate
          : normalizeTemplateSetting(
              input.videoFilenameTemplate,
              DEFAULT_SETTINGS.videoFilenameTemplate
            ),
      galleryFolderTemplate:
        input.galleryFolderTemplate === undefined
          ? DEFAULT_SETTINGS.galleryFolderTemplate
          : normalizePathSetting(
              input.galleryFolderTemplate,
              DEFAULT_SETTINGS.galleryFolderTemplate,
              false
            ),
      galleryImageTemplate:
        input.galleryImageTemplate === undefined
          ? DEFAULT_SETTINGS.galleryImageTemplate
          : normalizeTemplateSetting(
              input.galleryImageTemplate,
              DEFAULT_SETTINGS.galleryImageTemplate
            )
    };
  }

  function signArea(p1x, p1y, p2x, p2y, p3x, p3y) {
    return (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y);
  }

  function isPointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
    const d1 = signArea(px, py, ax, ay, bx, by);
    const d2 = signArea(px, py, bx, by, cx, cy);
    const d3 = signArea(px, py, cx, cy, ax, ay);
    const hasNeg = d1 < -0.5 || d2 < -0.5 || d3 < -0.5;
    const hasPos = d1 > 0.5 || d2 > 0.5 || d3 > 0.5;
    return !(hasNeg && hasPos);
  }

  /**
   * Checks whether (px, py) lies inside the safe triangle formed between the
   * hovered button's exit point and the vertical span of that button's div
   * projected onto the floating panel's right edge.
   */
  function isPointInSafeTriangle(px, py, triggerRect, panelRect, exitPoint) {
    if (!triggerRect || !panelRect) return false;
    if (!Number.isFinite(px) || !Number.isFinite(py)) return false;

    // Strictly bounded vertically by the button div's top/bottom height.
    if (py < triggerRect.top || py > triggerRect.bottom) {
      return false;
    }

    // If pointer is already horizontally inside the panel's right edge, keep safe.
    if (px <= panelRect.right && px >= panelRect.left) {
      return true;
    }

    const ax = triggerRect.right;
    const ay = exitPoint && Number.isFinite(exitPoint.y)
      ? Math.min(triggerRect.bottom, Math.max(triggerRect.top, exitPoint.y))
      : (triggerRect.top + triggerRect.bottom) / 2;

    if (px > ax + 1) {
      return false;
    }

    const bx = panelRect.right;
    const by = triggerRect.top;
    const cx = panelRect.right;
    const cy = triggerRect.bottom;

    return isPointInTriangle(px, py, ax, ay, bx, by, cx, cy);
  }

  /**
   * Creates a deterministic state controller for hover triggering,
   * button-height safe-triangle traversal, and video-change auto-closing.
   */
  function createHoverController(options) {
    const opts = options || {};
    const timerApi = opts.timers || {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id)
    };
    const onCommand = typeof opts.onCommand === 'function' ? opts.onCommand : () => {};

    let settings = normalizeSettings(opts.settings);
    let state = {
      isOpen: false,
      activeTab: null,
      hoveredTrigger: null,
      isPointerInPanel: false,
      isPinned: false,
      activeVideoKey: null
    };

    let openTimer = null;
    let closeTimer = null;
    let lastPointerX = null;
    let lastGraceExtendAt = 0;
    let activeTriggerRect = null;
    let lastExitPoint = null;
    let inFastClose = false;

    function clearOpenTimer() {
      if (openTimer !== null) {
        timerApi.clearTimeout(openTimer);
        openTimer = null;
      }
    }

    function clearCloseTimer() {
      if (closeTimer !== null) {
        timerApi.clearTimeout(closeTimer);
        closeTimer = null;
      }
      inFastClose = false;
    }

    function emit(type, extra) {
      onCommand({
        type,
        state: { ...state },
        ...(extra || {})
      });
    }

    function openNow(tab) {
      clearOpenTimer();
      clearCloseTimer();
      const targetTab = VALID_TABS.has(tab) ? tab : 'comment';
      const tabChanged = state.activeTab !== targetTab;
      const wasOpen = state.isOpen;

      state.isOpen = true;
      state.activeTab = targetTab;

      if (!wasOpen || tabChanged) {
        emit('OPEN_PANEL', { tab: targetTab, wasOpen, tabChanged });
      } else {
        emit('STATE_CHANGE');
      }
    }

    function closeNow(reason) {
      clearOpenTimer();
      clearCloseTimer();
      activeTriggerRect = null;
      lastExitPoint = null;
      if (!state.isOpen && !state.activeTab && !state.isPinned) {
        return;
      }
      state.isOpen = false;
      state.activeTab = null;
      state.isPointerInPanel = false;
      state.isPinned = false;
      emit('CLOSE_PANEL', { reason: reason || 'manual' });
    }

    function scheduleClose(delayMs, reason, fast) {
      clearCloseTimer();
      if (!state.isOpen || state.isPinned) return;
      inFastClose = Boolean(fast);
      if (delayMs <= 0) {
        closeNow(reason || 'timeout');
        return;
      }
      closeTimer = timerApi.setTimeout(() => {
        closeTimer = null;
        inFastClose = false;
        if (!state.hoveredTrigger && !state.isPointerInPanel && !state.isPinned) {
          closeNow(reason || 'timeout');
        }
      }, delayMs);
    }

    function setPinned(pinned) {
      if (!state.isOpen) return false;
      const next = Boolean(pinned);
      if (next === state.isPinned) return state.isPinned;
      state.isPinned = next;
      if (state.isPinned) {
        clearOpenTimer();
        clearCloseTimer();
        activeTriggerRect = null;
        lastExitPoint = null;
      } else if (!state.isPointerInPanel && !state.hoveredTrigger) {
        scheduleClose(settings.panelLeaveGraceMs, 'unpinned_leave', false);
      }
      emit('STATE_CHANGE', { reason: next ? 'pinned' : 'unpinned' });
      return state.isPinned;
    }

    function togglePin() {
      return setPinned(!state.isPinned);
    }

    function updateSettings(nextSettings) {
      settings = normalizeSettings({ ...settings, ...(nextSettings || {}) });
      if (!settings.enabled && state.isOpen) {
        closeNow('disabled');
      } else {
        emit('SETTINGS_UPDATED', { settings: { ...settings } });
      }
    }

    function onTriggerEnter(tab) {
      if (!settings.enabled || !VALID_TABS.has(tab)) return;
      state.hoveredTrigger = tab;
      activeTriggerRect = null;
      lastExitPoint = null;
      clearCloseTimer();

      if (state.isOpen) {
        clearOpenTimer();
        if (state.activeTab !== tab) {
          openNow(tab);
        }
        return;
      }

      clearOpenTimer();
      if (settings.hoverDelayMs <= 0) {
        openNow(tab);
        return;
      }
      openTimer = timerApi.setTimeout(() => {
        openTimer = null;
        if (state.hoveredTrigger === tab && settings.enabled) {
          openNow(tab);
        }
      }, settings.hoverDelayMs);
    }

    function onTriggerLeave(tab, context) {
      if (state.hoveredTrigger === tab) {
        state.hoveredTrigger = null;
      }
      if (!state.isOpen) {
        clearOpenTimer();
        return;
      }
      if (state.isPinned || state.isPointerInPanel || state.hoveredTrigger) {
        return;
      }

      const ctx = context || {};
      if (ctx.triggerRect && ctx.panelRect && ctx.pointer) {
        activeTriggerRect = ctx.triggerRect;
        lastExitPoint = ctx.exitPoint || {
          x: Math.min(ctx.triggerRect.right, Math.max(ctx.triggerRect.left + 1, ctx.pointer.x)),
          y: Math.min(ctx.triggerRect.bottom, Math.max(ctx.triggerRect.top, ctx.pointer.y))
        };
        const insideTriangle = isPointInSafeTriangle(
          ctx.pointer.x,
          ctx.pointer.y,
          activeTriggerRect,
          ctx.panelRect,
          lastExitPoint
        );
        if (insideTriangle) {
          scheduleClose(settings.crossGraceMs, 'cross_grace_expired', false);
        } else {
          scheduleClose(settings.outsideTriangleGraceMs, 'outside_safe_triangle', true);
        }
        return;
      }

      scheduleClose(settings.crossGraceMs, 'cross_grace_expired', false);
    }

    function onPanelEnter() {
      state.isPointerInPanel = true;
      activeTriggerRect = null;
      lastExitPoint = null;
      clearCloseTimer();
      emit('STATE_CHANGE');
    }

    function onPanelLeave() {
      state.isPointerInPanel = false;
      if (state.isOpen && !state.hoveredTrigger && !state.isPinned) {
        scheduleClose(settings.panelLeaveGraceMs, 'panel_leave', false);
      } else {
        emit('STATE_CHANGE');
      }
    }

    /**
     * Checks whether the pointer stays inside the button-height safe triangle
     * while crossing from the button to the panel; closes quickly if it leaves
     * the triangle (e.g. sliding down onto Collect or Share).
     */
    function onPointerMove(x, y, panelRect, nowMs) {
      if (
        !settings.enabled ||
        !state.isOpen ||
        state.isPinned ||
        state.isPointerInPanel ||
        state.hoveredTrigger
      ) {
        lastPointerX = x;
        return;
      }

      const now = typeof nowMs === 'number' ? nowMs : Date.now();
      const isMovingLeft = lastPointerX !== null && x < lastPointerX - 1;
      lastPointerX = x;

      if (activeTriggerRect && panelRect) {
        const insideTriangle = isPointInSafeTriangle(
          x,
          y,
          activeTriggerRect,
          panelRect,
          lastExitPoint
        );
        if (!insideTriangle) {
          if (!inFastClose) {
            scheduleClose(settings.outsideTriangleGraceMs, 'outside_safe_triangle', true);
          }
          return;
        }
        if (isMovingLeft && now - lastGraceExtendAt > 120) {
          lastGraceExtendAt = now;
          scheduleClose(settings.crossGraceMs, 'cross_grace_expired', false);
        }
        return;
      }

      const isRightOfPanel = panelRect ? x > panelRect.right : true;
      if (isMovingLeft && isRightOfPanel && now - lastGraceExtendAt > 120) {
        lastGraceExtendAt = now;
        scheduleClose(settings.crossGraceMs, 'cross_grace_expired', false);
      }
    }

    /**
     * Prevents native click on comment/ai from accidentally closing a panel
     * that was just opened by hover; keeps author click navigating to profile.
     */
    function onTriggerClick(tab) {
      if (!settings.enabled || !VALID_TABS.has(tab)) {
        return { preventDefault: false, action: 'native' };
      }
      if (tab === 'author') {
        return { preventDefault: false, action: 'native' };
      }

      clearOpenTimer();
      clearCloseTimer();

      if (state.isOpen && state.activeTab === tab) {
        return { preventDefault: true, action: 'keep_open' };
      }

      openNow(tab);
      return { preventDefault: true, action: 'opened' };
    }

    function onPanelTabClick(tab) {
      if (!VALID_TABS.has(tab)) return;
      state.activeTab = tab;
      emit('STATE_CHANGE');
    }

    function onEscape() {
      if (state.isOpen) {
        closeNow('escape');
        return true;
      }
      return false;
    }

    function onOutsideClick() {
      if (state.isOpen && !state.isPinned) {
        closeNow('outside_click');
        return true;
      }
      return false;
    }

    function onVideoChange(newVideoKey) {
      const normalized = newVideoKey || null;
      if (normalized === state.activeVideoKey) {
        return { changed: false, action: 'none' };
      }
      state.activeVideoKey = normalized;
      state.hoveredTrigger = null;
      clearOpenTimer();

      if (!state.isOpen) {
        state.isPinned = false;
        return { changed: true, action: 'none' };
      }
      closeNow('video_changed');
      return { changed: true, action: 'closed' };
    }

    function destroy() {
      clearOpenTimer();
      clearCloseTimer();
    }

    return {
      getState: () => ({ ...state }),
      getSettings: () => ({ ...settings }),
      updateSettings,
      onTriggerEnter,
      onTriggerLeave,
      onPanelEnter,
      onPanelLeave,
      onPointerMove,
      onTriggerClick,
      onPanelTabClick,
      setPinned,
      togglePin,
      closeNow,
      onEscape,
      onOutsideClick,
      onVideoChange,
      destroy
    };
  }

  return {
    DEFAULT_SETTINGS,
    normalizeSettings,
    isPointInSafeTriangle,
    createHoverController
  };
});
