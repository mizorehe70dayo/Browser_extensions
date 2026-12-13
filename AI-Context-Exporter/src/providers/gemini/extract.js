// Parse Google batchexecute payloads as data only. No DOM, eval, Function or script execution.
const RPC_ID = "ujx1Bf";

function parseBatchExecuteFrames(rawText) {
  if (typeof rawText !== "string") throw new Error("Gemini 分享接口未返回文本内容。");
  const cleaned = rawText.replace(/^\uFEFF?\)\]\}'\s*/, "").trim();
  if (!cleaned) throw new Error("Gemini 分享接口返回空响应。");
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return [parsed];
  } catch { /* Fall back to length-prefixed chunked rt=c frames. */ }

  const frames = [];
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^\d+$/.test(line)) continue;
    if (!line.startsWith("[")) continue;
    try {
      const frame = JSON.parse(line);
      if (Array.isArray(frame)) frames.push(frame);
    } catch { /* Ignore trailing telemetry fragments that are not valid JSON arrays. */ }
  }
  if (!frames.length) throw new Error("Gemini 分享接口未返回可解析的 batchexecute 数据，可能遇到访问验证或协议变化。");
  return frames;
}

function findRpcEnvelope(frames) {
  for (const frame of frames) {
    for (const item of frame) {
      if (Array.isArray(item) && item[0] === "wrb.fr" && item[1] === RPC_ID) return item;
    }
  }
  return null;
}

function rpcErrorMessage(errorField) {
  const code = Array.isArray(errorField) ? Number(errorField[0]) : Number(errorField);
  if (code === 5) return "Gemini 分享链接不存在、已失效或已被撤销。";
  if (code === 7 || code === 16) return "Gemini 分享链接无权公开访问，可能需要登录或受 Google Workspace 权限限制。";
  if (code === 8) return "Gemini 分享接口触发限流，请稍后重试。";
  if (code === 3) return "Gemini 分享请求参数无效，请确认当前链接为有效的公开分享页。";
  return Number.isFinite(code)
    ? `Gemini 分享接口返回业务错误（代码 ${code}），无法导出。`
    : "Gemini 分享接口返回未知错误，无法导出。";
}

function extractTurns(shared) {
  if (Array.isArray(shared[1]) && shared[1].length) return { turns: shared[1], turnContainer: "turns" };
  // Alternate SharedConversation.content layout used for single-turn or media shares.
  if (Array.isArray(shared[0])) {
    if (Array.isArray(shared[0][0]?.[0]) && shared[0][0][0].length) {
      return { turns: shared[0][0][0], turnContainer: "content.turns" };
    }
    if (Array.isArray(shared[0][1]?.[0])) {
      return { turns: [shared[0][1][0]], turnContainer: "content.single_turn" };
    }
  }
  if (Array.isArray(shared[1]) && shared[1].length === 0) {
    throw new Error("该 Gemini 分享链接已失效或不包含可导出的对话内容。");
  }
  throw new Error("Gemini 分享结构已变化：缺少对话轮次数据，已停止导出。");
}

export function extractGeminiShare(rawText, source) {
  const frames = parseBatchExecuteFrames(rawText);
  const envelope = findRpcEnvelope(frames);
  if (!envelope) throw new Error("Gemini 分享接口响应中缺少 ujx1Bf 数据块，可能遇到访问验证或接口已变更。");
  if (envelope[5] != null) throw new Error(rpcErrorMessage(envelope[5]));
  if (typeof envelope[2] !== "string" || !envelope[2].trim()) {
    throw new Error("Gemini 分享接口未返回对话载荷，该链接可能已失效或暂不支持导出。");
  }

  let root;
  try { root = JSON.parse(envelope[2]); }
  catch { throw new Error("Gemini 分享载荷 JSON 解析失败，接口结构可能已变化。"); }

  const shared = Array.isArray(root) ? root[0] : null;
  if (!Array.isArray(shared)) throw new Error("Gemini 分享结构已变化：缺少顶层会话数组。");

  const externalUrlId = typeof shared[3] === "string" && shared[3].trim() ? shared[3].trim() : null;
  if (externalUrlId && source?.shareId && externalUrlId !== source.shareId) {
    throw new Error("Gemini 接口返回的分享 ID 与当前链接不一致，已停止导出。");
  }

  const { turns, turnContainer } = extractTurns(shared);
  return {
    extraction: {
      method: "batchexecute_ujx1Bf",
      rpcId: RPC_ID,
      turnContainer,
      documentUrl: source?.shareUrl ?? null
    },
    shared,
    turns
  };
}
