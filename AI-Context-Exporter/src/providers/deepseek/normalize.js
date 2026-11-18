const unique = values => [...new Set(values.filter(v => typeof v === "string" && v))];
const cleanText = value => typeof value === "string" ? value.replace(/\r\n/g, "\n") : "";
function id(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("DeepSeek 消息 ID 超出安全整数范围，无法可靠还原对话链。");
  return (typeof value === "string" && value.length > 0) || typeof value === "number" ? String(value) : null;
}
function time(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  const date = new Date(Math.round(number * 1000));
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function orderMessages(records, warnings) {
  const nodes = new Map();
  records.forEach((record, position) => {
    if (!record || typeof record !== "object" || !id(record.message_id)) throw new Error("DeepSeek 分享存在无效消息 ID，已停止导出。");
    const key = id(record.message_id);
    if (nodes.has(key)) throw new Error("DeepSeek 分享出现重复消息 ID，无法确定对话结构。");
    nodes.set(key, { record, position, children: [], degree: 0 });
  });
  for (const node of nodes.values()) {
    const parent = id(node.record.parent_id);
    if (parent && nodes.has(parent)) { nodes.get(parent).children.push(node); node.degree = 1; }
    else if (parent) warnings.add("部分父消息不在此分享快照中，保留父消息 ID，不补造未分享内容。");
  }
  const branched = [...nodes.values()].some(n => n.children.length > 1);
  if (branched) warnings.add("此分享含多个回复分支，保留所有返回消息及父消息关系，不将分支合并成一段线性历史。");
  const queue = [...nodes.values()].filter(n => n.degree === 0), ordered = [];
  while (queue.length) {
    queue.sort((a, b) => a.position - b.position);
    const node = queue.shift();
    ordered.push(node);
    for (const child of node.children) { child.degree--; if (!child.degree) queue.push(child); }
  }
  if (ordered.length !== records.length) throw new Error("DeepSeek 分享消息的父子关系存在循环，已停止导出。");
  return { ordered, branched };
}

function referenceBlocks(fragment, fragments) {
  if (!Array.isArray(fragment.references)) return [];
  return fragment.references.map((reference, index) => {
    if (!reference || typeof reference !== "object") return { kind: "reference", data: { marker: `[reference:${index}]`, reference } };
    const target = fragments.find(f => f?.id != null && String(f.id) === String(reference.id) && f.type === reference.type);
    let results = target?.type === "TOOL_OPEN" ? (target.result ? [target.result] : []) : Array.isArray(target?.results) ? target.results : [];
    if (Array.isArray(reference.urls) && reference.urls.length) results = results.filter(r => reference.urls.includes(r?.url));
    return { kind: "reference", data: {
      marker: `[reference:${index}]`, reference,
      sources: results.map(result => ({ url: result.url ?? null, title: result.title ?? null, snippet: result.snippet ?? null, published_at: result.published_at ?? null, cite_index: result.cite_index ?? null })),
      resolved: results.length > 0
    } };
  });
}

function normalizeFragments(fragments) {
  return fragments.flatMap(fragment => {
    if (!fragment || typeof fragment !== "object") return [{ kind: "unknown", value: fragment }];
    const common = { partId: fragment.id ?? null, fragmentType: fragment.type ?? null, stageId: fragment.stage_id ?? null, data: fragment };
    if (["REQUEST", "RESPONSE", "THINK"].includes(fragment.type)) {
      if (typeof fragment.content !== "string") return [{ ...common, kind: fragment.type === "THINK" ? "thinking" : "unknown", text: JSON.stringify(fragment, null, 2) }];
      const block = { ...common, kind: fragment.type === "THINK" ? "thinking" : "text", text: cleanText(fragment.content), elapsedSeconds: fragment.elapsed_secs ?? null };
      // References attached to reasoning remain inside its optional trace block.
      if (fragment.type === "THINK") {
        const refs = referenceBlocks(fragment, fragments);
        if (refs.length) block.text += `\n\n思考引用：\n${JSON.stringify(refs.map(r => r.data), null, 2)}`;
        return [block];
      }
      return [block, ...referenceBlocks(fragment, fragments)];
    }
    if (typeof fragment.type === "string" && fragment.type.startsWith("TOOL_")) {
      // TOOL_OPEN has no content: its useful payload is in result/reference.
      return [{ ...common, kind: "tool_result", text: JSON.stringify(fragment, null, 2) }];
    }
    return [{ ...common, kind: "unknown" }];
  });
}

export function normalizeDeepSeek(payload, source, exportedAt = new Date().toISOString()) {
  const biz = payload?.data?.biz_data;
  if (payload?.code !== 0 || payload.data?.biz_code !== 0 || !Array.isArray(biz?.messages) || !biz.messages.length) throw new Error("无法识别 DeepSeek 分享数据。");
  const warnings = new Set();
  const { ordered, branched } = orderMessages(biz.messages, warnings);
  let turn = 0;
  const turns = new Map();
  const messages = ordered.map(({ record, position }) => {
    if (!Array.isArray(record.fragments) || !record.fragments.length) throw new Error(`DeepSeek 消息 ${record.message_id} 缺少 fragments，已停止导出，避免使用空正文或页面预览代替。`);
    const role = { USER: "user", ASSISTANT: "assistant", SYSTEM: "system", TOOL: "tool" }[record.role] ?? "unknown";
    if (role === "user") turn++;
    else if (turn === 0) turn = 1;
    const messageTurn = role === "user" ? turn : turns.get(id(record.parent_id)) ?? Math.max(turn, 1);
    turns.set(id(record.message_id), messageTurn);
    const blocks = normalizeFragments(record.fragments);
    if (role === "unknown") warnings.add("部分消息角色未识别，保留原角色，不推断发送方。");
    if (record.has_pending_fragment || record.incomplete_message || record.status !== "FINISHED") warnings.add("部分消息尚未完成或存在待处理片段，导出仅包含接口已返回的内容。");
    const model = typeof record.model === "string" && record.model ? record.model : null;
    return {
      turn: messageTurn, messageId: record.message_id, parentMessageId: record.parent_id ?? null,
      role, sourceRole: record.role, sourcePosition: position, createdAt: time(record.inserted_at), updatedAt: null,
      selectedModel: model, status: record.status === "FINISHED" && !record.has_pending_fragment && !record.incomplete_message ? "finish" : String(record.status ?? "unknown"),
      blocks,
      details: [
        { label: "消息 ID", value: record.message_id }, { label: "父消息 ID", value: record.parent_id ?? "无（分享根消息）" },
        ...(record.conversation_mode ? [{ label: "会话模式", value: record.conversation_mode }] : []),
        ...(typeof record.thinking_enabled === "boolean" ? [{ label: "思考开关", value: record.thinking_enabled ? "开启" : "关闭" }] : []),
        ...(typeof record.search_enabled === "boolean" ? [{ label: "检索开关", value: record.search_enabled ? "开启" : "关闭" }] : []),
        ...(record.accumulated_token_usage != null ? [{ label: "来源 accumulated_token_usage", value: record.accumulated_token_usage }] : [])
      ],
      metadata: { insertedAtSeconds: record.inserted_at ?? null, accumulatedTokenUsage: record.accumulated_token_usage ?? null, hasPendingFragment: record.has_pending_fragment ?? null, incompleteMessage: record.incomplete_message ?? null }
    };
  });
  const counts = {};
  for (const message of messages) for (const block of message.blocks) counts[block.kind] = (counts[block.kind] ?? 0) + 1;
  if (counts.unknown) warnings.add(`${counts.unknown} 个未知片段已按原始结构保留。`);
  if (messages.some(m => m.blocks.some(b => b.kind === "reference" && b.data?.resolved === false))) warnings.add("部分正文引用未能在返回片段中解析到来源，已保留引用标记与原引用信息，不补造链接。");
  warnings.add("这是接口返回的已分享快照；不包含未分享内容。超长分享是否被服务端截断尚无法确认，不将本快照等同于模型完整内部上下文。");
  const dates = messages.map(m => m.createdAt).filter(Boolean).sort();
  return {
    schemaVersion: "1.0.0", exporter: { name: "AI Context Exporter", version: "0.3.0" }, exportedAt, source,
    conversation: {
      title: typeof biz.title === "string" && biz.title.trim() ? biz.title : "DeepSeek 分享对话", titleSource: biz.title ? "share_api" : "generated",
      conversationIds: [], firstSharedMessageAt: dates[0] ?? null, lastSharedMessageAt: dates.at(-1) ?? null, lastUpdatedAt: null,
      sourceTimeZone: "UTC", timeNote: "inserted_at 是 Unix 浮点秒，转换为 UTC ISO 时间（毫秒精度）。消息按 parent_id 排列，不按时间戳排序；来源未提供分享生成时间和会话创建时间。",
      selectedModels: unique(messages.map(m => m.selectedModel)), selectedModelLabel: "消息模型标识", internalModels: [],
      modelNote: "model_type 是平台类型标签，default 不代表可确认的具体模型名称；仅记录非空的消息 model 字段。",
      details: [{ label: "平台模型类型", value: biz.model_type ?? "未提供" }, { label: "消息关系", value: branched ? "多分支，保留父消息 ID" : "按父消息关系排列" }, { label: "Token 说明", value: "逐条保留来源累计值，不相加为会话总量。" }],
      agent: { name: "DeepSeek" }, turnCount: Math.max(turn, 1), messageCount: messages.length, blockCounts: counts,
      scope: "shared_snapshot", order: "parent_id", hasBranches: branched
    }, warnings: [...warnings], messages
  };
}
