import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { md5 } from "../src/core/md5.js";
import { parseShareUrl, createHeaders, fetchSharedConversation } from "../src/providers/agentmore/request.js";
import { normalizeAgentMore, normalizeText } from "../src/providers/agentmore/normalize.js";
import { exportMarkdown, buildFilename, codeFence } from "../src/core/export.js";
import { fixture, shareUrl } from "./fixtures/agentmore.js";
const source = parseShareUrl(shareUrl);
const normalized = () => normalizeAgentMore(fixture(), source, "2026-11-15T13:00:00.000Z");

test("MD5 matches Node's implementation for Unicode and padding boundaries", () => {
  for (const value of ["", "abc", "智谱😀", ...[55, 56, 63, 64, 65, 128, 1000].map(n => "x".repeat(n))]) {
    assert.equal(md5(value), createHash("md5").update(value).digest("hex"));
  }
});
test("share URLs are strictly scoped and tracking parameters removed", () => {
  assert.equal(source.shareId, "cccccccccccccccccccccccc");
  assert.doesNotMatch(source.shareUrl, /share_by/);
  for (const url of ["https://evil.example/" + shareUrl, shareUrl.replace("https:", "http:"), shareUrl.replace("agentmore.chatglm.cn", "agentmore.chatglm.cn.evil.example"), shareUrl.replace("share_conversation_id", "share_id"), shareUrl.replace("/aaaaaaaaaaaaaaaaaaaaaaaa/", "/group/"), shareUrl.replace("cccccccccccccccccccccccc", "../private")]) assert.equal(parseShareUrl(url), null);
});
test("request signature reproduces site's checksum and MD5 protocol", () => {
  const headers = createHeaders(1794747600123, "fixture-nonce", "fixture-device");
  const timestamp = "1794747600123";
  const digits = [...timestamp].map(Number);
  const expected = timestamp.slice(0, -2) + ((digits.reduce((a, b) => a + b, 0) - digits.at(-2)) % 10) + timestamp.at(-1);
  assert.equal(headers["X-Timestamp"], expected);
  assert.equal(headers["X-Sign"], createHash("md5").update(`${expected}-fixture-nonce-8a1317a7468aa3ad86e997d08f3f31cb`).digest("hex"));
});
test("fetch uses fixed anonymous endpoint and rejects errors or schema changes", async () => {
  await fetchSharedConversation({ ...source, endpoint: "https://evil.example/" }, async (url, options) => {
    assert.equal(url, source.endpoint); assert.equal(options.credentials, "omit"); assert.equal(options.redirect, "error");
    return { ok: true, json: async () => fixture() };
  });
  for (const [payload, expected] of [[{ status: 40001 }, /40001/], [{ status: 0, result: {} }, /结构已变化/], [{ status: 0, result: { messages: [] } }, /没有可导出/]]) {
    await assert.rejects(fetchSharedConversation(source, async () => ({ ok: true, json: async () => payload })), expected);
  }
  await assert.rejects(fetchSharedConversation({ ...source, shareId: "bad" }), /无效/);
});
test("normalization preserves record order, roles, models, raw time and 64-bit IDs", () => {
  const d = normalized(), c = d.conversation;
  assert.equal(c.turnCount, 2); assert.equal(c.messageCount, 4);
  assert.deepEqual(c.selectedModels, ["glm-5.3"]);
  assert.deepEqual(c.internalModels, ["moe_53", "other-model"]);
  assert.equal(c.firstSharedMessageAt, "2026-11-11 13:04:09"); assert.equal(c.sourceTimeZone, null);
  assert.equal(d.messages[0].messageId, "90071992547409931234");
  assert.deepEqual(d.messages.map(m => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(d.messages[1].blocks.map(b => b.kind), ["thinking", "tool_call", "tool_result", "text"]);
  assert.equal(d.messages[1].blocks[2].sourceRole, "tool");
  assert.equal(d.messages[1].blocks[0].timing.start_time_ms, 1794373451226);
  assert.ok(d.warnings.some(w => /未识别/.test(w))); assert.ok(d.warnings.some(w => /未标记完成/.test(w)));
});
test("escaped CRLF preprocessing is narrow and leaves code and JSON escapes intact", () => {
  assert.equal(normalizeText("a\\r\\nb\\r\\nc"), "a\nb\nc");
  assert.equal(normalizeText("const x = '\\n';"), "const x = '\\n';");
  assert.equal(normalizeText("```js\n'a\\r\\nb\\r\\nc'\n```"), "```js\n'a\\r\\nb\\r\\nc'\n```");
});
test("default Markdown retains answer, attachment, reference and unknown blocks; optional traces omitted", () => {
  const md = exportMarkdown(normalized());
  for (const text of ["回答正文", "第一行\n第二行\n第三行", "https://example.com/test.pdf", "https://example.com/source", "future_widget", "2026-11-11 13:04:09", "glm-5.3", "moe_53"]) assert.ok(md.includes(text), text);
  assert.doesNotMatch(md, /测试思考|测试工具结果|fixture-user-id|ping_package|share_by/);
  assert.match(md, /历史消息中的角色设定/);
  const full = exportMarkdown(normalized(), { includeThinking: true, includeTools: true });
  assert.match(full, /测试思考/); assert.match(full, /测试工具结果/);
});
test("longer fences preserve nested code and tool payloads without closing early", () => {
  assert.equal(codeFence("```js\nx\n```", "json"), "````json\n```js\nx\n```\n````");
});
test("filename is Windows-safe, bounded and includes share ID", () => {
  const d = normalized(); d.conversation.title = 'a/b\\c:*?"<>|\n' + "长".repeat(100);
  const name = buildFilename(d);
  assert.doesNotMatch(name, /[<>:"/\\|?*\x00-\x1f]/); assert.match(name, /_cccccccc\.md$/); assert.ok(name.length < 95);
});
