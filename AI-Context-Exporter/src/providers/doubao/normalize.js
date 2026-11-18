const unique = values => [...new Set(values.filter(v => typeof v === "string" && v.length))];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
function parseObject(value) {
  try { return object(typeof value === "string" ? JSON.parse(value) : value); } catch { return {}; }
}
function timestamp(value) {
  if (value == null || value === "") return null;
  const raw = String(value);
  if (/^\d{10}(?:\.\d+)?$/.test(raw) || /^\d{13}$/.test(raw)) {
    const date = new Date(Number(raw) * (raw.split(".")[0].length === 10 ? 1000 : 1));
    if (!Number.isNaN(date.valueOf())) return date.toISOString();
  }
  return raw; // Don't assume a time zone or convert arbitrary IDs to dates.
}
const text = value => typeof value === "string" ? value.replace(/\r\n/g, "\n") : "";

function readBlocks(message, warnings) {
  let blocks;
  if (Array.isArray(message.content)) blocks = message.content;
  else if (typeof message.content === "string" && message.content.trim()) {
    try { blocks = JSON.parse(message.content); }
    catch {
      if (!Array.isArray(message.content_block) || !message.content_block.length) throw new Error(`豆包消息 ${message.message_id || ""} 的正文 JSON 无法解析，已停止导出。`);
      warnings.add("部分消息 content 无法解析，已改用同一消息的 content_block 备用正文结构。");
    }
  }
  if (blocks === undefined) blocks = message.content_block;
  if (!Array.isArray(blocks)) throw new Error(`豆包消息 ${message.message_id || ""} 缺少可识别的正文块，可能涉及懒加载或结构变化。`);
  return blocks;
}

function normalizeBlocks(rawBlocks) {
  const nodes = new Map(rawBlocks.filter(b => b?.block_id).map(b => [b.block_id, b]));
  function inThinkingTree(block) {
    let parent = block?.parent_id;
    const visited = new Set();
    while (parent && !visited.has(parent)) {
      visited.add(parent);
      const node = nodes.get(parent);
      if (node?.content?.thinking_block) return true;
      parent = node?.parent_id;
    }
    return false;
  }
  return rawBlocks.flatMap(block => {
    if (!block || typeof block !== "object") return [{ kind: "unknown", value: block }];
    const content = object(block.content);
    const common = { blockId: block.block_id ?? null, parentId: block.parent_id ?? null, blockType: block.block_type ?? null,
      status: block.is_finish === true ? "finish" : block.is_finish === false ? "unfinished" : null, data: block };
    if (content.file_operation_block || content.tool_result_block) {
      return [{ ...common, kind: "tool_result", text: JSON.stringify(content.file_operation_block ?? content.tool_result_block, null, 2) }];
    }
    if (content.tool_call_block) return [{ ...common, kind: "tool_call", calls: content.tool_call_block }];
    if (content.elapsed_block) {
      const elapsed = content.elapsed_block;
      const start = Number(elapsed.start_time_s), end = Number(elapsed.end_time_s);
      const duration = Number.isFinite(start) && Number.isFinite(end) && end >= start ? `：${end - start} 秒` : "";
      return [{ ...common, kind: "thinking", text: `思考 / 执行耗时${duration}`, timing: elapsed }];
    }
    if (content.thinking_block) {
      const thinking = content.thinking_block;
      return [{ ...common, kind: "thinking", text: text(thinking.finish_title || thinking.streaming_title || thinking.unfold_streaming_title) || "思考步骤" }];
    }
    if (content.text_block && (Number(block.block_type) === 10000 || typeof content.text_block.text === "string")) {
      const thinking = inThinkingTree(block);
      const body = text(content.text_block.text) || (thinking ? text(content.text_block.summary) : "");
      return body ? [{ ...common, kind: thinking ? "thinking" : "text", text: body }] : [];
    }
    const keys = Object.keys(content);
    if (keys.some(key => /^(?:image|file|audio|video|attachment)_block$/.test(key))) return [{ ...common, kind: "attachment", mediaType: keys.find(key => /^(?:image|file|audio|video|attachment)_block$/.test(key)) }];
    if (keys.some(key => /^(?:reference|citation|search_result|search_results)_block$/.test(key))) return [{ ...common, kind: "reference" }];
    // Numeric type alone is insufficient evidence for rich-block semantics.
    return [{ ...common, kind: "unknown" }];
  });
}

function thinkingField(value) {
  if (value == null || value === "") return [];
  let parsed = value;
  if (typeof value === "string") { try { parsed = JSON.parse(value); } catch { /* plain thinking text */ } }
  if (Array.isArray(parsed) && parsed.every(b => b && typeof b === "object" && "block_type" in b)) {
    return normalizeBlocks(parsed).map(b => {
      if (b.kind === "text") return { ...b, kind: "thinking" };
      if (b.kind === "unknown") return { ...b, kind: "thinking", text: JSON.stringify(b.data ?? b.value, null, 2), sourceField: "thinking_content" };
      return b;
    });
  }
  return [{ kind: "thinking", text: typeof parsed === "string" ? text(parsed) : JSON.stringify(parsed, null, 2), sourceField: "thinking_content" }];
}

export function normalizeDoubao(payload, source, exportedAt = new Date().toISOString()) {
  const info = payload?.data?.share_info, records = payload?.data?.message_snapshot?.message_list;
  if (!info || !Array.isArray(records) || !records.length || info.share_id !== source.shareId) throw new Error("无法识别豆包分享数据或分享 ID 不匹配。");
  if (payload.threadSnapshots?.length) throw new Error("此豆包分享还包含额外的线程消息，当前适配无法确认其层级与完整性，已停止导出以避免漏掉上下文。请反馈此分享样例以补充适配。");
  const warnings = new Set(), selectedModels = [], internalModels = [], modelNames = [];
  const indexed = records.map((record, position) => ({ record, position }));
  const indexAvailable = indexed.every(({ record }) => /^\d+$/.test(String(record?.index_in_conv ?? "")));
  if (indexAvailable) indexed.sort((a, b) => {
    const ai = BigInt(a.record.index_in_conv), bi = BigInt(b.record.index_in_conv);
    return ai < bi ? -1 : ai > bi ? 1 : a.position - b.position;
  });
  else warnings.add("部分消息缺少有效的 index_in_conv，按分享文档提供的消息顺序保留。");
  let turn = 0;
  const messages = indexed.map(({ record, position }) => {
    if (!record || typeof record !== "object") throw new Error("豆包分享包含异常消息，已停止导出。");
    const role = Number(record.user_type) === 1 ? "user" : Number(record.user_type) === 2 ? "assistant" : "unknown";
    if (role === "user" || turn === 0) turn++;
    if (role === "unknown") warnings.add("部分消息的 user_type 尚未识别，保留原值且不推断其角色。");
    const ext = object(record.ext), modelConfig = parseObject(ext.model_config), commerce = parseObject(ext.commerce_model_data_v1);
    const selectedModel = typeof modelConfig.model_item_key === "string" ? modelConfig.model_item_key : null;
    selectedModels.push(selectedModel);
    const modelIds = [ext.model_id, ext.llm_model_type, ext.model_type].filter(v => v != null && v !== "").map(String);
    internalModels.push(...modelIds, ...(Array.isArray(commerce.tracking_params?.model_keys) ? commerce.tracking_params.model_keys : []));
    const reportedNames = Array.isArray(commerce.model_names) ? commerce.model_names.filter(v => typeof v === "string") : [];
    modelNames.push(...reportedNames);
    const mainBlocks = normalizeBlocks(readBlocks(record, warnings));
    const extraThinking = thinkingField(record.thinking_content).filter(b => !mainBlocks.some(existing => existing.kind === "thinking" && existing.text && existing.text === b.text));
    const blocks = [...extraThinking, ...mainBlocks];
    if (!blocks.length) throw new Error(`豆包消息 ${record.message_id || ""} 没有下发可导出的正文，可能需要额外加载，已停止导出。`);
    const finished = ext.is_finish === "1" || ext.is_finish === 1 || ext.is_finish === true;
    const unfinished = ext.is_finish === "0" || ext.is_finish === 0 || ext.is_finish === false || mainBlocks.some(b => b.status === "unfinished");
    return {
      turn, recordId: record.message_id ?? null, messageId: record.message_id ?? null,
      conversationId: record.conversation_id || null, role, sourceRole: record.user_type,
      sourceIndex: record.index_in_conv ?? null, sourcePosition: position,
      createdAt: timestamp(record.create_time), updatedAt: timestamp(record.update_time),
      selectedModel, reportedModelNames: reportedNames, internalModelIds: unique(modelIds),
      reasoningEffort: modelConfig.reasoning_effort ?? null,
      agent: info.bot ?? null, status: unfinished ? "unfinished" : finished ? "finish" : null,
      blocks,
      metadata: {
        sourceStatus: record.status ?? null, contentStatus: record.content_status ?? null, contentType: record.content_type ?? null,
        modelConfig, reportedModelData: commerce, finishReason: ext.finish_reason_chat ?? null,
        sourceTimestamps: { create_time: record.create_time ?? null, update_time: record.update_time ?? null, finish_time_ms: ext.finish_time_ms ?? null, msg_update_time_ms: ext.msg_update_time_ms ?? null },
        timing: parseObject(ext.tea_tags_time_cost), useDeepThink: ext.use_deep_think ?? ext.is_deep_thinking ?? null,
        botId: ext.bot_id ?? info.bot?.bot_id ?? null, sectionId: record.section_id ?? null,
        replyMessageId: record.bot_reply_message_id ?? null,
        regenerationCount: Array.isArray(record.regen_msg_list) ? record.regen_msg_list.length : 0
      }
    };
  });
  const counts = {};
  for (const message of messages) for (const block of message.blocks) counts[block.kind] = (counts[block.kind] || 0) + 1;
  if (counts.unknown) warnings.add(`${counts.unknown} 个富结构块尚未识别，已原样保留，不按数字类型猜测其语义。`);
  if (messages.some(m => m.status === "unfinished")) warnings.add("部分消息或正文块未标记完成，内容可能中断。");
  if (messages.some(m => m.metadata.regenerationCount)) warnings.add("分享数据中有重新生成的备选回复，当前正文按 message_list 的选中版本导出，未合并备选回复。");
  const lazyEnabled = (payload.loaderPayloads ?? []).some(loader => loader.needLazyLoadThreadMsg === true);
  if (lazyEnabled) warnings.add("分享文档启用了线程懒加载选项；此选项本身不代表漏抓。当前仅导出文档已下发的快照，无法确认所有超长分享均一次下发。");
  warnings.add("仅包含此链接已分享的消息；原会话序号的间隔可能来自用户选择分享，不补齐未分享消息。附件只保留结构和链接，不下载文件。");
  const created = messages.map(m => m.createdAt).filter(Boolean).sort(), updated = messages.map(m => m.updatedAt).filter(Boolean).sort();
  const title = typeof info.share_name === "string" && info.share_name.trim() ? info.share_name : "豆包分享对话";
  const titleSource = title === info.share_name ? "share_info" : "generated";
  const { name, bot_id, bot_type } = info.bot ?? {};
  return {
    schemaVersion: "1.0.0", exporter: { name: "AI Context Exporter", version: "0.3.0" }, exportedAt,
    source: { ...source, extraction: payload.extraction, canonicalUrl: (payload.loaderPayloads ?? []).at(-1)?.canonicalUrl ?? null },
    conversation: {
      title, titleSource, firstPromptPreview: messages.find(m => m.role === "user")?.blocks.find(b => b.kind === "text")?.text?.slice(0, 160) ?? null,
      conversationIds: unique(messages.map(m => m.conversationId)),
      sharedAt: timestamp(info.share_time), sourceShareTime: info.share_time ?? null, shareStatus: info.share_status,
      firstSharedMessageAt: created[0] ?? null, lastSharedMessageAt: created.at(-1) ?? null, lastUpdatedAt: updated.at(-1) ?? null,
      sourceTimeZone: null, timeNote: "豆包 Unix 秒/毫秒时间戳转换为带 Z 的 UTC ISO 时间，其他日期字符串按原值保留。分享时间与原会话创建时间不同。",
      selectedModels: unique(selectedModels), selectedModelLabel: "配置模型标识", internalModels: unique(internalModels), reportedModelNames: unique(modelNames),
      modelNote: "配置模型来自 ext.model_config.model_item_key；模型名称来自消息明确报告的 model_names，数字内部标识不反推模型名称。",
      agent: { name: name ?? null, bot_id: bot_id ?? null, bot_type: bot_type ?? null }, sharedBy: info.user?.nick_name ?? null,
      chatType: "shared_thread", extra: { sharePlatform: info.share_platform ?? null, shareBizType: info.share_biz_type ?? null },
      turnCount: turn, messageCount: messages.length, blockCounts: counts, scope: "shared_snapshot",
      order: indexAvailable ? "index_in_conv" : "document_order", turnSource: "user_message_boundaries",
      completeness: { status: "document_snapshot", lazyThreadOption: lazyEnabled, declaredMessageIndexEnd: info.message_index_end ?? null, observedMessageIndices: messages.map(m => m.sourceIndex) }
    },
    warnings: [...warnings], messages
  };
}
