import { defaultEndpoint, modelLookupKey, settingsKey } from './src/settings.js';

const form = document.querySelector('form');
const button = form.querySelector('button[type="submit"]');
const fetchModels = document.querySelector('#fetch-models');
const picker = document.querySelector('#model-picker');
const status = document.querySelector('#status');
const endpoint = form.elements.namedItem('endpoint');
const model = form.elements.namedItem('model');
const key = form.elements.namedItem('key');
let interacted = false;

function showStatus(text, error = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', error);
}

function setBusy(busy) {
  for (const control of [endpoint, model, key, button, fetchModels, picker]) control.disabled = busy;
}

function currentSettings() {
  return { endpoint: endpoint.value, model: model.value, key: key.value };
}

function showModels(models) {
  picker.replaceChildren(new Option('选择默认模型', '', true, true));
  picker.options[0].disabled = true;
  const options = document.createDocumentFragment();
  for (const id of models) options.append(new Option(id, id));
  picker.append(options);
  picker.hidden = false;
  showStatus('找到 ' + models.length + ' 个模型。');
}

function restoreLookup(lookup) {
  if (!lookup || interacted) return;
  endpoint.value = lookup.draft.endpoint;
  model.value = lookup.draft.model;
  key.value = lookup.draft.key;
  if (lookup.models) showModels(lookup.models);
  else showStatus(lookup.error, true);
}

try {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const { [settingsKey]: saved } = await chrome.storage.local.get(settingsKey);
  endpoint.value = saved?.endpoint ?? defaultEndpoint;
  model.value = saved?.model ?? '';
  key.value = saved?.key ?? '';
  chrome.storage.session.onChanged.addListener(changes => restoreLookup(changes[modelLookupKey]?.newValue));
  const { [modelLookupKey]: lookup } = await chrome.storage.session.get(modelLookupKey);
  restoreLookup(lookup);
  setBusy(false);
} catch {
  showStatus('无法读取扩展配置，请重新打开弹窗。', true);
}

form.addEventListener('input', event => {
  if (event.target === picker) return;
  interacted = true;
  showStatus('');
  picker.value = '';
  if (event.target === endpoint || event.target === key) picker.hidden = true;
});

fetchModels.addEventListener('click', async () => {
  if (!endpoint.reportValidity()) return;
  interacted = true;
  picker.hidden = true;
  setBusy(true);
  showStatus('正在获取模型…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'list-models', settings: currentSettings() });
    if (!result?.models) throw new Error(result?.error || '无法获取模型，请重试。');
    showModels(result.models);
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    setBusy(false);
  }
  if (!picker.hidden) picker.focus();
});

async function save(successMessage) {
  interacted = true;
  setBusy(true);
  showStatus('正在保存…');
  try {
    const result = await chrome.runtime.sendMessage({
      type: 'save-settings',
      settings: currentSettings(),
    });
    if (!result?.saved) throw new Error(result?.error || '无法保存扩展配置，请重试。');
    showStatus(successMessage);
  } catch (error) {
    showStatus(error.message, true);
    picker.value = '';
  } finally {
    setBusy(false);
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void save('配置已保存。');
});

picker.addEventListener('change', () => {
  if (!picker.value) return;
  model.value = picker.value;
  void save('默认模型已保存。');
});
