// Optional browser integration test. Requires Playwright + its Chromium browser.
// PLAYWRIGHT_MODULE may point to a preinstalled playwright/index.mjs.
// Run with --live to call the supplied public sample API (response isn't committed).
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fixture, shareUrl } from "../tests/fixtures/agentmore.js";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : "playwright");
const live = process.argv.includes("--live");
const url = live ? "https://agentmore.chatglm.cn/shareDetail/6af3f70c0ea4adb1ddb8101a/6af3f7482327ebafc9fb7408?share_conversation_id=6af9b001627658eaa1f2970d" : shareUrl;
const root = path.resolve(import.meta.dirname, "..");
const profile = await mkdtemp(path.join(os.tmpdir(), "context-exporter-browser-"));
const context = await chromium.launchPersistentContext(profile, {
  headless: true, acceptDownloads: true, viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`]
});
const errors = [];
let apiRequests = 0;
try {
  const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  worker.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  const extensionId = new URL(worker.url()).host;
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await context.route("https://agentmore.chatglm.cn/shareDetail/**", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>AgentMore 分享页 · 扩展验证</title><body style="background:#f4f5f1;color:#213b33;font:16px/1.8 system-ui;padding:50px 100px"><p style="font-size:24px">AgentMore <span style="font-size:13px;color:#6f8473">分享页 · 测试环境</span></p><h1 style="margin-top:90px;font-size:36px">每一段思考，都可以继续。</h1><p style="color:#6f8473">此页用于验证扩展的启用、导出与下载流程。</p><div style="max-width:660px;background:white;padding:28px;border-radius:20px;margin-top:40px"><strong>用户</strong><p>将这段对话带到下一个窗口。</p><hr style="border:0;border-top:1px solid #eee"><strong>助手</strong><p>保留上下文，继续交流。</p></div></body></html>'
  }));
  if (!live) {
    await context.route("https://agentmore.chatglm.cn/chatglm/agent-api/share/conversation/info/**", route => {
      apiRequests++;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(fixture()) });
    });
  }
  await page.goto(url);
  const cdp = await context.newCDPSession(page);
  async function findNode(predicate) {
    const { root: document } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    function visit(node) {
      if (predicate(node)) return node;
      for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) { const found = visit(child); if (found) return found; }
    }
    return visit(document);
  }
  function attr(node, key) { const i = (node.attributes || []).indexOf(key); return i < 0 ? undefined : node.attributes[i + 1]; }
  async function nodeByClass(cls) { return findNode(node => (attr(node, "class") || "").split(" ").includes(cls)); }
  async function call(node, code, args = []) {
    assert.ok(node, "Expected DOM node");
    const { object } = await cdp.send("DOM.resolveNode", { nodeId: node.nodeId });
    const result = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: code, arguments: args.map(value => ({ value })), returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  }
  async function waitClass(cls) {
    for (let i = 0; i < 50; i++) { const node = await nodeByClass(cls); if (node) return node; await new Promise(r => setTimeout(r, 100)); }
    throw new Error(`Missing .${cls}`);
  }
  assert.equal(await nodeByClass("fab"), undefined, "Disabled by default");
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator("#enabled").check();
  await popup.waitForFunction(() => !document.querySelector("#enabled").disabled);
  await call(await waitClass("fab"), "function(){this.click()}");
  assert.equal(await call(await nodeByClass("panel"), "function(){return this.hidden}"), false);
  const firstDownload = page.waitForEvent("download", { timeout: 45000 });
  await call(await nodeByClass("download"), "function(){this.click()}");
  const mdDownload = await firstDownload;
  const md = await readFile(await mdDownload.path(), "utf8");
  assert.ok(md.startsWith("# ")); assert.match(md, /界面选择模型：glm-5.3/);
  assert.doesNotMatch(md, /测试思考|测试工具结果/);
  assert.equal((md.match(/^## \d+\./gm) || []).length, live ? 12 : 4);
  // Export Markdown again with both optional trace categories enabled.
  const { root: doc } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const inputs = [];
  function collect(node) { if (node.nodeName === "INPUT") inputs.push(node); for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) collect(child); }
  collect(doc);
  for (const input of inputs) await call(input, "function(){this.checked=true}");
  const secondDownload = page.waitForEvent("download", { timeout: 45000 });
  await call(await nodeByClass("download"), "function(){this.click()}");
  const fullDownload = await secondDownload;
  const full = await readFile(await fullDownload.path(), "utf8");
  assert.match(fullDownload.suggestedFilename(), /\.md$/);
  assert.match(full, /思考内容包含；工具记录包含/);
  if (!live) { assert.match(full, /测试思考/); assert.match(full, /测试工具结果/); }
  if (!live) assert.equal(apiRequests, 2);
  const artifactDir = process.env.SMOKE_ARTIFACT_DIR;
  if (artifactDir) {
    await mkdir(artifactDir, { recursive: true });
    await page.screenshot({ path: path.join(artifactDir, live ? "export-live.png" : "export-panel.png") });
    await popup.screenshot({ path: path.join(artifactDir, "export-popup.png") });
  }
  await popup.locator("#enabled").uncheck();
  for (let i = 0; i < 30 && await nodeByClass("fab"); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(await nodeByClass("fab"), undefined, "Disable removes floating UI");
  await popup.locator("#enabled").check();
  await waitClass("fab");
  await page.evaluate(() => history.pushState({}, "", "/"));
  for (let i = 0; i < 30 && await nodeByClass("fab"); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(await nodeByClass("fab"), undefined, "SPA navigation removes floating UI");
  await page.evaluate(url => history.pushState({}, "", url), url);
  await waitClass("fab");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ mode: live ? "live API + isolated test share page" : "synthetic API + isolated test share page", extensionLoaded: true, markdownDownloaded: mdDownload.suggestedFilename(), fullMarkdownDownloaded: fullDownload.suggestedFilename(), messages: (md.match(/^## \d+\./gm) || []).length, popupToggle: "OK", spaNavigation: "OK", errors }, null, 2));
} finally {
  await context.close();
  // profile is exclusively created by mkdtemp in this script.
  await rm(profile, { recursive: true, force: true });
}
