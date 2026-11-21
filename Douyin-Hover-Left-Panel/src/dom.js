(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DouyinHoverDOM = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isElementVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isElementInViewport(el) {
    if (!isElementVisible(el)) return false;
    const rect = el.getBoundingClientRect();
    const vh = typeof globalThis.innerHeight === 'number' && globalThis.innerHeight > 0
      ? globalThis.innerHeight
      : 1000;
    return rect.bottom > 80 && rect.top < vh - 40;
  }

  function safeQueryAll(rootEl, selector) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return [];
    try {
      return Array.from(rootEl.querySelectorAll(selector));
    } catch (_err) {
      return [];
    }
  }

  function safeQuery(rootEl, selector) {
    if (!rootEl || typeof rootEl.querySelector !== 'function') return null;
    try {
      return rootEl.querySelector(selector);
    } catch (_err) {
      return null;
    }
  }

  function isInsideSidebar(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('#videoSideCard, #videoSideBar, #relatedVideoCard, [data-dhlp-control="true"]'));
  }

  function isInsidePopoverOrOtherAction(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(
      el.closest(
        '[data-e2e="video-player-share"], [data-e2e="video-player-collect"], [data-e2e="video-player-digg"], [data-e2e="video-play-more"], .semi-always-dark, .semi-popover, .semi-portal, [role="menu"], [role="tooltip"]'
      )
    );
  }

  function isReasonableIconBox(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return true;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return true;
    return rect.width <= 100 && rect.height <= 120;
  }

  function matchesExactAiAttribute(el) {
    if (!el || isInsideSidebar(el) || isInsidePopoverOrOtherAction(el) || !isReasonableIconBox(el)) {
      return false;
    }
    const e2e = el.getAttribute?.('data-e2e') || '';
    if (/(?:^|[-_])ai(?:$|[-_])/i.test(e2e)) return true;

    for (const attr of ['aria-label', 'title', 'data-tooltip']) {
      const val = (el.getAttribute?.(attr) || '').trim();
      if (val && (/\bAI\b/.test(val) || val.includes('AI总结') || val.includes('问AI'))) {
        return true;
      }
    }
    return false;
  }

  /**
   * Checks whether a sidebar container has rendered Douyin tab/comment content
   * (ignores injected .dhlp-control-bar).
   */
  function isSidebarPopulated(sidebarEl) {
    if (!sidebarEl) return false;
    if (safeQuery(sidebarEl, '[role="tablist"] [role="tab"], [data-e2e="comment-list"]')) {
      return true;
    }
    const nonControlChildren = Array.from(sidebarEl.children || []).filter(
      (child) =>
        child.getAttribute?.('data-dhlp-control') !== 'true' &&
        child.getAttribute?.('data-dhlp-toast') !== 'true'
    );
    return nonControlChildren.some((child) => (child.textContent || '').trim().length > 0);
  }

  /**
   * Checks whether Douyin's sidebar is natively expanded (width > 20px)
   * regardless of obfuscated class names (works for both video and 图文).
   */
  function isSidebarNativelyOpen(sidebarEl) {
    if (!sidebarEl || !isSidebarPopulated(sidebarEl)) return false;
    const rect = typeof sidebarEl.getBoundingClientRect === 'function'
      ? sidebarEl.getBoundingClientRect()
      : null;
    if (rect && rect.width > 20) return true;
    if (typeof globalThis.getComputedStyle === 'function') {
      const w = parseFloat(globalThis.getComputedStyle(sidebarEl).width);
      if (Number.isFinite(w) && w > 20) return true;
    }
    return false;
  }

  /**
   * Finds the currently active video/slides container in Douyin feed, search modal, or detail page.
   */
  function findActiveVideoRoot(doc) {
    if (!doc) return null;

    // If a search/profile modal player is open above the feed, prefer its active slide.
    const modalActives = safeQueryAll(doc, '[data-e2e="modal-video-container"] [data-e2e="feed-active-video"]');
    const visibleModalActive = modalActives.find((el) => isElementInViewport(el)) || modalActives.find((el) => isElementVisible(el));
    if (visibleModalActive) return visibleModalActive;

    const feedActives = safeQueryAll(doc, '[data-e2e="feed-active-video"]');
    if (feedActives.length > 0) {
      const inView = feedActives.find((el) => isElementInViewport(el));
      if (inView) return inView;
      const visible = feedActives.find((el) => isElementVisible(el));
      if (visible) return visible;
      return feedActives[0];
    }

    const detailRoots = safeQueryAll(
      doc,
      '[data-e2e="video-detail"], [data-e2e="feed-item"], .xgplayer-container, #slidelist'
    );
    for (const candidate of detailRoots) {
      if (isElementInViewport(candidate) && safeQuery(candidate, '[data-e2e="feed-comment-icon"], video')) {
        return candidate;
      }
    }

    const commentIcons = safeQueryAll(doc, '[data-e2e="feed-comment-icon"], [data-e2e="feed-comment"]');
    for (const icon of commentIcons) {
      if (!isElementInViewport(icon) || isInsideSidebar(icon)) continue;
      let cur = icon.parentElement;
      for (let depth = 0; cur && depth < 12; depth += 1) {
        if ((safeQuery(cur, 'video') || cur.id === 'sliderVideo') && cur !== doc.body) {
          return cur;
        }
        cur = cur.parentElement;
      }
    }

    return null;
  }

  /**
   * Walks up from a specific icon node to a reasonable interactive trigger wrapper
   * without expanding into the entire action bar.
   */
  function resolveTriggerContainer(iconEl, boundaryEl) {
    if (!iconEl) return null;
    let current = iconEl;
    if (
      current.tagName === 'A' ||
      current.tagName === 'BUTTON' ||
      current.getAttribute('role') === 'button' ||
      current.getAttribute('data-e2e') === 'video-avatar'
    ) {
      return current;
    }
    for (let depth = 0; current && current.parentElement && depth < 4; depth += 1) {
      const parent = current.parentElement;
      if (parent === boundaryEl) break;
      const containsOtherAction =
        safeQuery(parent, '[data-e2e="video-player-digg"], [data-e2e="feed-like"]') &&
        safeQuery(parent, '[data-e2e="feed-comment-icon"]');
      if (containsOtherAction) break;
      if (typeof parent.getBoundingClientRect === 'function') {
        const rect = parent.getBoundingClientRect();
        if (rect.height > 150 || rect.width > 160) break;
      }
      current = parent;
      if (
        current.tagName === 'BUTTON' ||
        current.getAttribute('role') === 'button' ||
        current.getAttribute('data-e2e') === 'feed-comment' ||
        current.getAttribute('data-e2e') === 'video-avatar'
      ) {
        break;
      }
    }
    return current;
  }

  /**
   * Locates the vertical right-side action bar container inside a video root.
   * Supports both current Douyin attributes (video-player-digg / video-avatar)
   * and legacy feed-* attributes.
   */
  function findRightActionBar(videoRoot) {
    if (!videoRoot) return null;
    const anchor =
      safeQuery(videoRoot, '[data-e2e="feed-comment-icon"]') ||
      safeQuery(videoRoot, '[data-e2e="video-player-digg"]') ||
      safeQuery(videoRoot, '[data-e2e="feed-like"]') ||
      safeQuery(videoRoot, '[data-e2e="feed-comment"]');
    if (!anchor) return null;

    let bestContainer = null;
    let cur = anchor.parentElement;
    for (let depth = 0; cur && cur !== videoRoot && depth < 8; depth += 1) {
      const hasDigg = Boolean(
        safeQuery(cur, '[data-e2e="video-player-digg"], [data-e2e="feed-like"], [data-e2e="feed-like-icon"]')
      );
      const hasComment = Boolean(
        safeQuery(cur, '[data-e2e="feed-comment-icon"], [data-e2e="feed-comment"]')
      );
      const hasAi = Boolean(
        safeQuery(cur, '.ai-douyin-entry, [class*="ai-douyin-entry"]')
      );
      if (hasDigg && hasComment) {
        bestContainer = cur;
        if (hasAi) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return bestContainer || anchor.parentElement || null;
  }

  function pickVisibleNonSidebar(rootEl, selectors) {
    for (const sel of selectors) {
      const matches = safeQueryAll(rootEl, sel);
      for (const el of matches) {
        if (!isInsideSidebar(el) && isElementVisible(el)) {
          return el;
        }
      }
      if (matches.length > 0 && !isInsideSidebar(matches[0])) {
        return matches[0];
      }
    }
    return null;
  }

  /**
   * Finds the right-side trigger buttons (comment, ai, avatar) for a video root.
   */
  function findActionTriggers(videoRoot) {
    if (!videoRoot) {
      return { actionBar: null, commentBtn: null, aiBtn: null, avatarBtn: null };
    }

    const actionBar = findRightActionBar(videoRoot);
    const searchScope = actionBar || videoRoot;

    // 1. Comment trigger (keep the clickable feed-comment-icon node or its immediate wrapper)
    const rawComment = pickVisibleNonSidebar(searchScope, [
      '[data-e2e="feed-comment-icon"]',
      '[data-e2e="feed-comment"]',
      '[aria-label*="评论"]'
    ]);
    const commentBtn = rawComment || null;

    // 2. Author avatar trigger (scoped to right action bar to avoid bottom-left @author link)
    let avatarBtn = pickVisibleNonSidebar(searchScope, [
      '[data-e2e="video-avatar"]',
      '[data-e2e="video-player-avatar"]',
      '[data-e2e="feed-avatar"]'
    ]);
    if (!avatarBtn && actionBar) {
      const liveAvatar = pickVisibleNonSidebar(actionBar, ['[data-e2e="live-avatar"]']);
      avatarBtn = liveAvatar || safeQueryAll(actionBar, 'a[href*="/user/"]').find((el) => !isInsideSidebar(el)) || null;
    }
    if (!avatarBtn && !actionBar) {
      const rootRect = typeof videoRoot.getBoundingClientRect === 'function' ? videoRoot.getBoundingClientRect() : null;
      const candidates = safeQueryAll(
        videoRoot,
        '[data-e2e="video-avatar"], [data-e2e="video-player-avatar"], a[href*="/user/"]'
      );
      avatarBtn =
        candidates.find((el) => {
          if (isInsideSidebar(el) || !isElementVisible(el)) return false;
          if (!rootRect || rootRect.width === 0) return true;
          return el.getBoundingClientRect().left >= rootRect.left + rootRect.width * 0.5;
        }) || null;
    }
    avatarBtn = resolveTriggerContainer(avatarBtn, actionBar || videoRoot);

    // 3. AI trigger (strictly match .ai-douyin-entry or exact AI token, never substring "ai" like "container"/"detail")
    let aiBtn = pickVisibleNonSidebar(searchScope, [
      '.ai-douyin-entry',
      '[class*="ai-douyin-entry"]'
    ]);

    if (!aiBtn) {
      const candidates = safeQueryAll(searchScope, '[data-e2e], [aria-label], [title], [data-tooltip]');
      aiBtn = candidates.find((el) => matchesExactAiAttribute(el) && isElementVisible(el)) || null;
    }

    if (!aiBtn && actionBar) {
      const children = Array.from(actionBar.children || []).filter(
        (el) => !isInsideSidebar(el) && !isInsidePopoverOrOtherAction(el)
      );
      aiBtn =
        children.find((child) => {
          if (child === avatarBtn || child === commentBtn || !isReasonableIconBox(child)) return false;
          const text = (child.textContent || '').trim();
          return text === 'AI' || text === 'AI总结' || text === '问AI';
        }) || null;

      if (!aiBtn && avatarBtn && typeof avatarBtn.getBoundingClientRect === 'function') {
        const avatarRect = avatarBtn.getBoundingClientRect();
        const avatarDirectChild = children.find((child) => child === avatarBtn || child.contains(avatarBtn));
        const avatarIndex = children.indexOf(avatarDirectChild);
        if (avatarIndex > 0) {
          const above = children[avatarIndex - 1];
          const aboveRect = typeof above.getBoundingClientRect === 'function' ? above.getBoundingClientRect() : null;
          const isKnownOther = Boolean(
            safeQuery(
              above,
              '[data-e2e="video-player-digg"], [data-e2e="feed-like"], [data-e2e="feed-comment-icon"], [data-e2e="video-player-collect"], [data-e2e="video-player-share"]'
            )
          );
          const sitsDirectlyAboveAvatar =
            aboveRect &&
            aboveRect.width > 0 &&
            aboveRect.width <= 84 &&
            aboveRect.height > 0 &&
            aboveRect.height <= 84 &&
            aboveRect.bottom <= avatarRect.top + 8;
          if (!isKnownOther && sitsDirectlyAboveAvatar && !isInsidePopoverOrOtherAction(above)) {
            aiBtn = above;
          }
        }
      }
    }
    if (aiBtn && !aiBtn.classList?.contains?.('ai-douyin-entry')) {
      aiBtn = resolveTriggerContainer(aiBtn, actionBar || videoRoot);
    }

    return {
      actionBar,
      commentBtn,
      aiBtn,
      avatarBtn
    };
  }

  /**
   * Finds the active, populated Douyin sidebar container (#videoSideCard is the
   * actual content drawer; #videoSideBar is a fallback).
   * Pass { requireNativelyOpen: true } when probing without our width override.
   */
  function findSidebarRoot(videoRoot, doc, options) {
    const requireNativelyOpen = Boolean(options && options.requireNativelyOpen);
    const check = requireNativelyOpen ? isSidebarNativelyOpen : isSidebarPopulated;

    const hasOwnSidebarNode = Boolean(
      videoRoot && safeQuery(videoRoot, '#videoSideCard, #videoSideBar')
    );

    const scopes = [];
    if (videoRoot) {
      scopes.push(videoRoot);
      if (!hasOwnSidebarNode && videoRoot.parentElement) {
        scopes.push(videoRoot.parentElement);
      }
    }
    if (doc && !hasOwnSidebarNode) {
      scopes.push(doc);
    }

    for (const scope of scopes) {
      const sideCards = safeQueryAll(scope, '#videoSideCard');
      const matchedCard = sideCards.find((el) => check(el));
      if (matchedCard) return matchedCard;
    }

    for (const scope of scopes) {
      const sideBars = safeQueryAll(scope, '#videoSideBar');
      const matchedBar = sideBars.find((el) => check(el));
      if (matchedBar) return matchedBar;
    }

    if (!hasOwnSidebarNode && doc) {
      const tablists = safeQueryAll(doc, '[role="tablist"]');
      for (const list of tablists) {
        if (!isElementVisible(list)) continue;
        const text = list.textContent || '';
        if (text.includes('评论') || text.includes('TA的作品') || text.includes('相关推荐')) {
          const container =
            list.closest('#videoSideCard') ||
            list.closest('#videoSideBar') ||
            list.parentElement?.parentElement ||
            list.parentElement;
          if (!requireNativelyOpen || isSidebarNativelyOpen(container)) {
            return container;
          }
        }
      }
    }

    return null;
  }

  /**
   * Classifies a sidebar tab element into one of: 'comment' | 'ai' | 'author' | 'related'.
   */
  function classifyTabElement(tabEl) {
    if (!tabEl) return null;
    const id = (tabEl.id || '').toLowerCase();
    const ariaControls = (tabEl.getAttribute('aria-controls') || '').toLowerCase();
    const dataE2e = (tabEl.getAttribute('data-e2e') || '').toLowerCase();
    const text = (tabEl.textContent || '').trim().toLowerCase();

    if (
      id.includes('comment') ||
      ariaControls.includes('comment') ||
      dataE2e.includes('comment') ||
      text.includes('评论')
    ) {
      return 'comment';
    }
    if (
      id.includes('author') ||
      ariaControls.includes('author') ||
      dataE2e.includes('author') ||
      text.includes('ta的作品') ||
      text.includes('作品')
    ) {
      return 'author';
    }
    if (
      id.includes('related') ||
      ariaControls.includes('related') ||
      dataE2e.includes('related') ||
      text.includes('相关推荐')
    ) {
      return 'related';
    }
    if (
      id.includes('ai') ||
      ariaControls.includes('ai') ||
      dataE2e.includes('ai') ||
      text === 'ai' ||
      text.includes('ai')
    ) {
      return 'ai';
    }
    return null;
  }

  /**
   * Returns a map of available tab elements inside the sidebar root.
   */
  function findSidebarTabs(sidebarRoot) {
    const result = { comment: null, ai: null, author: null, related: null };
    if (!sidebarRoot) return result;

    const tabs = safeQueryAll(sidebarRoot, '[role="tablist"] [role="tab"], [role="tab"]');
    for (const tabEl of tabs) {
      const kind = classifyTabElement(tabEl);
      if (kind && !result[kind]) {
        result[kind] = tabEl;
      }
    }
    return result;
  }

  /**
   * Reads which tab is currently active inside the sidebar.
   */
  function getActiveSidebarTab(sidebarRoot) {
    if (!sidebarRoot) return null;
    const tabs = safeQueryAll(sidebarRoot, '[role="tablist"] [role="tab"], [role="tab"]');
    for (const tabEl of tabs) {
      if (tabEl.getAttribute('aria-selected') === 'true') {
        return classifyTabElement(tabEl);
      }
    }
    return null;
  }

  /**
   * Finds Douyin's native close button inside the sidebar header.
   */
  function findSidebarCloseButton(sidebarRoot) {
    if (!sidebarRoot) return null;
    const tagged = safeQuery(sidebarRoot, '[data-dhlp-native-close="true"]');
    if (tagged) return tagged;

    const tablist = safeQuery(sidebarRoot, '[role="tablist"]');
    const tablistRect = tablist && typeof tablist.getBoundingClientRect === 'function' ? tablist.getBoundingClientRect() : null;
    const headerScope = tablist ? tablist.parentElement?.parentElement || tablist.parentElement : sidebarRoot;

    if (headerScope) {
      const direct = safeQuery(headerScope, '[data-e2e*="close" i], [aria-label*="关闭" i]');
      if (direct && !direct.closest('[data-dhlp-control="true"]') && !direct.closest('[role="tablist"]')) {
        return direct;
      }

      const candidates = safeQueryAll(headerScope, 'button, [role="button"], svg');
      let bestRightmost = null;
      let bestLeft = -Infinity;
      for (const el of candidates) {
        if (el.closest('[role="tablist"]') || el.closest('[data-dhlp-control="true"]')) continue;
        if (!isElementVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (tablistRect && r.top > tablistRect.bottom + 20) continue;
        if (r.left > bestLeft) {
          bestLeft = r.left;
          bestRightmost = el;
        }
      }
      if (bestRightmost) {
        if (
          bestRightmost.tagName.toLowerCase() === 'svg' &&
          bestRightmost.parentElement &&
          typeof bestRightmost.parentElement.getBoundingClientRect === 'function' &&
          bestRightmost.parentElement.getBoundingClientRect().width <= 64
        ) {
          return bestRightmost.parentElement;
        }
        return bestRightmost;
      }
    }
    return null;
  }

  function containsElement(rootEl, targetEl) {
    if (!rootEl || !targetEl) return false;
    if (typeof rootEl.contains === 'function') {
      return rootEl.contains(targetEl);
    }
    let cur = targetEl;
    while (cur) {
      if (cur === rootEl) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  /**
   * Returns true when the sidebar is currently showing the comment tab/list.
   */
  function isCommentTabActive(sidebarRoot) {
    if (!sidebarRoot) return false;
    const activeTab = getActiveSidebarTab(sidebarRoot);
    if (activeTab !== null) {
      return activeTab === 'comment';
    }
    return Boolean(safeQuery(sidebarRoot, '[data-e2e="comment-list"]'));
  }

  function isInsideNonCommentTabPanel(el) {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest('[data-e2e*="author" i], [data-e2e*="related" i]')) {
      return true;
    }
    const tabPanel = el.closest('[role="tabpanel"]');
    if (tabPanel) {
      const id = (tabPanel.id || '').toLowerCase();
      const labelledBy = (tabPanel.getAttribute?.('aria-labelledby') || '').toLowerCase();
      const combined = `${id} ${labelledBy}`;
      if (
        (combined.includes('author') || combined.includes('related') || combined.includes('ai')) &&
        !combined.includes('comment')
      ) {
        return true;
      }
    }
    return false;
  }

  function hasAvatarOrEmojiHint(el) {
    let cur = el;
    for (let depth = 0; cur && depth < 3; depth += 1) {
      const e2e = (cur.getAttribute?.('data-e2e') || '').toLowerCase();
      const cls = typeof cur.className === 'string' ? cur.className.toLowerCase() : '';
      if (
        e2e.includes('avatar') ||
        e2e.includes('emoji') ||
        e2e.includes('emotion') ||
        cls.includes('avatar') ||
        cls.includes('emoji') ||
        cls.includes('emotion')
      ) {
        return true;
      }
      if (e2e.includes('comment-item') || e2e.includes('comment-list')) break;
      cur = cur.parentElement;
    }
    return false;
  }

  /**
   * Filters out user avatars, inline text emojis, and tiny UI icons so only
   * genuine comment photos / large comment stickers trigger hover zoom.
   */
  function isLikelyAvatarOrIconImage(imgEl) {
    if (!imgEl || imgEl.tagName !== 'IMG') return true;
    const src = imgEl.currentSrc || imgEl.getAttribute?.('src') || '';
    if (!src || src.startsWith('data:image/svg+xml')) return true;

    if (
      typeof imgEl.closest === 'function' &&
      imgEl.closest(
        '[data-dhlp-control="true"], [data-dhlp-preview="true"], [role="tab"], [role="tablist"], a[href*="/user/"], [data-e2e*="avatar" i], [data-e2e*="digg" i], [data-e2e*="like" i], [data-e2e*="reply" i], [data-e2e*="more" i]'
      )
    ) {
      return true;
    }

    const alt = (imgEl.getAttribute?.('alt') || '').trim();
    if (alt && (/头像|avatar/i.test(alt) || /^\[.{1,12}\]$/.test(alt))) {
      return true;
    }

    if (hasAvatarOrEmojiHint(imgEl)) {
      return true;
    }

    if (typeof imgEl.getBoundingClientRect === 'function') {
      const rect = imgEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return true;
      const maxSide = Math.max(rect.width, rect.height);
      const minSide = Math.min(rect.width, rect.height);
      if (maxSide < 40 || minSide < 28) {
        return true;
      }

      if (
        rect.width <= 56 &&
        rect.height <= 56 &&
        Math.abs(rect.width - rect.height) <= 2 &&
        typeof globalThis.getComputedStyle === 'function'
      ) {
        const br = (globalThis.getComputedStyle(imgEl).borderRadius || '').trim();
        const parsedBr = parseFloat(br);
        if (br === '50%' || (Number.isFinite(parsedBr) && parsedBr >= rect.width / 2 - 1)) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Resolves a hovered element inside the comment panel to a comment image <img>,
   * or null if the target is not a zoomable comment image.
   */
  function findCommentImageTarget(targetEl, sidebarRoot) {
    if (!targetEl || !sidebarRoot || !containsElement(sidebarRoot, targetEl)) {
      return null;
    }
    if (!isCommentTabActive(sidebarRoot) || isInsideNonCommentTabPanel(targetEl)) {
      return null;
    }
    if (
      typeof targetEl.closest === 'function' &&
      targetEl.closest('[data-dhlp-control="true"], [data-dhlp-preview="true"], [role="tablist"]')
    ) {
      return null;
    }

    const hasCommentList = Boolean(safeQuery(sidebarRoot, '[data-e2e="comment-list"]'));
    if (
      hasCommentList &&
      typeof targetEl.closest === 'function' &&
      !targetEl.closest('[data-e2e="comment-list"]')
    ) {
      return null;
    }

    if (targetEl.tagName === 'IMG') {
      return isLikelyAvatarOrIconImage(targetEl) ? null : targetEl;
    }

    let cur = targetEl.parentElement;
    for (let depth = 0; cur && cur !== sidebarRoot && depth < 2; depth += 1) {
      const e2e = (cur.getAttribute?.('data-e2e') || '').toLowerCase();
      if (e2e.includes('comment-item') || e2e.includes('comment-list')) break;

      const rect = typeof cur.getBoundingClientRect === 'function' ? cur.getBoundingClientRect() : null;
      if (!rect || (rect.width <= 260 && rect.height <= 260)) {
        const imgs = safeQueryAll(cur, 'img');
        if (imgs.length === 1 && !isLikelyAvatarOrIconImage(imgs[0])) {
          return imgs[0];
        }
      }
      cur = cur.parentElement;
    }

    return null;
  }

  /**
   * Returns true if `el` looks like a newly opened modal/lightbox overlay
   * that should be silently hidden during hover HD image capture.
   */
  function isOverlayModalCandidate(el, options) {
    if (!el || typeof el.getAttribute !== 'function' || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BODY' || tag === 'HTML' || tag === 'SCRIPT' || tag === 'STYLE') {
      return false;
    }

    const opts = options || {};
    const sidebarRoot = opts.sidebarRoot || null;
    const previewEl = opts.previewEl || null;
    const viewport = opts.viewport || {};
    const vw = Number(viewport.width) > 0 ? Number(viewport.width) : 1280;
    const vh = Number(viewport.height) > 0 ? Number(viewport.height) : 800;

    if (previewEl && (el === previewEl || containsElement(previewEl, el))) return false;
    if (el.getAttribute('data-dhlp-preview') === 'true' || el.getAttribute('data-dhlp-control') === 'true') {
      return false;
    }
    if (sidebarRoot && (el === sidebarRoot || containsElement(sidebarRoot, el) || containsElement(el, sidebarRoot))) {
      return false;
    }

    const e2e = (el.getAttribute('data-e2e') || '').toLowerCase();
    if (e2e.includes('modal-video-container') || e2e.includes('feed-active-video') || e2e.includes('feed-video')) {
      return false;
    }
    if (safeQuery(el, 'video')) {
      return false;
    }

    const role = (el.getAttribute('role') || '').toLowerCase();
    const ariaModal = (el.getAttribute('aria-modal') || '').toLowerCase();
    const cls = typeof el.className === 'string' ? el.className.toLowerCase() : '';

    if (
      role === 'dialog' ||
      ariaModal === 'true' ||
      cls.includes('semi-portal') ||
      cls.includes('semi-modal') ||
      cls.includes('semi-image-preview') ||
      cls.includes('lightbox') ||
      cls.includes('image-preview') ||
      e2e.includes('image-preview') ||
      e2e.includes('photo-preview') ||
      e2e.includes('picture-preview') ||
      e2e.includes('preview-modal')
    ) {
      return true;
    }

    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (rect && rect.width >= vw * 0.5 && rect.height >= vh * 0.5) {
      if (typeof globalThis.getComputedStyle === 'function') {
        const pos = globalThis.getComputedStyle(el).position;
        if (pos === 'fixed' || pos === 'absolute') {
          return true;
        }
      } else {
        return true;
      }
    }

    if (el.parentElement && el.parentElement.tagName && el.parentElement.tagName.toUpperCase() === 'BODY') {
      if (safeQuery(el, '[role="dialog"], [aria-modal="true"]')) {
        return true;
      }
      const imgs = safeQueryAll(el, 'img');
      if (imgs.some((img) => !isLikelyAvatarOrIconImage(img))) {
        return true;
      }
    }

    return false;
  }

  /**
   * Finds the primary high-resolution <img> inside newly opened lightbox roots/candidates.
   */
  function findLightboxHighResImg(rootsOrImgs, options) {
    const opts = options || {};
    const thumbSrc = opts.thumbSrc || '';
    const sidebarRoot = opts.sidebarRoot || null;
    const previewEl = opts.previewEl || null;
    const existingImgs = opts.existingImgs || null;

    const collected = new Set();
    const list = Array.isArray(rootsOrImgs) ? rootsOrImgs : [];
    for (const item of list) {
      if (!item) continue;
      if (item.tagName && item.tagName.toUpperCase() === 'IMG') {
        collected.add(item);
      } else if (typeof item.querySelectorAll === 'function') {
        for (const img of safeQueryAll(item, 'img')) {
          collected.add(img);
        }
      }
    }

    let bestImg = null;
    let bestScore = -1;

    for (const img of collected) {
      if (sidebarRoot && containsElement(sidebarRoot, img)) continue;
      if (previewEl && containsElement(previewEl, img)) continue;

      const src = img.currentSrc || img.getAttribute?.('src') || '';
      if (!src || src.startsWith('data:image/svg+xml')) continue;
      if (typeof img.closest === 'function' && img.closest('a[href*="/user/"], [data-dhlp-preview="true"]')) {
        continue;
      }
      const alt = (img.getAttribute?.('alt') || '').trim();
      if (alt && /头像|avatar/i.test(alt)) continue;
      if (existingImgs && existingImgs.has(img) && src === thumbSrc) continue;

      const rect = typeof img.getBoundingClientRect === 'function' ? img.getBoundingClientRect() : null;
      const natW = Number(img.naturalWidth) || 0;
      const natH = Number(img.naturalHeight) || 0;
      const rectW = rect ? rect.width : 0;
      const rectH = rect ? rect.height : 0;

      if (rect && rectW > 0 && rectH > 0 && rectW < 72 && rectH < 72 && natW < 100 && natH < 100) {
        continue;
      }

      let score = 0;
      if (src !== thumbSrc) score += 1000000;
      if (existingImgs && !existingImgs.has(img)) score += 100000;
      if (
        typeof img.closest === 'function' &&
        img.closest('[role="dialog"], [aria-modal="true"], .semi-portal, .semi-modal, [data-dhlp-hidden-lightbox="true"]')
      ) {
        score += 50000;
      }
      const area = Math.max(rectW * rectH, natW * natH);
      score += Math.min(40000, Math.round(area / 100));

      if (score > bestScore) {
        bestScore = score;
        bestImg = img;
      }
    }

    return bestImg;
  }

  /**
   * Locates a close button inside a captured lightbox/modal container.
   */
  function findLightboxCloseButton(containerEl, viewport) {
    if (!containerEl) return null;
    const vw = Number(viewport?.width) > 0 ? Number(viewport.width) : 1280;

    const explicitCandidates = safeQueryAll(
      containerEl,
      '[data-e2e*="close" i], [aria-label*="关闭" i], [aria-label*="close" i], .semi-modal-close, [class*="close" i]'
    );
    for (const el of explicitCandidates) {
      if (el.tagName && el.tagName.toUpperCase() === 'IMG') continue;
      const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      if (rect && (rect.width <= 0 || rect.height <= 0 || rect.width > 120 || rect.height > 120)) {
        continue;
      }
      return el;
    }

    const cornerCandidates = safeQueryAll(containerEl, 'button, [role="button"], svg');
    let bestTopRight = null;
    let bestRight = -Infinity;
    for (const el of cornerCandidates) {
      const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      if (!rect || rect.width < 12 || rect.height < 12 || rect.width > 96 || rect.height > 96) {
        continue;
      }
      const rightEdge = rect.right !== undefined ? rect.right : rect.left + rect.width;
      if (rect.top <= 160 && rightEdge >= vw - 180 && rightEdge > bestRight) {
        bestRight = rightEdge;
        bestTopRight = el;
      }
    }
    return bestTopRight;
  }

  /**
   * Computes a stable key representing the current video so we can detect video switches.
   */
  function computeVideoKey(videoRoot, doc) {
    if (!videoRoot) {
      return doc && doc.location ? doc.location.pathname + doc.location.search : null;
    }
    const vidAttr =
      videoRoot.getAttribute('data-e2e-vid') ||
      videoRoot.getAttribute('data-aweme-id') ||
      safeQuery(videoRoot, '[data-e2e-vid]')?.getAttribute('data-e2e-vid');
    if (vidAttr) return `vid:${vidAttr}`;

    // Douyin puts video_<id> in #sliderVideo className
    const className = typeof videoRoot.className === 'string' ? videoRoot.className : '';
    const videoClassMatch = className.match(/\bvideo_(\d+)\b/);
    if (videoClassMatch) {
      return `vid:${videoClassMatch[1]}`;
    }

    const videoEl = safeQuery(videoRoot, 'video');
    if (videoEl) {
      const src = videoEl.currentSrc || videoEl.getAttribute('src') || '';
      if (src) return `src:${src}`;
    }

    const descEl = safeQuery(videoRoot, '[data-e2e="video-desc"]');
    const authorEl = safeQuery(videoRoot, '[data-e2e="feed-video-nickname"], a[href*="/user/"]');
    const descText = (descEl?.textContent || '').trim().slice(0, 60);
    const authorText = (authorEl?.textContent || '').trim().slice(0, 40);
    if (descText || authorText) {
      return `meta:${authorText}|${descText}`;
    }

    return doc && doc.location ? doc.location.pathname + doc.location.search : null;
  }

  return {
    isElementVisible,
    isSidebarPopulated,
    isSidebarNativelyOpen,
    findActiveVideoRoot,
    findRightActionBar,
    findActionTriggers,
    findSidebarRoot,
    classifyTabElement,
    findSidebarTabs,
    getActiveSidebarTab,
    findSidebarCloseButton,
    isCommentTabActive,
    isLikelyAvatarOrIconImage,
    findCommentImageTarget,
    isOverlayModalCandidate,
    findLightboxHighResImg,
    findLightboxCloseButton,
    computeVideoKey
  };
});
