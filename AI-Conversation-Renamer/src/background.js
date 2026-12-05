import { generateTitle, listModels, modelsEndpoint } from './openai.js';
import { modelLookupKey, permissionFor, settingsKey, validateConnection, validateSettings } from './settings.js';

const siteOrigins = new Set(chrome.runtime.getManifest().content_scripts.flatMap(
  ({ matches }) => matches.map(pattern => new URL(pattern).origin),
));

async function requestApiPermission(endpoint) {
  const permission = permissionFor(endpoint);
  // Request before the first await to retain the popup's user gesture. The worker
  // finishes saving even if Chrome closes the popup while showing its prompt.
  if (!(await chrome.permissions.request(permission))) {
    throw new Error('未授权访问 API 域名。');
  }
  return permission;
}

async function saveSettings(values) {
  const settings = validateSettings(values);
  const permission = await requestApiPermission(settings.endpoint);
  const { [settingsKey]: previous } = await chrome.storage.local.get(settingsKey);
  await chrome.storage.local.set({ [settingsKey]: settings });
  if (previous) {
    const oldPermission = permissionFor(previous.endpoint);
    if (oldPermission.origins[0] !== permission.origins[0]) await chrome.permissions.remove(oldPermission);
  }
  await chrome.storage.session.remove(modelLookupKey);
}

async function lookupModels(values) {
  const connection = validateConnection(values);
  const url = modelsEndpoint(connection.endpoint);
  let result;
  try {
    await requestApiPermission(connection.endpoint);
    result = { models: await listModels(url, connection.key) };
  } catch (error) {
    result = { error: error.message };
  }
  // An API permission prompt can close the toolbar popup. Keep its draft and result
  // in extension session storage so reopening the popup can resume model selection.
  await chrome.storage.session.set({ [modelLookupKey]: { draft: { ...connection, model: values.model }, ...result } });
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'save-settings' || message?.type === 'list-models') {
    if (sender.url !== chrome.runtime.getURL('popup.html')) return;
    void (async () => {
      try {
        if (message.type === 'list-models') {
          sendResponse(await lookupModels(message.settings));
        } else {
          await saveSettings(message.settings);
          sendResponse({ saved: true });
        }
      } catch (error) {
        sendResponse({ error: error.message });
      }
    })();
    return true;
  }
  if (message?.type !== 'generate-title' || sender.frameId !== 0 || !siteOrigins.has(sender.origin)) return;
  void (async () => {
    try {
      if (typeof message.transcript !== 'string' || !message.transcript.trim() || message.transcript.length > 4000) {
        throw new Error('会话开头内容无效。');
      }
      const { [settingsKey]: settings } = await chrome.storage.local.get(settingsKey);
      const title = await generateTitle(settings, message.transcript);
      sendResponse({ title });
    } catch (error) {
      sendResponse({ error: error.message });
    }
  })();
  return true;
});
