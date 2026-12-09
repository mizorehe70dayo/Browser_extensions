const unique = values => [...new Set(values.filter(v => typeof v === "string" && v))];
const cleanText = value => typeof value === "string" ? value.replace(/\r\n/g, "\n") : "";

function id(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error("Grok 消息 ID 超出安全整数范围，无法可靠还原对话链。");
  }
  return (typeof value === "string" && value.length > 0) || typeof value === "number" ? String(value) : null;
}

function normalizeTime(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : Math.round(value * 1000);
    const date = new Date(ms);
    return Number.isNaN(date.valueOf()) ? null : date.toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const date = new Date(trimmed);
    return Number.isNaN(date.valueOf()) ? trimmed : date.toISOString();
  }
  return null;
}

function mapRole(sender) {
  if (typeof sender !== "string") return "unknown";
  const normalized = sender.trim().toLowerCase();
  if (normalized === "human" || normalized === "user") return "user";
  if (normalized === "assistant" || normalized === "grok" || normalized === "model") return "assistant";
  if (normalized === "system") return "system";
  if (normalized === "tool") return "tool";
  return "unknown";
}

function resolveActiveThread(records, warnings) {
  const nodeMap = new Map();
  const entries = records.map((record, position) => {
    if (!record || typeof record !== "object") throw new Error(`Grok 第 ${position + 1} 条消息结构异常，已停止导出。`);
    const responseId = id(record.responseId);
    if (!responseId) throw new Error(`Grok 第 ${position + 1} 条消息缺少有效 responseId，已停止导出。`);
    if (nodeMap.has(responseId)) throw new Error(`Grok 分享出现重复消息 ID（${responseId}），无法确定对话结构。`);
    const entry = { record, position, responseId, parentId: id(record.parentResponseId) };
    nodeMap.set(responseId, entry);
    return entry;
  });

  const hasParentLinks = entries.some(entry => entry.parentId && nodeMap.has(entry.parentId));
  if (!hasParentLinks) {
    if (entries.length > 1 && entries.some(entry => entry.parentId)) {
      warnings.add("部分消息的父节点不在此分享快照中，按接口返回顺序保留全部消息。");
    }
    return { thread: entries, hasBranches: false, order: "api_order" };
  }

  const thread = [];
  const visited = new Set();
  let current = entries.at(-1);
  while (current) {
    if (visited.has(current.responseId)) {
      throw new Error("Grok 分享消息的父子关系存在循环，已停止导出。");
    }
    visited.add(current.responseId);
    thread.unshift(current);
    if (!current.parentId) break;
    const parent = nodeMap.get(current.parentId);
    if (!parent) {
      warnings.add("主分支起始节点的父消息不在此分享快照中，保留父消息 ID，不补造未分享内容。");
      break;
    }
    current = parent;
  }

  const hasBranches = thread.length < entries.length;
  if (hasBranches) {
    warnings.add(`检测到重新生成或编辑产生的历史分支（共返回 ${entries.length} 个节点），已按最新叶子节点回溯主分支并导出 ${thread.length} 条消息。`);
  }
  return { thread, hasBranches, order: "parent_id" };
}

function formatStepText(steps) {
  const parts = [];
  for (const step of steps) {
    if (typeof step === "string" && step.trim()) {
      parts.push(cleanText(step).trim());
      continue;
    }
    if (!step || typeof step !== "object") continue;
    const text = [step.text, step.message, step.thought, step.summary].find(v => typeof v === "string" && v.trim());
    const heading = typeof step.tag === "string" && step.tag.trim() ? `[${step.tag.trim()}] ` : "";
    if (text) parts.push(`${heading}${cleanText(text).trim()}`);
    else parts.push(JSON.stringify(step, null, 2));
  }
  return parts.join("\n\n");
}

function buildReferenceBlocks(record) {
  const blocks = [];
  const seenUrls = new Set();
  const addItems = (items, sourceField) => {
    if (!Array.isArray(items) || !items.length) return;
    const normalized = [];
    for (const item of items) {
      if (item && typeof item === "object" && typeof item.url === "string" && item.url) {
        if (seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
      }
      normalized.push(item);
    }
    if (normalized.length) blocks.push({ kind: "reference", sourceField, data: { sourceField, items: normalized } });
  };
  addItems(record.citedWebSearchResults, "citedWebSearchResults");
  addItems(record.webSearchResults, "webSearchResults");
  addItems(record.citedXposts, "citedXposts");
  addItems(record.xposts, "xposts");
  addItems(record.xpostIds, "xpostIds");
  addItems(record.citations, "citations");
  return blocks;
}

function buildToolBlocks(record) {
  const blocks = [];
  if (Array.isArray(record.toolCalls) && record.toolCalls.length) {
    blocks.push({ kind: "tool_call", calls: record.toolCalls, data: record.toolCalls });
  }
  for (const field of ["toolUsageCard", "toolResults", "codeExecutionResults"]) {
    const value = record[field];
    if (value != null && (!Array.isArray(value) || value.length > 0)) {
      blocks.push({ kind: "tool_result", sourceField: field, text: JSON.stringify(value, null, 2), data: value });
    }
  }
  return blocks;
}

function buildAttachmentBlocks(record) {
  const blocks = [];
  for (const field of ["fileAttachments", "fileAttachmentsMetadata", "attachments", "generatedImageUrls", "cardAttachmentsJson"]) {
    const value = record[field];
    if (Array.isArray(value) && value.length) {
      blocks.push({ kind: "attachment", sourceField: field, data: { sourceField: field, items: value } });
    }
  }
  return blocks;
}

function normalizeRecordBlocks(record, warnings) {
  const blocks = [];
  const trace = typeof record.thinkingTrace === "string" ? cleanText(record.thinkingTrace).trim() : "";
  if (trace) blocks.push({ kind: "thinking", sourceField: "thinkingTrace", text: trace });
  if (Array.isArray(record.steps) && record.steps.length) {
    const stepText = formatStepText(record.steps);
    if (stepText && stepText !== trace) {
      blocks.push({ kind: "thinking", sourceField: "steps", text: stepText, data: record.steps });
    }
  }
  blocks.push(...buildToolBlocks(record));
  if (typeof record.message === "string" && record.message.length > 0) {
    blocks.push({ kind: "text", text: cleanText(record.message) });
  } else if (record.message != null && typeof record.message !== "string") {
    blocks.push({ kind: "unknown", sourceField: "message", data: record.message });
  }
  blocks.push(...buildAttachmentBlocks(record));
  blocks.push(...buildReferenceBlocks(record));
  if (!blocks.length) {
    warnings.add("部分消息正文为空且无附加结构块，已原样保留空内容。");
  }
  return blocks;
}

function fallbackTitle(messages) {
  const firstUserText = messages.find(m => m.role === "user")?.blocks.find(b => b.kind === "text")?.text;
  const snippet = firstUserText?.replace(/\s+/g, " ").trim().slice(0, 20);
  return snippet || "Grok 分享对话";
}

export function normalizeGrok(payload, source, exportedAt = new Date().toISOString()) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.responses) || !payload.responses.length) {
    throw new Error("无法识别 Grok 分享数据或分享内容为空。");
  }
  const warnings = new Set();
  const { thread, hasBranches, order } = resolveActiveThread(payload.responses, warnings);
  let turn = 0;
  const messages = thread.map(({ record, position, responseId, parentId }) => {
    const role = mapRole(record.sender);
    if (role === "user" || turn === 0) turn++;
    if (role === "unknown") warnings.add("部分消息的 sender 角色未识别，保留原值且不推断发送方。");
    const blocks = normalizeRecordBlocks(record, warnings);
    const unfinished = record.partial === true || (typeof record.status === "string" && !["finished", "finish", "completed", "complete"].includes(record.status.toLowerCase()));
    if (unfinished) warnings.add("部分消息未标记完成，导出仅包含接口已返回的内容。");
    const model = typeof record.model === "string" && record.model.trim() ? record.model.trim() : null;
    return {
      turn, messageId: responseId, parentMessageId: parentId,
      role, sourceRole: record.sender ?? null, sourcePosition: position,
      createdAt: normalizeTime(record.createTime), updatedAt: normalizeTime(record.updateTime),
      selectedModel: model, status: unfinished ? String(record.status ?? "partial") : "finish",
      blocks,
      details: [
        { label: "消息 ID", value: responseId },
        { label: "父消息 ID", value: parentId ?? "无（分享根消息）" }
      ],
      metadata: {
        createTime: record.createTime ?? null,
        partial: record.partial ?? null
      }
    };
  });

  const counts = {};
  for (const message of messages) {
    for (const block of message.blocks) counts[block.kind] = (counts[block.kind] ?? 0) + 1;
  }
  if (counts.unknown) warnings.add(`${counts.unknown} 个未识别内容块已按原始结构保留。`);
  warnings.add("这是 Grok 分享接口返回的公开快照；不包含未分享内容。附件与引用仅保留链接和元数据，不下载二进制文件。");

  const conv = payload.conversation && typeof payload.conversation === "object" ? payload.conversation : {};
  const apiTitle = typeof conv.title === "string" && conv.title.trim() ? conv.title.trim() : null;
  const title = apiTitle ?? fallbackTitle(messages);
  const dates = messages.map(m => m.createdAt).filter(Boolean).sort();
  const convCreatedAt = normalizeTime(conv.createTime);
  const conversationIds = unique([conv.conversationId, ...thread.map(e => e.record.conversationId)]);
  const selectedModels = unique([conv.model, ...messages.map(m => m.selectedModel)]);
  const details = [
    ...(convCreatedAt ? [{ label: "会话创建时间", value: convCreatedAt }] : []),
    { label: "消息关系", value: hasBranches ? `按最新叶子节点回溯主分支（原快照共 ${payload.responses.length} 个节点）` : order === "parent_id" ? "按父消息关系排列" : "保持接口返回顺序" }
  ];

  return {
    schemaVersion: "1.0.0", exporter: { name: "AI Context Exporter", version: "0.4.0" }, exportedAt, source,
    conversation: {
      title, titleSource: apiTitle ? "share_api" : "generated",
      conversationIds,
      firstSharedMessageAt: dates[0] ?? null, lastSharedMessageAt: dates.at(-1) ?? null,
      lastUpdatedAt: normalizeTime(conv.modifyTime ?? conv.updateTime),
      sourceTimeZone: "UTC",
      timeNote: "ISO 8601 时间规范化为带 Z 的 UTC 时间；会话创建时间与首条已分享消息时间分别记录。",
      selectedModels, selectedModelLabel: "消息模型标识", internalModels: [],
      modelNote: "仅记录接口明确提供的 model 字段，不猜测未标注的模型版本。",
      details,
      agent: { name: "Grok" },
      turnCount: Math.max(turn, 1), messageCount: messages.length, blockCounts: counts,
      scope: "shared_snapshot", order, hasBranches
    },
    warnings: [...warnings], messages
  };
}
