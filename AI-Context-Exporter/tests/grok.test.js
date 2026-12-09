import test from "node:test";
import assert from "node:assert/strict";
import { parseShareUrl, fetchSharedConversation } from "../src/providers/grok/request.js";
import { normalizeGrok } from "../src/providers/grok/normalize.js";
import { resolveProvider } from "../src/providers/index.js";
import { resolveSource, isSupportedOrigin } from "../src/providers/catalog.js";
import { exportMarkdown, buildFilename } from "../src/core/export.js";

const shareUrl = "https://grok.com/share/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34?utm_source=copy";
const source = parseShareUrl(shareUrl);

function samplePayload() {
  return {
    conversation: {
      conversationId: "conv-grok-001",
      title: "Grok 分支与检索测试",
      createTime: "2026-12-09T10:00:00.000Z"
    },
    responses: [
      {
        responseId: "resp-1",
        parentResponseId: null,
        sender: "human",
        message: "请总结最新浏览器扩展架构要点。",
        createTime: "2026-12-09T10:00:01.000Z"
      },
      {
        responseId: "resp-2-old",
        parentResponseId: "resp-1",
        sender: "ASSISTANT",
        message: "这是被重新生成覆盖的旧分支回答。",
        createTime: "2026-12-09T10:00:05.000Z",
        model: "grok-3"
      },
      {
        responseId: "resp-2-new",
        parentResponseId: "resp-1",
        sender: "ASSISTANT",
        message: "核心要点包括 Manifest V3 与 Service Worker。",
        thinkingTrace: "先确认 MV3 核心变更，再整理回答。",
        createTime: "2026-12-09T10:00:12.000Z",
        model: "grok-3",
        webSearchResults: [
          { title: "Chrome Extensions MV3", url: "https://developer.chrome.com/docs/extensions/develop/migrate" }
        ],
        citedWebSearchResults: [
          { title: "Chrome Extensions MV3", url: "https://developer.chrome.com/docs/extensions/develop/migrate" }
        ],
        toolCalls: [{ name: "web_search", query: "Chrome MV3" }],
        generatedImageUrls: ["https://assets.grok.com/example.png"]
      },
      {
        responseId: "resp-3",
        parentResponseId: "resp-2-new",
        sender: "human",
        message: "请继续说明权限隔离。",
        createTime: "2026-12-09T10:01:00.000Z"
      },
      {
        responseId: "resp-4",
        parentResponseId: "resp-3",
        sender: "ASSISTANT",
        message: "通过 host_permissions 最小化授权范围。",
        steps: [{ tag: "plan", text: "补充最小权限原则说明" }],
        createTime: "2026-12-09T10:01:08.000Z",
        model: "grok-3"
      }
    ]
  };
}

test("Grok URL parser preserves full shareId prefix, strips query, and rejects invalid URLs", () => {
  assert.equal(source.provider, "grok");
  assert.equal(source.platform, "Grok");
  assert.equal(source.filenamePrefix, "grok");
  assert.equal(source.shareId, "bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34");
  assert.equal(source.shareUrl, "https://grok.com/share/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34");
  assert.equal(source.endpoint, "https://grok.com/rest/app-chat/share_links/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34");
  assert.equal(resolveProvider(shareUrl)?.provider.id, "grok");
  assert.equal(resolveSource(shareUrl)?.provider, "grok");
  assert.equal(isSupportedOrigin("https://grok.com/c/123"), true);

  const padded = parseShareUrl("https://grok.com/share/bGVnYWN5LTI%3D_a4d15195-4b98-4802-8ec6-cc46411e0d34");
  assert.equal(padded.shareId, "bGVnYWN5LTI=_a4d15195-4b98-4802-8ec6-cc46411e0d34");
  assert.equal(padded.endpoint, "https://grok.com/rest/app-chat/share_links/bGVnYWN5LTI%3D_a4d15195-4b98-4802-8ec6-cc46411e0d34");

  for (const invalid of [
    "http://grok.com/share/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34",
    "https://grok.com.evil.example/share/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34",
    "https://grok.com/chat/bGVnYWN5_a4d15195-4b98-4802-8ec6-cc46411e0d34",
    "https://grok.com/share/..%2Fprivate",
    "https://grok.com/share/short"
  ]) {
    assert.equal(parseShareUrl(invalid), null, invalid);
  }
});

test("Grok fetch enforces anonymous request, checks HTTP errors and rejects empty responses", async () => {
  await fetchSharedConversation({ ...source, endpoint: "https://evil.example/" }, async (url, options) => {
    assert.equal(url, source.endpoint);
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Accept, "application/json");
    return { ok: true, json: async () => samplePayload() };
  });

  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: true, json: async () => ({ conversation: { title: "Revoked" }, responses: [] }) })),
    /已失效|已撤销/
  );
  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: true, json: async () => ({ conversation: {} }) })),
    /缺少 responses/
  );
  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: false, status: 403 })),
    /403.*Business/
  );
  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: false, status: 404 })),
    /404/
  );
  await assert.rejects(fetchSharedConversation({ ...source, shareId: "tampered" }), /无效/);
});

test("Grok normalization resolves active branch, deduplicates citations, respects thinking/tool toggles and builds filename", () => {
  const doc = normalizeGrok(samplePayload(), source, "2026-12-09T12:00:00.000Z");
  assert.equal(doc.conversation.turnCount, 2);
  assert.equal(doc.conversation.messageCount, 4);
  assert.equal(doc.conversation.hasBranches, true);
  assert.deepEqual(doc.messages.map(m => m.messageId), ["resp-1", "resp-2-new", "resp-3", "resp-4"]);
  assert.deepEqual(doc.messages.map(m => m.role), ["user", "assistant", "user", "assistant"]);
  assert.deepEqual(doc.conversation.conversationIds, ["conv-grok-001"]);
  assert.deepEqual(doc.conversation.selectedModels, ["grok-3"]);
  assert.ok(doc.warnings.some(w => /历史分支/.test(w)));

  const md = exportMarkdown(doc);
  assert.ok(md.includes("核心要点包括 Manifest V3 与 Service Worker。"));
  assert.ok(md.includes("https://developer.chrome.com/docs/extensions/develop/migrate"));
  assert.ok(md.includes("https://assets.grok.com/example.png"));
  assert.doesNotMatch(md, /旧分支回答|先确认 MV3 核心变更|补充最小权限原则说明|web_search/);

  const full = exportMarkdown(doc, { includeThinking: true, includeTools: true });
  assert.match(full, /先确认 MV3 核心变更/);
  assert.match(full, /补充最小权限原则说明/);
  assert.match(full, /web_search/);

  const filename = buildFilename(doc);
  assert.match(filename, /^grok_Grok 分支与检索测试_411e0d34\.md$/);
});

test("Grok normalization falls back title to first 20 chars of first user message and detects cycles", () => {
  const payload = {
    conversation: { conversationId: "conv-2", title: "   " },
    responses: [
      { responseId: "u1", parentResponseId: null, sender: "human", message: "这是一段超过二十个字符的首条用户提问内容用来测试标题回退" },
      { responseId: "a1", parentResponseId: "u1", sender: "ASSISTANT", message: "好的。" }
    ]
  };
  const doc = normalizeGrok(payload, source, "2026-12-09T12:00:00.000Z");
  assert.equal(doc.conversation.title, "这是一段超过二十个字符的首条用户提问内容");
  assert.equal(doc.conversation.titleSource, "generated");

  const cyclic = {
    responses: [
      { responseId: "r1", parentResponseId: "r2", sender: "human", message: "a" },
      { responseId: "r2", parentResponseId: "r1", sender: "ASSISTANT", message: "b" }
    ]
  };
  assert.throws(() => normalizeGrok(cyclic, source), /循环/);
});
