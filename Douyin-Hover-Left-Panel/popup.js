(function () {
  'use strict';

  const { DEFAULT_SETTINGS, normalizeSettings } = globalThis.DouyinHoverState;
  const STORAGE_KEY = 'dhlpSettings';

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
    resetBtn: document.getElementById('resetBtn'),
    statusText: document.getElementById('statusText')
  };

  let currentSettings = { ...DEFAULT_SETTINGS };

  function render(settings) {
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
  }

  function save(partial) {
    const next = normalizeSettings({ ...currentSettings, ...partial });
    render(next);
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
      chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => {
        els.statusText.textContent = '设置已保存并实时生效';
      });
    }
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
  els.resetBtn.addEventListener('click', () => {
    save({ ...DEFAULT_SETTINGS });
    els.statusText.textContent = '已恢复默认设置';
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get({ [STORAGE_KEY]: DEFAULT_SETTINGS }, (items) => {
      render(items[STORAGE_KEY]);
    });
  } else {
    render(DEFAULT_SETTINGS);
  }
})();
