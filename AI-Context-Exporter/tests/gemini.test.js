import test from "node:test";
import assert from "node:assert/strict";
import { parseShareUrl, buildBatchExecuteBody, fetchSharedConversation } from "../src/providers/gemini/request.js";
import { extractGeminiShare } from "../src/providers/gemini/extract.js";
import { normalizeGemini } from "../src/providers/gemini/normalize.js";
import { resolveProvider } from "../src/providers/index.js";
import { resolveSource, isSupportedOrigin } from "../src/providers/catalog.js";
import { exportMarkdown, buildFilename } from "../src/core/export.js";

const shareId = "5da4b31b33dab2c5a8f650e82d570596";
const shareUrl = `https://gemini.google.com/share/${shareId}?skid=86805c31-6326-4646-8aca-fd83d667f79e`;
const source = parseShareUrl(shareUrl);

function buildTurn({
  convId = "c_gemini001",
  turnId,
  parentTurnId = null,
  parentDraftId = null,
  userText,
  userAttachments = [[]],
  draftId,
  answerText,
  thoughts = null,
  citations = null,
  assistantAttachments = null,
  language = "zh",
  modeId = "e6fa609c3fa255c0",
  modelAttribution = null,
  modeCategory = 3,
  thinkingLevel = 4,
  timestampSec = 1797143043,
  timestampNano = 574000000,
  gemName = "日语翻译训练",
  notebookId = "notebooks/nb-001",
  extraDrafts = []
}) {
  const candidate = new Array(38).fill(null);
  candidate[0] = draftId;
  candidate[1] = answerText != null ? [answerText] : null;
  candidate[2] = citations;
  candidate[9] = language;
  candidate[12] = assistantAttachments;
  candidate[37] = thoughts;

  const response = new Array(26).fill(null);
  response[0] = [candidate, ...extraDrafts];
  response[3] = draftId;
  response[9] = answerText != null ? true : null;
  response[14] = modeId;
  response[17] = modeId;
  response[21] = modelAttribution;
  response[24] = modeCategory;
  response[25] = thinkingLevel;

  const turn = new Array(11).fill(null);
  turn[0] = [convId, turnId];
  turn[1] = parentTurnId ? [convId, parentTurnId, parentDraftId] : null;
  turn[2] = [[userText, null, null, null, userAttachments], 2, null, 1, modeId];
  turn[3] = response;
  turn[4] = [timestampSec, timestampNano];
  turn[7] = notebookId;
  turn[9] = gemName ? [gemName, ""] : null;
  return turn;
}

function sampleSharedRoot() {
  const turns = [
    buildTurn({
      turnId: "r_turn1",
      userText: "先读取 Notion 页面并出一道翻译题 @Notion MCP",
      draftId: "rc_draft1",
      answerText: null,
      gemName: null,
      timestampSec: 1797143043
    }),
    buildTurn({
      turnId: "r_turn2",
      parentTurnId: "r_turn1",
      parentDraftId: "rc_draft1",
      userText: "遥控器电池和插头用日语怎么说？",
      userAttachments: [[null, null, null, [[null, null, "notes.pdf", null, null, null, null, ["https://example.com/files/notes.pdf"], null, null, null, "application/pdf"]]]],
      draftId: "rc_draft2",
      answerText: "* **遥控器电池**：`リモコンの電池`\n* **插头**：`電源プラグ` / `コンセント`",
      thoughts: [
        null,
        [[[], "", "notion_read", "query_page", [], "Retrieved translation equivalents", "Identified remote control battery and power plug terms."]]
      ],
      citations: [[
        [0, 10, ["https://example.com/jp-dict", null, null, "Japanese Dictionary"]],
        [10, 20, ["https://example.com/jp-dict", null, null, "Duplicate Entry"]]
      ]],
      assistantAttachments: [null, ["https://lh3.googleusercontent.com/gg/sample-image"]],
      language: "ja",
      modelAttribution: "Gemini 3 Pro",
      timestampSec: 1797143506
    })
  ];

  const shared = new Array(10).fill(null);
  shared[1] = turns;
  shared[2] = [true, "day1(2026/12/13)-日语翻译训练", null, null, null, null, null, [2, "e6fa609c3fa255c0", "更深入的分析", 46], true];
  shared[3] = shareId;
  shared[4] = [1797146271, 968352000];
  return [shared, null, false];
}

function wrapBatchExecute(root, chunked = false) {
  const inner = JSON.stringify(root);
  const frame = JSON.stringify([["wrb.fr", "ujx1Bf", inner, null, null, null, "generic"]]);
  if (!chunked) return `)]}'\n\n${frame}`;
  return `)]}'\n\n${frame.length}\n${frame}\n25\n[["e",4,null,null,100]]\n`;
}

test("Gemini URL parser supports standard and /u/N/ share URLs, strips skid, and rejects invalid URLs", () => {
  assert.equal(source.provider, "gemini");
  assert.equal(source.platform, "Gemini");
  assert.equal(source.filenamePrefix, "Gemini");
  assert.equal(source.shareId, shareId);
  assert.equal(source.shareUrl, `https://gemini.google.com/share/${shareId}`);
  assert.equal(source.endpoint, "https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=ujx1Bf");
  assert.equal(resolveProvider(shareUrl)?.provider.id, "gemini");
  assert.equal(resolveSource(shareUrl)?.provider, "gemini");
  assert.equal(isSupportedOrigin("https://gemini.google.com/app"), true);

  const multiAccount = parseShareUrl(`https://gemini.google.com/u/1/share/${shareId}/?skid=abc`);
  assert.equal(multiAccount.shareId, shareId);
  assert.equal(multiAccount.shareUrl, `https://gemini.google.com/share/${shareId}`);

  for (const invalid of [
    `http://gemini.google.com/share/${shareId}`,
    `https://gemini.google.com.evil.example/share/${shareId}`,
    `https://gemini.google.com/app/${shareId}`,
    `https://gemini.google.com/share/d/${shareId}`,
    `https://gemini.google.com/share/continue/${shareId}`,
    "https://gemini.google.com/share/continue",
    "https://gemini.google.com/share/short",
    "https://gemini.google.com/share/..%2Fprivate"
  ]) {
    assert.equal(parseShareUrl(invalid), null, invalid);
  }
});

test("Gemini batchexecute extractor parses standard and chunked frames and maps gRPC errors", () => {
  const plain = extractGeminiShare(wrapBatchExecute(sampleSharedRoot(), false), source);
  assert.equal(plain.turns.length, 2);
  assert.equal(plain.extraction.rpcId, "ujx1Bf");

  const chunked = extractGeminiShare(wrapBatchExecute(sampleSharedRoot(), true), source);
  assert.equal(chunked.turns.length, 2);

  // Alternate content.single_turn layout
  const singleTurnRoot = [[[[null], [sampleSharedRoot()[0][1][1]]], null, [true, "单轮分享"], shareId, [1797146271, 0]]];
  const single = extractGeminiShare(wrapBatchExecute(singleTurnRoot), source);
  assert.equal(single.turns.length, 1);
  assert.equal(single.extraction.turnContainer, "content.single_turn");

  const errorCases = [
    [[5], /不存在|已失效|撤销/],
    [[7], /无权公开访问|Workspace/],
    [[16], /无权公开访问|登录/],
    [[8], /限流/],
    [[13], /业务错误（代码 13）/]
  ];
  for (const [code, pattern] of errorCases) {
    const raw = `)]}'\n\n${JSON.stringify([["wrb.fr", "ujx1Bf", null, null, null, code, "generic"]])}`;
    assert.throws(() => extractGeminiShare(raw, source), pattern);
  }

  const mismatchedRoot = sampleSharedRoot();
  mismatchedRoot[0][3] = "ffffffffffffffffffffffffffffffff";
  assert.throws(() => extractGeminiShare(wrapBatchExecute(mismatchedRoot), source), /分享 ID 与当前链接不一致/);
});

test("Gemini fetch uses fixed anonymous batchexecute POST endpoint and checks HTTP errors", async () => {
  await fetchSharedConversation({ ...source, endpoint: "https://evil.example/" }, async (url, options) => {
    assert.equal(url, source.endpoint);
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers["X-Same-Domain"], "1");
    assert.equal(options.body, buildBatchExecuteBody(shareId));
    return { ok: true, headers: new Headers(), text: async () => wrapBatchExecute(sampleSharedRoot()) };
  });

  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: false, status: 403 })),
    /HTTP 403/
  );
  await assert.rejects(
    fetchSharedConversation(source, async () => ({ ok: false, status: 429 })),
    /HTTP 429/
  );
  await assert.rejects(fetchSharedConversation({ ...source, shareId: "tampered" }), /无效/);
});

test("Gemini normalization preserves turns, omitted MCP warning, thinking/tools toggles, attachments, citations and filename", () => {
  const extracted = extractGeminiShare(wrapBatchExecute(sampleSharedRoot()), source);
  const doc = normalizeGemini(extracted, source, "2026-12-13T08:00:00.000Z");

  assert.equal(doc.conversation.title, "day1(2026/12/13)-日语翻译训练");
  assert.equal(doc.conversation.turnCount, 2);
  assert.equal(doc.conversation.messageCount, 4);
  assert.equal(doc.conversation.agent.name, "日语翻译训练");
  assert.deepEqual(doc.conversation.conversationIds, ["c_gemini001"]);
  assert.deepEqual(doc.conversation.selectedModels, ["更深入的分析"]);
  assert.deepEqual(doc.conversation.reportedModelNames, ["Gemini 3 Pro"]);
  assert.deepEqual(doc.conversation.internalModels, ["e6fa609c3fa255c0"]);
  assert.equal(doc.conversation.sharedAt, "2026-12-13T07:17:51.968Z");
  assert.equal(doc.messages[1].status, "omitted_in_share");
  assert.ok(doc.warnings.some(w => /共 1 轮助手回复正文在 Gemini 公开分享快照中为空/.test(w)));

  const md = exportMarkdown(doc);
  assert.ok(md.includes("先读取 Notion 页面并出一道翻译题 @Notion MCP"));
  assert.ok(md.includes("リモコンの電池"));
  assert.ok(md.includes("https://example.com/files/notes.pdf"));
  assert.ok(md.includes("https://lh3.googleusercontent.com/gg/sample-image"));
  assert.ok(md.includes("https://example.com/jp-dict"));
  assert.equal((md.match(/https:\/\/example\.com\/jp-dict/g) || []).length, 2); // 1 link list + 1 json item, deduplicated
  assert.doesNotMatch(md, /Retrieved translation equivalents|notion_read/);

  const full = exportMarkdown(doc, { includeThinking: true, includeTools: true });
  assert.match(full, /Retrieved translation equivalents/);
  assert.match(full, /Identified remote control battery/);
  assert.match(full, /notion_read/);

  const filename = buildFilename(doc);
  assert.match(filename, /^Gemini_day1\(2026_12_13\)-日语翻译训练_2d570596\.md$/);
});

test("Gemini normalization reorders out-of-order parent chains, falls back title, and rejects cycles", () => {
  const t1 = buildTurn({ turnId: "r_1", userText: "第一轮提问用于验证标题自动截断超过二十个字符的情况", draftId: "rc_1", answerText: "第一轮回答" });
  const t2 = buildTurn({ turnId: "r_2", parentTurnId: "r_1", parentDraftId: "rc_1", userText: "第二轮提问", draftId: "rc_2", answerText: "第二轮回答" });
  const shared = new Array(10).fill(null);
  shared[1] = [t2, t1];
  shared[2] = [false, "   "];
  shared[3] = shareId;

  const doc = normalizeGemini({ shared, turns: shared[1] }, source, "2026-12-13T08:00:00.000Z");
  assert.deepEqual(doc.messages.map(m => m.messageId), ["r_1:user", "rc_1", "r_2:user", "rc_2"]);
  assert.equal(doc.conversation.title, "第一轮提问用于验证标题自动截断超过二十个");
  assert.equal(doc.conversation.titleSource, "generated");

  const c1 = buildTurn({ turnId: "r_a", parentTurnId: "r_b", userText: "a", draftId: "rc_a", answerText: "a" });
  const c2 = buildTurn({ turnId: "r_b", parentTurnId: "r_a", userText: "b", draftId: "rc_b", answerText: "b" });
  assert.throws(() => normalizeGemini({ shared, turns: [c1, c2] }, source), /循环/);
});
