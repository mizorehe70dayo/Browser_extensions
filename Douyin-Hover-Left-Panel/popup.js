(function () {
  'use strict';

  const { DEFAULT_SETTINGS, normalizeSettings } = globalThis.DouyinHoverState;
  const MediaApi = globalThis.DouyinMedia;
  const STORAGE_KEY = 'dhlpSettings';
  const FAB_POS_KEY = 'dhlpFabPosition';

  const els = {
    enabled: document.getElementById('enabled'),
    hoverDelayMs: document.getElementById('hoverDelayMs'),
    hoverDelayMsValue: document.getElementById('hoverDelayMsValue'),
    crossGraceMs: document.getElementById('crossGraceMs'),
    crossGraceMsValue: document.getElementById('crossGraceMsValue'),
    panelWidthPx: document.getElementById('panelWidthPx'),
    panelWidthPxValue: document.getElementById('panelWidthPxValue'),
    panelOpacity: document.getElementById('panelOpacity'),
    panelOpacityValue: document.getElementById('panelOpacityValue'),
    panelBackdropBlur: document.getElementById('panelBackdropBlur'),
    cleanShareLink: document.getElementById('cleanShareLink'),
    downloadButtonEnabled: document.getElementById('downloadButtonEnabled'),
    downloadAutoLike: document.getElementById('downloadAutoLike'),
    downloadPreferH264: document.getElementById('downloadPreferH264'),
    downloadSubdir: document.getElementById('downloadSubdir'),
    videoFilenameTemplate: document.getElementById('videoFilenameTemplate'),
    galleryFolderTemplate: document.getElementById('galleryFolderTemplate'),
    galleryImageTemplate: document.getElementById('galleryImageTemplate'),
    tokenChips: document.getElementById('tokenChips'),
    videoPathPreview: document.getElementById('videoPathPreview'),
    galleryPathPreview: document.getElementById('galleryPathPreview'),
    resetFabPosBtn: document.getElementById('resetFabPosBtn'),
    resetBtn: document.getElementById('resetBtn'),
    statusText: document.getElementById('statusText')
  };

  let currentSettings = { ...DEFAULT_SETTINGS };
  let activeTemplateInput = els.videoFilenameTemplate;

  const templateInputMap = new Map([
    [els.downloadSubdir, 'downloadSubdir'],
    [els.videoFilenameTemplate, 'videoFilenameTemplate'],
    [els.galleryFolderTemplate, 'galleryFolderTemplate'],
    [els.galleryImageTemplate, 'galleryImageTemplate']
  ]);

  function updatePathPreviews(settings) {
    if (!MediaApi) return;
    const sampleNow = new Date();
    const videoPath = MediaApi.buildVideoDownloadPath({
      subdir: settings.downloadSubdir,
      videoFilenameTemplate: settings.videoFilenameTemplate,
      context: {
        author: '作者名',
        title: '视频标题',
        awemeId: '741234567890',
        createTime: Math.floor(sampleNow.getTime() / 1000),
        quality: '1080p',
        now: sampleNow
      }
    });
    const galleryPath = MediaApi.buildGalleryImagePath({
      subdir: settings.downloadSubdir,
      galleryFolderTemplate: settings.galleryFolderTemplate,
      galleryImageTemplate: settings.galleryImageTemplate,
      index: 1,
      ext: '.jpg',
      context: {
        author: '作者名',
        title: '图文标题',
        awemeId: '741234567890',
        createTime: Math.floor(sampleNow.getTime() / 1000),
        quality: '原图',
        now: sampleNow
      }
    });
    if (els.videoPathPreview) {
      els.videoPathPreview.textContent = `视频：${videoPath}`;
    }
    if (els.galleryPathPreview) {
      els.galleryPathPreview.textContent = `图文：${galleryPath}`;
    }
  }

  function render(settings, options) {
    const preserveTextInputs = Boolean(options && options.preserveTextInputs);
    currentSettings = normalizeSettings(settings);
    els.enabled.checked = currentSettings.enabled;
    els.hoverDelayMs.value = String(currentSettings.hoverDelayMs);
    els.hoverDelayMsValue.textContent = `${currentSettings.hoverDelayMs} ms`;
    els.crossGraceMs.value = String(currentSettings.crossGraceMs);
    els.crossGraceMsValue.textContent = `${currentSettings.crossGraceMs} ms`;
    els.panelWidthPx.value = String(currentSettings.panelWidthPx);
    els.panelWidthPxValue.textContent = `${currentSettings.panelWidthPx} px`;
    const opacityPct = Math.round(currentSettings.panelOpacity * 100);
    els.panelOpacity.value = String(opacityPct);
    els.panelOpacityValue.textContent = `${opacityPct}%`;
    els.panelBackdropBlur.checked = currentSettings.panelBackdropBlur;
    els.cleanShareLink.checked = currentSettings.cleanShareLink;

    els.downloadButtonEnabled.checked = currentSettings.downloadButtonEnabled;
    els.downloadAutoLike.checked = currentSettings.downloadAutoLike;
    els.downloadPreferH264.checked = currentSettings.downloadPreferH264;

    if (!preserveTextInputs) {
      els.downloadSubdir.value = currentSettings.downloadSubdir;
      els.videoFilenameTemplate.value = currentSettings.videoFilenameTemplate;
      els.galleryFolderTemplate.value = currentSettings.galleryFolderTemplate;
      els.galleryImageTemplate.value = currentSettings.galleryImageTemplate;
    }

    updatePathPreviews(currentSettings);
  }

  function save(partial, options) {
    const next = normalizeSettings({ ...currentSettings, ...partial });
    render(next, options);
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => {
        els.statusText.textContent = '设置已保存并实时生效';
      });
    }
  }

  function insertTokenAtCursor(inputEl, token) {
    if (!inputEl) return;
    const start = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : inputEl.value.length;
    const end = typeof inputEl.selectionEnd === 'number' ? inputEl.selectionEnd : inputEl.value.length;
    const nextVal = inputEl.value.slice(0, start) + token + inputEl.value.slice(end);
    inputEl.value = nextVal;
    inputEl.focus();
    const nextCursor = start + token.length;
    try {
      inputEl.setSelectionRange(nextCursor, nextCursor);
    } catch {
      // ignore
    }
    const fieldKey = templateInputMap.get(inputEl);
    if (fieldKey) {
      save({ [fieldKey]: nextVal }, { preserveTextInputs: true });
    }
  }

  function buildTokenChips() {
    if (!els.tokenChips || !MediaApi || !Array.isArray(MediaApi.TEMPLATE_FIELDS)) return;
    els.tokenChips.textContent = '';
    for (const field of MediaApi.TEMPLATE_FIELDS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn';
      btn.textContent = `${field.label} ${field.token}`;
      btn.title = `插入 ${field.token}`;
      btn.addEventListener('mousedown', (e) => {
        // Prevent blur so cursor position in target input stays intact
        e.preventDefault();
      });
      btn.addEventListener('click', () => {
        insertTokenAtCursor(activeTemplateInput || els.videoFilenameTemplate, field.token);
      });
      els.tokenChips.appendChild(btn);
    }
  }

  for (const [inputEl, key] of templateInputMap.entries()) {
    if (!inputEl) continue;
    inputEl.addEventListener('focus', () => {
      activeTemplateInput = inputEl;
    });
    inputEl.addEventListener('input', () => {
      save({ [key]: inputEl.value }, { preserveTextInputs: true });
    });
    inputEl.addEventListener('change', () => {
      save({ [key]: inputEl.value });
    });
  }

  els.enabled.addEventListener('change', () => save({ enabled: els.enabled.checked }));
  els.hoverDelayMs.addEventListener('input', () =>
    save({ hoverDelayMs: Number(els.hoverDelayMs.value) })
  );
  els.crossGraceMs.addEventListener('input', () =>
    save({ crossGraceMs: Number(els.crossGraceMs.value) })
  );
  els.panelWidthPx.addEventListener('input', () =>
    save({ panelWidthPx: Number(els.panelWidthPx.value) })
  );
  els.panelOpacity.addEventListener('input', () =>
    save({ panelOpacity: Number(els.panelOpacity.value) / 100 })
  );
  els.panelBackdropBlur.addEventListener('change', () =>
    save({ panelBackdropBlur: els.panelBackdropBlur.checked })
  );
  els.cleanShareLink.addEventListener('change', () =>
    save({ cleanShareLink: els.cleanShareLink.checked })
  );
  els.downloadButtonEnabled.addEventListener('change', () =>
    save({ downloadButtonEnabled: els.downloadButtonEnabled.checked })
  );
  els.downloadAutoLike.addEventListener('change', () =>
    save({ downloadAutoLike: els.downloadAutoLike.checked })
  );
  els.downloadPreferH264.addEventListener('change', () =>
    save({ downloadPreferH264: els.downloadPreferH264.checked })
  );

  els.resetFabPosBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.remove(FAB_POS_KEY, () => {
        els.statusText.textContent = '悬浮下载按钮位置已重置';
      });
    }
  });

  els.resetBtn.addEventListener('click', () => {
    save({ ...DEFAULT_SETTINGS });
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.remove(FAB_POS_KEY);
    }
    els.statusText.textContent = '已恢复默认设置';
  });

  buildTokenChips();

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get({ [STORAGE_KEY]: DEFAULT_SETTINGS }, (items) => {
      render(items[STORAGE_KEY]);
    });
  } else {
    render(DEFAULT_SETTINGS);
  }
})();
