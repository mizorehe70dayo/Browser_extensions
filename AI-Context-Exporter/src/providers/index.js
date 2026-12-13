import { parseShareUrl, fetchSharedConversation } from "./agentmore/request.js";
import { normalizeAgentMore } from "./agentmore/normalize.js";
import { parseShareUrl as parseDoubaoUrl, fetchSharedConversation as fetchDoubao } from "./doubao/request.js";
import { normalizeDoubao } from "./doubao/normalize.js";
import { parseShareUrl as parseDeepSeekUrl, fetchSharedConversation as fetchDeepSeek } from "./deepseek/request.js";
import { normalizeDeepSeek } from "./deepseek/normalize.js";
import { parseShareUrl as parseGrokUrl, fetchSharedConversation as fetchGrok } from "./grok/request.js";
import { normalizeGrok } from "./grok/normalize.js";
import { parseShareUrl as parseGeminiUrl, fetchSharedConversation as fetchGemini } from "./gemini/request.js";
import { normalizeGemini } from "./gemini/normalize.js";

// Add a provider here, with its own URL parser, request and normalization modules.
export const providers = [
  { id: "agentmore", parseUrl: parseShareUrl, fetch: fetchSharedConversation, normalize: normalizeAgentMore },
  { id: "doubao", parseUrl: parseDoubaoUrl, fetch: fetchDoubao, normalize: normalizeDoubao },
  { id: "deepseek", parseUrl: parseDeepSeekUrl, fetch: fetchDeepSeek, normalize: normalizeDeepSeek },
  { id: "grok", parseUrl: parseGrokUrl, fetch: fetchGrok, normalize: normalizeGrok },
  { id: "gemini", parseUrl: parseGeminiUrl, fetch: fetchGemini, normalize: normalizeGemini }
];
export function resolveProvider(url) {
  for (const provider of providers) {
    const source = provider.parseUrl(url);
    if (source) return { provider, source };
  }
  return null;
}
