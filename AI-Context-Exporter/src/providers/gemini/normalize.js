const unique = values => [...new Set(values.filter(v => typeof v === "string" && v.trim()).map(v => v.trim()))];
const cleanText = value => typeof value === "string" ? value.replace(/\r\n/g, "\n") : "";

const MODE_CATEGORIES = new Map([
  [1, "Fast"],
  [2, "Thinking"],
  [3, "Pro"],
  [4, "Auto"],
  [5, "Fast Dynamic Thinking"],
  [6, "Flash Lite"],
  [7, "Flash Plus"],
  [8, "Ultra"]
]);

const THINKING_LEVELS = new Map([
  [1, "Standard"],
  [2, "Extended"],
  [3, "Deep Think"],
  [4, "Medium"]
]);

function protoTimestamp(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const seconds = Number(value[0]);
  const nanos = value[1] == null ? 0 : Number(value[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const ms = Math.round(seconds * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0));
  const date = new Date(ms);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function asNonEmptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function collectHttpUrls(value, results = [], seen = new Set(), depth = 0) {
  if (depth > 8 || value == null) return results;
  if (typeof value === "string" && /^https?:\/\//i.test(value)) {
    try {
      const normalized = new URL(value).href;
      if (!seen.has(normalized)) { seen.add(normalized); results.push(normalized); }
    } catch { /* ignore malformed URL */ }
    return results;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectHttpUrls(item, results, seen, depth + 1);
  } else if (typeof value === "object") {
    for (const item of Object.values(value)) collectHttpUrls(item, results, seen, depth + 1);
  }
  return results;
}

function hasMeaningfulData(value, depth = 0) {
  if (depth > 8 || value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.some(item => hasMeaningfulData(item, depth + 1));
  if (typeof value === "object") return Object.values(value).some(item => hasMeaningfulData(item, depth + 1));
  return false;
}

function resolveTurnOrder(rawTurns, warnings) {
  const entries = rawTurns.map((turn, position) => {
    if (!Array.isArray(turn)) throw new Error(`Gemini 第 ${position + 1} 轮数据结构异常，已停止导出。`);
    const ids = Array.isArray(turn[0]) ? turn[0] : [];
    const parent = Array.isArray(turn[1]) ? turn[1] : [];
    const conversationId = asNonEmptyString(ids[0]);
    const turnId = asNonEmptyString(ids[1]);
    const parentTurnId = asNonEmptyString(parent[1]);
    const parentDraftId = asNonEmptyString(parent[2]);
    return { turn, position, conversationId, turnId, parentTurnId, parentDraftId };
  });

  const byId = new Map();
  for (const entry of entries) {
    if (!entry.turnId) continue;
    if (byId.has(entry.turnId)) {
      throw new Error(`Gemini 分享出现重复轮次 ID（${entry.turnId}），无法确定对话顺序。`);
    }
    byId.set(entry.turnId, entry);
  }

  const hasParentLinks = entries.some(entry => entry.parentTurnId && byId.has(entry.parentTurnId));
  if (!hasParentLinks) return { ordered: entries, order: "api_order" };

  // Detect cycles before topological ordering.
  const state = new Map();
  const visitCycle = (entry) => {
    if (!entry.turnId) return;
    const current = state.get(entry.turnId);
    if (current === 1) throw new Error("Gemini 分享轮次的父子关系存在循环，已停止导出。");
    if (current === 2) return;
    state.set(entry.turnId, 1);
    if (entry.parentTurnId && byId.has(entry.parentTurnId)) visitCycle(byId.get(entry.parentTurnId));
    state.set(entry.turnId, 2);
  };
  for (const entry of entries) visitCycle(entry);

  const children = new Map();
  const roots = [];
  let missingParents = 0;
  for (const entry of entries) {
    if (entry.parentTurnId && byId.has(entry.parentTurnId)) {
      const list = children.get(entry.parentTurnId) ?? [];
      list.push(entry);
      children.set(entry.parentTurnId, list);
    } else {
      if (entry.parentTurnId) missingParents++;
      roots.push(entry);
    }
  }
  if (missingParents > 0) {
    warnings.add("部分轮次的父节点不在此分享快照中，保留父轮次 ID，不补造未分享内容。");
  }

  const ordered = [];
  const walk = (entry) => {
    ordered.push(entry);
    const next = entry.turnId ? children.get(entry.turnId) : null;
    if (next) for (const child of next) walk(child);
  };
  for (const root of roots) walk(root);
  return { ordered, order: "parent_id" };
}

function parseUserAttachments(requestNode) {
  const prompt = Array.isArray(requestNode?.[0]) ? requestNode[0] : [];
  const rawGroups = Array.isArray(prompt[4]) ? prompt[4] : [];
  const items = [];
  for (const group of rawGroups) {
    if (!hasMeaningfulData(group)) continue;
    if (Array.isArray(group)) {
      // Standard proto layout: group[3] or group[4] holds repeated file entries (_.kz).
      const nestedFiles = [
        ...(Array.isArray(group[3]) ? group[3] : []),
        ...(Array.isArray(group[4]) ? group[4] : [])
      ].filter(f => hasMeaningfulData(f));
      if (nestedFiles.length) {
        for (const file of nestedFiles) {
          const urls = collectHttpUrls(file);
          const name = asNonEmptyString(file?.[2]) ?? asNonEmptyString(file?.[0]);
          const mimeType = asNonEmptyString(file?.[11]);
          items.push({
            ...(name ? { filename: name } : {}),
            ...(mimeType ? { mimeType } : {}),
            ...(urls.length ? { urls } : {}),
            raw: file
          });
        }
        continue;
      }
      const urls = collectHttpUrls(group);
      const label = group.find(v => typeof v === "string" && v.trim() && !/^https?:\/\//i.test(v)) ?? null;
      items.push({
        ...(label ? { name: label.trim() } : {}),
        ...(urls.length ? { urls } : {}),
        raw: group
      });
    } else if (typeof group === "string" && group.trim()) {
      items.push({ value: group.trim() });
    }
  }
  return items.length ? [{ kind: "attachment", sourceField: "request.attachments", data: { sourceField: "request.attachments", items } }] : [];
}

function extractTextFromPrompt(requestNode) {
  const prompt = Array.isArray(requestNode?.[0]) ? requestNode[0] : [];
  if (typeof prompt[0] === "string") return cleanText(prompt[0]);
  if (Array.isArray(prompt[0])) {
    const joined = prompt[0].filter(v => typeof v === "string" && v.length > 0).map(cleanText).join("\n\n");
    if (joined) return joined;
  }
  return "";
}

function extractCandidateText(candidate) {
  if (!Array.isArray(candidate)) return "";
  if (Array.isArray(candidate[1])) {
    const parts = candidate[1].filter(v => typeof v === "string" && v.length > 0).map(cleanText);
    if (parts.length) return parts.join("\n\n");
  } else if (typeof candidate[1] === "string" && candidate[1].length > 0) {
    return cleanText(candidate[1]);
  }
  // Fallback field 23 (Utc) when present as [text] or string.
  if (Array.isArray(candidate[22]) && typeof candidate[22][0] === "string" && candidate[22][0].trim()) {
    return cleanText(candidate[22][0]);
  }
  if (typeof candidate[22] === "string" && candidate[22].trim()) {
    return cleanText(candidate[22]);
  }
  return "";
}

function extractThinkingAndTools(candidate) {
  const blocks = [];
  const thoughtNode = candidate?.[37];
  if (!Array.isArray(thoughtNode)) return blocks;

  const thoughtParts = [];
  const toolCalls = [];

  // Field 1 (index 0): raw thinking trace string or array of strings.
  const rawThought = thoughtNode[0];
  if (typeof rawThought === "string" && rawThought.trim()) {
    thoughtParts.push(cleanText(rawThought).trim());
  } else if (Array.isArray(rawThought)) {
    for (const part of rawThought) {
      if (typeof part === "string" && part.trim()) thoughtParts.push(cleanText(part).trim());
    }
  }

  // Field 2 (index 1): structured thought steps (_.p3d).
  const steps = Array.isArray(thoughtNode[1]) ? thoughtNode[1] : [];
  const stepLines = [];
  for (const step of steps) {
    if (!Array.isArray(step)) continue;
    const rawDetail = Array.isArray(step[0]) ? step[0].filter(v => typeof v === "string" && v.trim()).join("\n") : (typeof step[0] === "string" ? step[0] : "");
    const toolName = asNonEmptyString(step[2]);
    const toolDetail = asNonEmptyString(step[3]);
    const title = asNonEmptyString(step[5]);
    const summary = asNonEmptyString(step[6]);

    if (toolName) {
      toolCalls.push({
        toolName,
        ...(toolDetail ? { detail: toolDetail } : {}),
        ...(title ? { title } : {}),
        ...(summary ? { summary } : {})
      });
    }

    const pieces = [];
    if (title) pieces.push(`**${title}**`);
    if (summary) pieces.push(cleanText(summary).trim());
    if (rawDetail && rawDetail.trim() && rawDetail.trim() !== summary) pieces.push(cleanText(rawDetail).trim());
    if (pieces.length) stepLines.push(pieces.join("\n"));
  }

  if (stepLines.length) {
    const combinedSteps = stepLines.join("\n\n");
    if (!thoughtParts.includes(combinedSteps)) thoughtParts.push(combinedSteps);
  }

  if (thoughtParts.length) {
    blocks.push({ kind: "thinking", sourceField: "thoughts", text: thoughtParts.join("\n\n") });
  }
  if (toolCalls.length) {
    blocks.push({ kind: "tool_call", sourceField: "thought_tools", calls: toolCalls, data: toolCalls });
  }
  return blocks;
}

function extractCitations(candidate) {
  const seen = new Set();
  const items = [];
  const addUrlItem = (url, title, snippet, sourceField) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    items.push({
      url,
      ...(title ? { title } : {}),
      ...(snippet ? { snippet } : {}),
      sourceField
    });
  };

  // Field 3 (index 2): inline citations (OXd).
  if (Array.isArray(candidate?.[2])) {
    const groups = [
      ...(Array.isArray(candidate[2][0]) ? candidate[2][0] : []),
      ...(Array.isArray(candidate[2][1]) ? candidate[2][1] : [])
    ];
    for (const entry of groups) {
      if (!Array.isArray(entry)) continue;
      const meta = Array.isArray(entry[2]) ? entry[2] : entry;
      const urls = collectHttpUrls(meta);
      const title = asNonEmptyString(meta?.[3]) ?? asNonEmptyString(meta?.[1]);
      for (const url of urls) addUrlItem(url, title, null, "citations");
    }
  }

  // Field 29 (index 28): global grounding sources (TXd).
  if (Array.isArray(candidate?.[28])) {
    for (const bucket of candidate[28]) {
      if (!Array.isArray(bucket)) continue;
      for (const entry of bucket) {
        const urls = collectHttpUrls(entry);
        const title = Array.isArray(entry) ? (asNonEmptyString(entry?.[1]?.[0]) ?? asNonEmptyString(entry?.[0]?.[1])) : null;
        for (const url of urls) addUrlItem(url, title, null, "globalSources");
      }
    }
  }

  return items.length ? [{ kind: "reference", sourceField: "citations", data: { sourceField: "citations", items } }] : [];
}

function extractAssistantAttachments(candidate) {
  const blocks = [];
  const attachNode = candidate?.[12];
  if (!Array.isArray(attachNode) || !hasMeaningfulData(attachNode)) return blocks;

  const seen = new Set();
  const items = [];
  // Inspect media/image URLs and immersive artifacts without dumping empty placeholder arrays.
  const urls = collectHttpUrls(attachNode);
  for (const url of urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ url });
  }
  if (items.length) {
    blocks.push({ kind: "attachment", sourceField: "response.attachments", data: { sourceField: "response.attachments", items } });
  }
  return blocks;
}

function extractGemName(turn, shared) {
  const candidates = [
    turn?.[9]?.[0],
    turn?.[10]?.[1]?.[0],
    shared?.[9]?.[1]?.[0]
  ];
  for (const name of candidates) {
    const clean = asNonEmptyString(name);
    if (clean) return clean;
  }
  return null;
}

function fallbackTitle(messages) {
  const firstUserText = messages.find(m => m.role === "user")?.blocks.find(b => b.kind === "text")?.text;
  const snippet = firstUserText?.replace(/\s+/g, " ").trim().slice(0, 20);
  return snippet || "Gemini 分享对话";
}

export function normalizeGemini(payload, source, exportedAt = new Date().toISOString()) {
  const shared = payload?.shared;
  const rawTurns = payload?.turns;
  if (!Array.isArray(shared) || !Array.isArray(rawTurns) || !rawTurns.length) {
    throw new Error("无法识别 Gemini 分享数据或分享内容为空。");
  }

  const warnings = new Set();
  const { ordered, order } = resolveTurnOrder(rawTurns, warnings);

  const meta = Array.isArray(shared[2]) ? shared[2] : [];
  const modeInfo = Array.isArray(meta[7]) ? meta[7] : [];
  const shareModeId = asNonEmptyString(modeInfo[1]);
  const shareModeLabel = asNonEmptyString(modeInfo[2]);

  const conversationIds = [];
  const selectedModels = [];
  const reportedModelNames = [];
  const internalModels = [];
  const modeCategories = [];
  const thinkingLevels = [];
  const gemNames = [];
  const notebookIds = [];

  if (shareModeId) internalModels.push(shareModeId);
  if (shareModeLabel) selectedModels.push(shareModeLabel);

  const messages = [];
  let omittedAssistantTurns = 0;
  let multiDraftTurns = 0;

  ordered.forEach(({ turn, position, conversationId, turnId, parentTurnId }, idx) => {
    const turnNumber = idx + 1;
    if (conversationId) conversationIds.push(conversationId);
    const turnTime = protoTimestamp(turn[4]);
    const requestNode = Array.isArray(turn[2]) ? turn[2] : [];
    const responseNode = Array.isArray(turn[3]) ? turn[3] : [];

    const gemName = extractGemName(turn, shared);
    if (gemName) gemNames.push(gemName);
    const notebookId = asNonEmptyString(turn[7]);
    if (notebookId) notebookIds.push(notebookId);

    const requestModeId = asNonEmptyString(requestNode[4]);
    const responseModeId1 = asNonEmptyString(responseNode[14]);
    const responseModeId2 = asNonEmptyString(responseNode[17]);
    if (requestModeId) internalModels.push(requestModeId);
    if (responseModeId1) internalModels.push(responseModeId1);
    if (responseModeId2) internalModels.push(responseModeId2);

    const modelAttribution = asNonEmptyString(responseNode[21]);
    if (modelAttribution) reportedModelNames.push(modelAttribution);

    const modeCatCode = responseNode[24];
    const modeCategory = typeof modeCatCode === "number" && modeCatCode > 0
      ? (MODE_CATEGORIES.get(modeCatCode) ?? `Mode(${modeCatCode})`)
      : null;
    if (modeCategory) modeCategories.push(modeCategory);

    const thinkingCode = responseNode[25];
    const thinkingLevel = typeof thinkingCode === "number" && thinkingCode > 0
      ? (THINKING_LEVELS.get(thinkingCode) ?? `Level(${thinkingCode})`)
      : null;
    if (thinkingLevel) thinkingLevels.push(thinkingLevel);

    const turnSelectedModel = shareModeLabel ?? modeCategory ?? null;
    if (turnSelectedModel) selectedModels.push(turnSelectedModel);

    // 1. User message
    const userText = extractTextFromPrompt(requestNode);
    const userAttachments = parseUserAttachments(requestNode);
    const userBlocks = [
      ...(userText ? [{ kind: "text", text: userText }] : []),
      ...userAttachments
    ];
    if (!userBlocks.length) {
      warnings.add("部分轮次的用户输入文本为空，已原样保留。");
    }
    messages.push({
      turn: turnNumber,
      messageId: turnId ? `${turnId}:user` : `turn-${turnNumber}:user`,
      parentMessageId: parentTurnId,
      conversationId,
      role: "user",
      sourceRole: "request",
      sourcePosition: position * 2,
      createdAt: turnTime,
      updatedAt: null,
      selectedModel: turnSelectedModel,
      reasoningEffort: thinkingLevel,
      status: "finish",
      blocks: userBlocks,
      details: [
        ...(turnId ? [{ label: "轮次 ID", value: turnId }] : []),
        { label: "父轮次 ID", value: parentTurnId ?? "无（分享起始轮）" }
      ],
      metadata: {
        requestModeId,
        notebookId
      }
    });

    // 2. Assistant message
    const candidates = Array.isArray(responseNode[0]) ? responseNode[0].filter(Array.isArray) : [];
    if (candidates.length > 1) multiDraftTurns++;
    const selectedDraftId = asNonEmptyString(responseNode[3]);
    const candidate = (selectedDraftId ? candidates.find(c => asNonEmptyString(c[0]) === selectedDraftId) : null) ?? candidates[0] ?? null;
    const draftId = asNonEmptyString(candidate?.[0]) ?? selectedDraftId;
    const language = asNonEmptyString(candidate?.[9]);

    const thinkingAndTools = extractThinkingAndTools(candidate);
    const answerText = extractCandidateText(candidate);
    const attachments = extractAssistantAttachments(candidate);
    const citations = extractCitations(candidate);

    const assistantBlocks = [
      ...thinkingAndTools,
      ...(answerText ? [{ kind: "text", text: answerText }] : []),
      ...attachments,
      ...citations
    ];

    const isOmitted = !answerText && !attachments.length && !citations.length;
    if (isOmitted) omittedAssistantTurns++;

    const stopped = responseNode[10] === true && responseNode[9] !== true;
    const assistantDetails = [
      ...(turnId ? [{ label: "轮次 ID", value: turnId }] : []),
      ...(draftId ? [{ label: "回复候选 ID", value: draftId }] : []),
      ...(language ? [{ label: "检测语言", value: language }] : []),
      ...(isOmitted ? [{ label: "正文说明", value: "Gemini 公开分享接口未下发该轮助手正文（常见于涉及私有扩展或 MCP 工具调用的轮次被自动脱敏省略）" }] : [])
    ];

    messages.push({
      turn: turnNumber,
      messageId: draftId ?? (turnId ? `${turnId}:assistant` : `turn-${turnNumber}:assistant`),
      parentMessageId: turnId,
      conversationId,
      role: "assistant",
      sourceRole: "response",
      sourcePosition: position * 2 + 1,
      createdAt: turnTime,
      updatedAt: null,
      selectedModel: turnSelectedModel,
      reportedModelNames: modelAttribution ? [modelAttribution] : [],
      reasoningEffort: thinkingLevel,
      status: isOmitted ? "omitted_in_share" : stopped ? "stopped" : "finish",
      blocks: assistantBlocks,
      details: assistantDetails,
      metadata: {
        draftId,
        draftCount: candidates.length,
        language,
        responseModeIds: unique([responseModeId1, responseModeId2]),
        modeCategory,
        thinkingLevel,
        notebookId
      }
    });
  });

  const counts = {};
  for (const message of messages) {
    for (const block of message.blocks) counts[block.kind] = (counts[block.kind] ?? 0) + 1;
  }

  if (omittedAssistantTurns > 0) {
    warnings.add(`共 ${omittedAssistantTurns} 轮助手回复正文在 Gemini 公开分享快照中为空（常见于调用了 MCP、Google Workspace 等私有扩展的轮次，Gemini 服务端会在公开分享中自动脱敏省略），已保留该轮记录并注明缺失，不凭空补造内容。`);
  }
  if (multiDraftTurns > 0) {
    warnings.add("部分轮次包含多个备选回复草稿，已按分享快照当前选中的回复候选导出，未合并其他草稿。");
  }
  if (messages.some(m => m.status === "stopped")) {
    warnings.add("部分助手回复被标记为已停止生成，导出仅包含接口已返回的内容。");
  }
  if (counts.unknown) {
    warnings.add(`${counts.unknown} 个未识别内容块已按原始结构保留。`);
  }
  warnings.add("这是 Gemini 公开分享接口（ujx1Bf）返回的快照，不包含未分享消息或被服务端脱敏的私有扩展输出；附件与引用仅保留链接和元数据，不下载二进制文件。");

  const apiTitle = asNonEmptyString(meta[1]);
  const title = apiTitle ?? fallbackTitle(messages);
  const sharedAt = protoTimestamp(shared[4]);
  const turnDates = messages.map(m => m.createdAt).filter(Boolean).sort();
  const uniqueGems = unique(gemNames);
  const uniqueNotebooks = unique(notebookIds);
  const uniqueModeCategories = unique(modeCategories);
  const uniqueThinkingLevels = unique(thinkingLevels);

  const details = [
    ...(uniqueModeCategories.length ? [{ label: "模式类别", value: uniqueModeCategories.join("、") }] : []),
    ...(uniqueThinkingLevels.length ? [{ label: "思考档位", value: uniqueThinkingLevels.join("、") }] : []),
    ...(uniqueNotebooks.length ? [{ label: "关联 Notebook / Gem 资源", value: uniqueNotebooks.join("、") }] : [])
  ];

  return {
    schemaVersion: "1.0.0",
    exporter: { name: "AI Context Exporter", version: "0.5.0" },
    exportedAt,
    source: { ...source, extraction: payload.extraction },
    conversation: {
      title,
      titleSource: apiTitle ? "share_api" : "generated",
      conversationIds: unique(conversationIds),
      sharedAt,
      firstSharedMessageAt: turnDates[0] ?? null,
      lastSharedMessageAt: turnDates.at(-1) ?? null,
      lastUpdatedAt: null,
      sourceTimeZone: "UTC",
      timeNote: "Gemini 返回的 [秒, 纳秒] 时间戳转换为带 Z 的 UTC ISO 时间；每轮用户与助手消息共享该轮时间戳，分享生成时间单独记录。",
      selectedModels: unique(selectedModels),
      selectedModelLabel: "界面模式 / 模型",
      reportedModelNames: unique(reportedModelNames),
      internalModels: unique(internalModels),
      modelNote: "仅记录 Gemini 分享接口明确提供的模式标签、模型归属名与内部模式标识，不根据哈希标识猜测具体模型版本。",
      details,
      agent: {
        name: uniqueGems[0] ?? "Gemini",
        ...(uniqueGems.length ? { gemNames: uniqueGems } : {}),
        ...(uniqueNotebooks.length ? { notebookIds: uniqueNotebooks } : {})
      },
      turnCount: ordered.length,
      messageCount: messages.length,
      blockCounts: counts,
      scope: "shared_snapshot",
      order
    },
    warnings: [...warnings],
    messages
  };
}
