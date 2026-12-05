import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateTitle, listModels, modelsEndpoint } from '../src/openai.js';
import { permissionFor, validateSettings } from '../src/settings.js';

test('设置保留兼容网关完整路径和本地端口，授权范围按域名匹配', () => {
  const settings = validateSettings({
    endpoint: ' http://127.0.0.1:11434/compatible/v1/chat/completions ', model: ' local-model ', key: ' ',
  });
  assert.equal(settings.endpoint, 'http://127.0.0.1:11434/compatible/v1/chat/completions');
  assert.deepEqual(permissionFor(settings.endpoint), { origins: ['http://127.0.0.1/*'] });
  assert.equal(settings.model, 'local-model');
  assert.throws(() => validateSettings({ ...settings, endpoint: 'http://api.example.com/v1/chat/completions' }), /HTTPS/u);
  assert.throws(() => validateSettings({ ...settings, endpoint: 'https://user@api.example.com/' }), /HTTPS/u);
  assert.throws(() => validateSettings({ ...settings, model: ' ' }), /模型名/u);
});

test('OpenAI 请求、模型输出和 HTTP 错误', async () => {
  globalThis.chrome = { permissions: { contains: async () => true } };
  let request;
  let status = 200;
  let response = { choices: [{ message: { content: '「月相与月食」\n第二行' } }] };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    request = { path: req.url, token: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks)) };
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const settings = { endpoint: 'http://127.0.0.1:' + server.address().port + '/v1/chat/completions', model: 'example', key: 'test-key' };
    assert.equal(await generateTitle(settings, '用户：为什么会有月相？'), '月相与月食');
    assert.equal(request.path, '/v1/chat/completions');
    assert.equal(request.token, 'Bearer test-key');
    assert.equal(request.body.model, 'example');
    assert.equal(request.body.stream, false);
    assert.deepEqual(request.body.messages[1], { role: 'user', content: '用户：为什么会有月相？' });
    response = { choices: [{ message: { content: '' } }] };
    await assert.rejects(generateTitle({ ...settings, key: '' }, '用户：问题'), /没有返回标题/u);
    assert.equal(request.token, undefined);
    status = 429;
    await assert.rejects(generateTitle(settings, '用户：问题'), /HTTP 429/u);
  } finally {
    delete globalThis.chrome;
    server.close();
  }
});

test('模型查询保留网关路径和查询参数，列出可用 ID 并报告鉴权失败', async () => {
  let request;
  let status = 200;
  let data = [{ id: 'provider/z' }, { id: 'a' }, { id: 'provider/z' }, { id: '' }, { id: 3 }];
  const server = createServer((req, res) => {
    request = { method: req.method, path: req.url, token: req.headers.authorization };
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/gateway/v1/';
    const endpoint = modelsEndpoint(base + 'chat/completions/?api-version=1');
    assert.throws(() => modelsEndpoint(base + 'generate'), /以 \/chat\/completions/u);
    assert.deepEqual(await listModels(endpoint, 'test-key'), ['a', 'provider/z']);
    assert.deepEqual(request, { method: 'GET', path: '/gateway/v1/models?api-version=1', token: 'Bearer test-key' });
    data = [];
    await assert.rejects(listModels(endpoint, ''), /未返回可选模型/u);
    assert.equal(request.token, undefined);
    status = 401;
    await assert.rejects(listModels(endpoint, 'bad-key'), /HTTP 401.*API Key/u);
  } finally {
    server.close();
  }
});
