function list(value) { return Array.isArray(value) ? value : value == null ? [] : [value]; }
function string(value) { return typeof value === "string" ? value : null; }
function unique(values) { return [...new Set(values.filter(Boolean))]; }

export function normalizeText(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? "";
  // Observed in AgentMore: some entire user prompts contain literal backslash-r/n.
  // Do not decode generic backslash-n, code escapes, JSON or mixed actual newlines.
  return (!text.includes("\n") && (text.match(/\\r\\n/g) || []).length >= 2 ? text.replace(/\\r\\n/g, "\n") : text).replace(/\r\n/g, "\n");
}

export function contentBlock(item) {
  if (typeof item === "string") return { kind: "text", text: normalizeText(item) };
  if (!item || typeof item !== "object") return { kind: "unknown", value: item };
  switch (item.type) {
    case "text": return { kind: "text", text: normalizeText(item.text ?? item.content ?? ""), data: item };
    case "think": case "reasoning": return { kind: "thinking", text: normalizeText(item.think ?? item.text ?? item.content ?? ""), data: item };
    case "tool_calls": case "tool_call": return { kind: "tool_call", calls: item.tool_calls ?? item, data: item };
    case "tool_result": return { kind: "tool_result", text: normalizeText(item.content ?? item.text ?? ""), data: item };
    case "image": case "image_url": case "file": case "attachment": case "video": case "audio":
      return { kind: "attachment", mediaType: item.type, data: item };
    case "search_result": case "search_results": case "citation": case "citations": case "reference": case "references":
      return { kind: "reference", data: item };
    default: return { kind: "unknown", data: item };
  }
}

export function normalizeAgentMore(payload, source, exportedAt = new Date().toISOString()) {
  if (payload?.status !== 0 || !Array.isArray(payload.result?.messages)) throw new Error("无法识别 AgentMore 分享数据。");
  const result = payload.result;
  const records = result.messages;
  if (!records.length) throw new Error("此分享没有可导出的消息。");
  const messages = [], warnings = [];
  let unknownCount = 0;
  const internalModels = [], selectedModels = [], dates = [], updatedDates = [];
  records.forEach((record, index) => {
    if (!record || typeof record !== "object" || (!record.input && !record.output)) throw new Error(`第 ${index + 1} 条记录结构异常，已停止导出。`);
    const inputMeta = record.input?.meta_data ?? {};
    const outputMeta = record.output?.meta_data ?? {};
    const selectedModel = string(inputMeta.selected_model) ?? string(inputMeta.output_models?.agent) ?? string(outputMeta.selected_model);
    selectedModels.push(selectedModel);
    if (string(record.create_time)) dates.push(record.create_time);
    if (string(record.update_time)) updatedDates.push(record.update_time);
    const shared = {
      turn: index + 1, recordId: record.id ?? null, messageId: record.message_id ?? null,
      conversationId: record.conversation_id ?? null, createdAt: record.create_time ?? null,
      updatedAt: record.update_time ?? null, selectedModel,
      reasoningEffort: inputMeta.reasoning_effort ?? null, agent: record.agent_info ?? result.agent_info ?? null
    };
    if (record.input) {
      messages.push({ ...shared, role: record.input.role ?? "user", blocks: list(record.input.content).map(contentBlock), metadata: inputMeta });
    }
    if (record.output) {
      const blocks = [];
      // Preserve exact response order; don't sort timestamps, deduplicate similar text,
      // or merge alternatives. Empty ping/workspace envelopes aren't language models.
      const parts = Array.isArray(record.output.parts) ? record.output.parts : [record.output];
      for (const part of parts) {
        const partBlocks = list(part.content).map(contentBlock);
        if (partBlocks.length && string(part.model)) internalModels.push(part.model);
        blocks.push(...partBlocks.map(block => ({
          ...block, sourceRole: part.role ?? record.output.role ?? "assistant", model: part.model ?? null,
          partId: part.logic_id ?? part.id ?? null, status: part.status ?? null,
          timing: part.state ?? null, metadata: part.meta_data ?? null
        })));
      }
      messages.push({ ...shared, role: record.output.role ?? "assistant", status: record.output.status ?? null,
        lastError: record.output.last_error ?? null, blocks, metadata: outputMeta });
    }
  });
  for (const message of messages) unknownCount += message.blocks.filter(b => b.kind === "unknown").length;
  if (unknownCount) warnings.push(`${unknownCount} 个尚未识别的内容块已按原始结构保留，未丢弃。`);
  if (messages.some(m => m.status && m.status !== "finish")) warnings.push("部分回复未标记完成，记录可能包含中断或生成中的内容。");
  warnings.push("这是用户选择分享的会话快照；不包含未分享的消息、隐藏系统提示词或模型内部上下文。附件只保留接口提供的信息和链接，不下载文件。");
  const firstText = messages.find(m => m.role === "user")?.blocks.find(b => b.kind === "text")?.text;
  const title = string(result.title) ?? string(result.conversation_title) ?? `${result.agent_info?.name || "AgentMore"} · ${dates[0]?.slice(0, 10) || "分享对话"}`;
  const totals = {};
  for (const message of messages) for (const block of message.blocks) totals[block.kind] = (totals[block.kind] || 0) + 1;
  return {
    schemaVersion: "1.0.0", exporter: { name: "AI Context Exporter", version: "0.3.0" },
    exportedAt, source: { provider: "agentmore", platform: "智谱 AgentMore", ...source },
    conversation: {
      title, titleSource: result.title || result.conversation_title ? "api" : "generated", firstPromptPreview: firstText?.slice(0, 160) ?? null,
      conversationIds: unique(records.map(r => r.conversation_id)),
      firstSharedMessageAt: [...dates].sort()[0] ?? null, lastSharedMessageAt: [...dates].sort().at(-1) ?? null,
      lastUpdatedAt: [...updatedDates].sort().at(-1) ?? null,
      sourceTimeZone: null, timeNote: "接口 create_time / update_time 未注明时区，按原值保留；首条已分享消息时间不等于完整会话的创建时间。",
      selectedModels: unique(selectedModels), internalModels: unique(internalModels),
      agent: result.agent_info ?? null, sharedBy: result.user_info?.nickname ?? null,
      chatType: result.chat_type ?? null, extra: result.extra ?? null,
      turnCount: records.length, messageCount: messages.length, blockCounts: totals,
      scope: "shared_snapshot", order: "api_order"
    },
    warnings, messages
  };
}
