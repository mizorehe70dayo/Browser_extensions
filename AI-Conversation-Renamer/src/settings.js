export const settingsKey = 'openAiSettings';
export const modelLookupKey = 'openAiModelLookup';
export const defaultEndpoint = 'https://api.openai.com/v1/chat/completions';

export function validateConnection(values) {
  let endpoint;
  try { endpoint = new URL(values.endpoint.trim()); } catch { /* Invalid address. */ }
  const key = values.key.trim();
  const isLocal = endpoint && ['localhost', '127.0.0.1'].includes(endpoint.hostname);
  if (!endpoint || endpoint.username || endpoint.password || endpoint.hash ||
      (endpoint.protocol !== 'https:' && !(isLocal && endpoint.protocol === 'http:'))) {
    throw new Error('请输入完整的 HTTPS 请求地址。本地 localhost 和 127.0.0.1 也支持 HTTP。');
  }
  return { endpoint: endpoint.href, key };
}

export function validateSettings(values) {
  const connection = validateConnection(values);
  const model = values.model.trim();
  if (!model) throw new Error('请输入模型名。');
  return { ...connection, model };
}

export function permissionFor(endpoint) {
  const { protocol, hostname } = new URL(endpoint);
  return { origins: [protocol + '//' + hostname + '/*'] };
}
