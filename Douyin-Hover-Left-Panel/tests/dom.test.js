const test = require('node:test');
const assert = require('node:assert/strict');
const {
  findActiveVideoRoot,
  findActionTriggers,
  findSidebarRoot,
  findSidebarTabs,
  classifyTabElement,
  findSidebarCloseButton,
  findCommentImageTarget,
  isOverlayModalCandidate,
  findLightboxHighResImg,
  findLightboxCloseButton,
  computeVideoKey,
  isSidebarPopulated,
  isSidebarNativelyOpen
} = require('../src/dom.js');

function createMockElement(tagName, attrs = {}, options = {}) {
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    id: attrs.id || '',
    className: attrs.class || '',
    attributes: { ...attrs },
    children,
    parentElement: null,
    _text: options.text || '',
    _rect: options.rect || { left: 0, top: 0, width: 100, height: 40 },
    get classList() {
      const tokens = new Set((this.className || '').split(/\s+/).filter(Boolean));
      return {
        contains: (name) => tokens.has(name)
      };
    },
    get textContent() {
      if (this._text) return this._text;
      return this.children.map((c) => c.textContent).join(' ');
    },
    getBoundingClientRect() {
      return this._rect;
    },
    getAttribute(name) {
      if (name === 'id') return this.id || null;
      if (name === 'class') return this.className || null;
      return Object.prototype.hasOwnProperty.call(this.attributes, name)
        ? this.attributes[name]
        : null;
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    closest(selector) {
      const parts = selector.split(',').map((s) => s.trim());
      let cur = this;
      while (cur) {
        if (parts.some((p) => matchesSimpleSelector(cur, p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const selectors = selector.split(',').map((s) => s.trim());
      const out = [];
      function walk(node) {
        for (const child of node.children) {
          if (selectors.some((sel) => matchesChain(child, sel))) {
            out.push(child);
          }
          walk(child);
        }
      }
      walk(this);
      return out;
    }
  };
  return el;
}

function matchesSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) {
    return el.className.split(/\s+/).includes(sel.slice(1));
  }
  const attrMatch = sel.match(/^\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]+)"(?:\s+i)?)?\]$/);
  if (attrMatch) {
    const [, attr, op, val] = attrMatch;
    const actual = el.getAttribute(attr);
    if (actual === null) return false;
    if (!op) return true;
    const caseInsensitive = sel.endsWith(' i]');
    const a = caseInsensitive ? actual.toLowerCase() : actual;
    const v = caseInsensitive ? val.toLowerCase() : val;
    if (op === '=') return a === v;
    if (op === '*=') return a.includes(v);
  }
  const tagAttrMatch = sel.match(/^([a-zA-Z0-9]+)\[([a-zA-Z0-9_-]+)\*="([^"]+)"\]$/);
  if (tagAttrMatch) {
    const [, tag, attr, val] = tagAttrMatch;
    if (el.tagName !== tag.toUpperCase()) return false;
    const actual = el.getAttribute(attr);
    return actual !== null && actual.includes(val);
  }
  return el.tagName === sel.toUpperCase();
}

function matchesChain(el, chain) {
  const parts = chain.trim().split(/\s+/);
  if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
  if (parts.length === 1) return true;
  let cur = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    while (cur && !matchesSimpleSelector(cur, parts[i])) {
      cur = cur.parentElement;
    }
    if (!cur) return false;
    cur = cur.parentElement;
  }
  return true;
}

test('findActionTriggers locates Douyin live DOM .ai-douyin-entry, video-avatar, and feed-comment-icon', () => {
  const doc = createMockElement('body');
  const activeVideo = createMockElement(
    'div',
    {
      id: 'sliderVideo',
      class: 'NhEiLku8 video_7708950547185305253 sliderVideo',
      'data-e2e': 'feed-active-video'
    },
    { rect: { left: 160, top: 56, width: 1085, height: 1238 } }
  );
  doc.appendChild(activeVideo);

  // Bottom-left author link (must NOT be chosen as avatar trigger)
  const bottomCaption = createMockElement('div', {}, { rect: { left: 176, top: 1121, width: 300, height: 60 } });
  const bottomAuthorLink = createMockElement(
    'a',
    { href: '/user/MS4wLjABAAAAbottom' },
    { text: '@漫小鬼', rect: { left: 176, top: 1121, width: 70, height: 26 } }
  );
  bottomCaption.appendChild(bottomAuthorLink);
  activeVideo.appendChild(bottomCaption);

  // Right vertical action bar matching Douyin real hierarchy (.rDq18SJg -> [.ai-douyin-entry, .D0ZulesG])
  const actionBar = createMockElement('div', { class: 'rDq18SJg' }, { rect: { left: 1149, top: 450, width: 73, height: 784 } });
  const aiWrap = createMockElement('div', {}, { rect: { left: 1153, top: 450, width: 64, height: 64 } });
  const aiEntry = createMockElement('div', { class: 'G3RBOn14 ai-douyin-entry' }, { rect: { left: 1153, top: 450, width: 64, height: 64 } });
  aiWrap.appendChild(aiEntry);

  const innerList = createMockElement('div', { class: 'D0ZulesG' }, { rect: { left: 1149, top: 514, width: 73, height: 720 } });
  const avatarWrap = createMockElement('div', {}, { rect: { left: 1155, top: 514, width: 61, height: 130 } });
  const avatarLink = createMockElement(
    'a',
    { 'data-e2e': 'video-avatar', href: '/user/MS4wLjABAAAAauthor' },
    { rect: { left: 1155, top: 549, width: 61, height: 61 } }
  );
  avatarWrap.appendChild(avatarLink);

  const diggWrap = createMockElement('div', {}, { rect: { left: 1158, top: 644, width: 54, height: 99 } });
  const diggBtn = createMockElement(
    'div',
    { 'data-e2e': 'video-player-digg' },
    { text: '1.1万', rect: { left: 1158, top: 644, width: 54, height: 99 } }
  );
  diggWrap.appendChild(diggBtn);

  const commentWrap = createMockElement('div', {}, { rect: { left: 1150, top: 743, width: 70, height: 108 } });
  const commentIcon = createMockElement(
    'div',
    { 'data-e2e': 'feed-comment-icon' },
    { text: '29', rect: { left: 1150, top: 743, width: 70, height: 108 } }
  );
  commentWrap.appendChild(commentIcon);

  innerList.appendChild(avatarWrap);
  innerList.appendChild(diggWrap);
  innerList.appendChild(commentWrap);

  actionBar.appendChild(aiWrap);
  actionBar.appendChild(innerList);
  activeVideo.appendChild(actionBar);

  assert.equal(findActiveVideoRoot(doc), activeVideo);
  const triggers = findActionTriggers(activeVideo);
  assert.equal(triggers.actionBar, actionBar);
  assert.equal(triggers.aiBtn, aiEntry);
  assert.equal(triggers.avatarBtn, avatarLink);
  assert.equal(triggers.commentBtn, commentIcon);
  assert.equal(computeVideoKey(activeVideo, doc), 'vid:7708950547185305253');
});

test('findSidebarRoot prefers populated #videoSideCard over empty #videoSideBar and resolves tabs and close svg', () => {
  const doc = createMockElement('body');
  const activeVideo = createMockElement('div', { id: 'sliderVideo', 'data-e2e': 'feed-active-video' });

  // Empty #videoSideBar sibling (must be ignored!)
  const emptySideBar = createMockElement('div', { id: 'videoSideBar' }, { rect: { left: 1245, top: 56, width: 0, height: 1238 } });
  const controlBar = createMockElement('div', { 'data-dhlp-control': 'true' }, { text: '钉住 ×' });
  emptySideBar.appendChild(controlBar);

  // Populated #videoSideCard
  const sideCard = createMockElement('div', { id: 'videoSideCard' }, { rect: { left: 909, top: 56, width: 336, height: 1238 } });
  const relatedCard = createMockElement('div', { id: 'relatedVideoCard' }, { rect: { left: 909, top: 56, width: 336, height: 1238 } });
  const header = createMockElement('div', {}, { rect: { left: 909, top: 56, width: 336, height: 49 } });
  const tabList = createMockElement('div', { role: 'tablist' }, { rect: { left: 925, top: 56, width: 304, height: 49 } });

  const tabAi = createMockElement('div', { role: 'tab', id: 'semiTabai_card', 'aria-controls': 'semiTabPanelai_card' }, { text: '' });
  const tabAuthor = createMockElement('div', { role: 'tab', id: 'semiTabauthor_card', 'aria-controls': 'semiTabPanelauthor_card' }, { text: 'TA的作品' });
  const tabComment = createMockElement(
    'div',
    { role: 'tab', id: 'semiTabcomment', 'aria-controls': 'semiTabPanelcomment', 'aria-selected': 'true' },
    { text: '评论' }
  );
  const tabRelated = createMockElement('div', { role: 'tab', id: 'semiTabrelated_card', 'aria-controls': 'semiTabPanelrelated_card' }, { text: '相关推荐' });
  const closeSvg = createMockElement('svg', {}, { rect: { left: 1201, top: 61, width: 36, height: 36 } });

  tabList.appendChild(tabAi);
  tabList.appendChild(tabAuthor);
  tabList.appendChild(tabComment);
  tabList.appendChild(tabRelated);
  header.appendChild(tabList);
  header.appendChild(closeSvg);
  relatedCard.appendChild(header);
  sideCard.appendChild(relatedCard);
  activeVideo.appendChild(emptySideBar);
  activeVideo.appendChild(sideCard);
  doc.appendChild(activeVideo);

  assert.equal(isSidebarPopulated(emptySideBar), false);
  assert.equal(isSidebarPopulated(sideCard), true);
  assert.equal(findSidebarRoot(activeVideo, doc), sideCard);

  assert.equal(classifyTabElement(tabAi), 'ai');
  assert.equal(classifyTabElement(tabAuthor), 'author');
  assert.equal(classifyTabElement(tabComment), 'comment');
  assert.equal(classifyTabElement(tabRelated), 'related');

  const tabs = findSidebarTabs(sideCard);
  assert.equal(tabs.ai, tabAi);
  assert.equal(tabs.author, tabAuthor);
  assert.equal(tabs.comment, tabComment);
  assert.equal(tabs.related, tabRelated);
  assert.equal(findSidebarCloseButton(sideCard), closeSvg);
});

test('findActionTriggers ignores Share popover elements containing "ai" substrings like container/detail/email', () => {
  const doc = createMockElement('body');
  const activeVideo = createMockElement('div', { 'data-e2e': 'feed-active-video' });
  doc.appendChild(activeVideo);

  const innerList = createMockElement('div', { class: 'D0ZulesG' }, { rect: { left: 1149, top: 514, width: 73, height: 720 } });
  const avatarLink = createMockElement(
    'a',
    { 'data-e2e': 'video-avatar', href: '/user/author' },
    { rect: { left: 1155, top: 549, width: 61, height: 61 } }
  );
  const diggBtn = createMockElement('div', { 'data-e2e': 'video-player-digg' }, { rect: { left: 1158, top: 644, width: 54, height: 99 } });
  const commentIcon = createMockElement('div', { 'data-e2e': 'feed-comment-icon' }, { rect: { left: 1150, top: 743, width: 70, height: 108 } });
  const sharePopover = createMockElement('div', { class: 'semi-always-dark _KRDPUZX' }, { rect: { left: 880, top: 880, width: 260, height: 180 } });
  const shareDetail = createMockElement(
    'div',
    { 'data-e2e': 'share-detail-container', 'aria-label': 'email share' },
    { rect: { left: 890, top: 900, width: 60, height: 40 } }
  );
  sharePopover.appendChild(shareDetail);
  const shareBtn = createMockElement('div', { 'data-e2e': 'video-player-share' }, { rect: { left: 1149, top: 958, width: 73, height: 108 } });

  innerList.appendChild(avatarLink);
  innerList.appendChild(diggBtn);
  innerList.appendChild(commentIcon);
  innerList.appendChild(sharePopover);
  innerList.appendChild(shareBtn);
  activeVideo.appendChild(innerList);

  const triggers = findActionTriggers(activeVideo);
  assert.equal(triggers.aiBtn, null);
  assert.equal(triggers.avatarBtn, avatarLink);
  assert.equal(triggers.commentBtn, commentIcon);
});

test('findSidebarRoot does not steal a previous slide sidebar when activeVideo already owns an empty #videoSideCard', () => {
  const doc = createMockElement('body');

  const prevVideo = createMockElement('div', { id: 'sliderVideo', 'data-e2e': 'feed-video' });
  const prevCard = createMockElement('div', { id: 'videoSideCard' });
  const prevTabList = createMockElement('div', { role: 'tablist' });
  const prevTab = createMockElement('div', { role: 'tab', id: 'semiTabcomment' }, { text: '评论' });
  prevTabList.appendChild(prevTab);
  prevCard.appendChild(prevTabList);
  prevVideo.appendChild(prevCard);

  const activeVideo = createMockElement('div', { id: 'sliderVideo', 'data-e2e': 'feed-active-video' });
  const activeEmptyCard = createMockElement('div', { id: 'videoSideCard' });
  const controlBar = createMockElement('div', { 'data-dhlp-control': 'true' }, { text: '×' });
  activeEmptyCard.appendChild(controlBar);
  activeVideo.appendChild(activeEmptyCard);

  doc.appendChild(prevVideo);
  doc.appendChild(activeVideo);

  assert.equal(isSidebarPopulated(activeEmptyCard), false);
  assert.equal(findSidebarRoot(activeVideo, doc), null);
});

test('isSidebarNativelyOpen rejects closed 图文 #videoSideCard (w=0) regardless of hashed class name', () => {
  const doc = createMockElement('body');

  // Background hidden feed slide
  const bgVideo = createMockElement('div', { id: 'sliderVideo', 'data-e2e': 'feed-active-video' }, { rect: { left: 0, top: 0, width: 0, height: 0 } });
  doc.appendChild(bgVideo);

  // Foreground search modal 图文 slide with closed width=0 (arbitrary hashed class yoHWkLaG)
  const modal = createMockElement('div', { 'data-e2e': 'modal-video-container' }, { rect: { left: 0, top: 0, width: 1418, height: 1305 } });
  const modalVideo = createMockElement('div', { id: 'sliderVideo', 'data-e2e': 'feed-active-video' }, { rect: { left: 0, top: 0, width: 1418, height: 1306 } });
  const sideCard = createMockElement(
    'div',
    {
      id: 'videoSideCard',
      class: 'JOT0FK4T I1t22JqH isDark yoHWkLaG bu9Wmr2w E0ZJuRbW'
    },
    { rect: { left: 1418, top: 0, width: 0, height: 1306 } }
  );
  const tabList = createMockElement('div', { role: 'tablist' });
  tabList.appendChild(createMockElement('div', { role: 'tab', id: 'semiTabauthor_card' }, { text: 'TA的作品' }));
  tabList.appendChild(createMockElement('div', { role: 'tab', id: 'semiTabcomment' }, { text: '评论' }));
  sideCard.appendChild(tabList);
  modalVideo.appendChild(sideCard);
  modal.appendChild(modalVideo);
  doc.appendChild(modal);

  assert.equal(findActiveVideoRoot(doc), modalVideo);
  assert.equal(isSidebarPopulated(sideCard), true);
  assert.equal(isSidebarNativelyOpen(sideCard), false);
  assert.equal(findSidebarRoot(modalVideo, doc, { requireNativelyOpen: true }), null);

  // Once Douyin opens it (width expands to 336, arbitrary hashed class DNwaoE0_), probing succeeds
  sideCard.className = 'JOT0FK4T I1t22JqH isDark DNwaoE0_ bu9Wmr2w E0ZJuRbW';
  sideCard._rect = { left: 1082, top: 0, width: 336, height: 1306 };
  assert.equal(isSidebarNativelyOpen(sideCard), true);
  assert.equal(findSidebarRoot(modalVideo, doc, { requireNativelyOpen: true }), sideCard);
});

test('findCommentImageTarget matches comment photos/overlays and ignores avatars, inline emojis, and non-comment tabs', () => {
  const sideCard = createMockElement('div', { id: 'videoSideCard' }, { rect: { left: 900, top: 60, width: 480, height: 800 } });
  const tabList = createMockElement('div', { role: 'tablist' });
  const tabComment = createMockElement('div', { role: 'tab', id: 'semiTabcomment', 'aria-selected': 'true' }, { text: '评论' });
  const tabAuthor = createMockElement('div', { role: 'tab', id: 'semiTabauthor_card', 'aria-selected': 'false' }, { text: 'TA的作品' });
  tabList.appendChild(tabComment);
  tabList.appendChild(tabAuthor);
  sideCard.appendChild(tabList);

  const commentList = createMockElement('div', { 'data-e2e': 'comment-list' });
  const commentItem = createMockElement('div', { 'data-e2e': 'comment-item' });

  // 1. User avatar inside /user/ link -> must be ignored
  const avatarLink = createMockElement('a', { href: '/user/MS4wLjABAAAA' });
  const avatarImg = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/avatar.jpeg', alt: '用户头像' },
    { rect: { left: 920, top: 140, width: 40, height: 40 } }
  );
  avatarLink.appendChild(avatarImg);

  // 2. Small inline emoji -> must be ignored
  const emojiImg = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/emoji.png', alt: '[微笑]' },
    { rect: { left: 970, top: 160, width: 20, height: 20 } }
  );

  // 3. Comment photo inside wrapper with overlay -> both img and overlay must resolve to commentPhoto
  const mediaBox = createMockElement('div', { class: 'comment-media-box' }, { rect: { left: 970, top: 200, width: 120, height: 150 } });
  const commentPhoto = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/comment-photo.jpeg' },
    { rect: { left: 970, top: 200, width: 120, height: 150 } }
  );
  const photoOverlay = createMockElement('div', { class: 'gif-badge' }, { rect: { left: 970, top: 200, width: 120, height: 150 } });
  mediaBox.appendChild(commentPhoto);
  mediaBox.appendChild(photoOverlay);

  commentItem.appendChild(avatarLink);
  commentItem.appendChild(emojiImg);
  commentItem.appendChild(mediaBox);
  commentList.appendChild(commentItem);
  sideCard.appendChild(commentList);

  assert.equal(findCommentImageTarget(avatarImg, sideCard), null);
  assert.equal(findCommentImageTarget(emojiImg, sideCard), null);
  assert.equal(findCommentImageTarget(commentPhoto, sideCard), commentPhoto);
  assert.equal(findCommentImageTarget(photoOverlay, sideCard), commentPhoto);

  // When active tab switches to TA的作品, comment image lookup is disabled
  tabComment.attributes['aria-selected'] = 'false';
  tabAuthor.attributes['aria-selected'] = 'true';
  assert.equal(findCommentImageTarget(commentPhoto, sideCard), null);
});

test('isOverlayModalCandidate, findLightboxHighResImg, and findLightboxCloseButton resolve HD lightbox elements', () => {
  const doc = createMockElement('body');
  const sideCard = createMockElement('div', { id: 'videoSideCard' }, { rect: { left: 900, top: 60, width: 480, height: 800 } });
  const sidebarThumb = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/thumb-120.jpeg' },
    { rect: { left: 970, top: 200, width: 120, height: 150 } }
  );
  sideCard.appendChild(sidebarThumb);

  const previewOverlay = createMockElement('div', { 'data-dhlp-preview': 'true' });
  const videoModal = createMockElement('div', { 'data-e2e': 'modal-video-container' }, { rect: { left: 0, top: 0, width: 1280, height: 800 } });
  const videoEl = createMockElement('video');
  videoModal.appendChild(videoEl);

  const lightboxPortal = createMockElement('div', { class: 'semi-portal' }, { rect: { left: 0, top: 0, width: 1280, height: 800 } });
  const dialog = createMockElement('div', { role: 'dialog', 'aria-modal': 'true' }, { rect: { left: 0, top: 0, width: 1280, height: 800 } });
  const miniStripThumb = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/thumb-120.jpeg' },
    { rect: { left: 600, top: 740, width: 48, height: 48 } }
  );
  const hdPhoto = createMockElement(
    'img',
    { src: 'https://p3.douyinpic.com/origin-1080.jpeg' },
    { rect: { left: 240, top: 60, width: 800, height: 660 } }
  );
  hdPhoto.naturalWidth = 1080;
  hdPhoto.naturalHeight = 1440;
  const closeBtn = createMockElement(
    'button',
    { 'aria-label': '关闭' },
    { rect: { left: 1210, top: 24, width: 36, height: 36 } }
  );

  dialog.appendChild(miniStripThumb);
  dialog.appendChild(hdPhoto);
  dialog.appendChild(closeBtn);
  lightboxPortal.appendChild(dialog);

  doc.appendChild(sideCard);
  doc.appendChild(previewOverlay);
  doc.appendChild(videoModal);
  doc.appendChild(lightboxPortal);

  const opts = { sidebarRoot: sideCard, previewEl: previewOverlay, viewport: { width: 1280, height: 800 } };
  assert.equal(isOverlayModalCandidate(sideCard, opts), false);
  assert.equal(isOverlayModalCandidate(previewOverlay, opts), false);
  assert.equal(isOverlayModalCandidate(videoModal, opts), false);
  assert.equal(isOverlayModalCandidate(lightboxPortal, opts), true);

  const picked = findLightboxHighResImg([lightboxPortal, sidebarThumb], {
    thumbSrc: 'https://p3.douyinpic.com/thumb-120.jpeg',
    sidebarRoot: sideCard,
    previewEl: previewOverlay,
    existingImgs: new Set([sidebarThumb])
  });
  assert.equal(picked, hdPhoto);
  assert.equal(findLightboxCloseButton(lightboxPortal, { width: 1280, height: 800 }), closeBtn);
});
