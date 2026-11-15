import { parseShareUrl, fetchSharedConversation } from "./agentmore/request.js";
import { normalizeAgentMore } from "./agentmore/normalize.js";
import { parseShareUrl as parseDoubaoUrl, fetchSharedConversation as fetchDoubao } from "./doubao/request.js";
import { normalizeDoubao } from "./doubao/normalize.js";

// Add a provider here, with its own URL parser, request and normalization modules.
export const providers = [
  { id: "agentmore", parseUrl: parseShareUrl, fetch: fetchSharedConversation, normalize: normalizeAgentMore },
  { id: "doubao", parseUrl: parseDoubaoUrl, fetch: fetchDoubao, normalize: normalizeDoubao }
];
export function resolveProvider(url) {
  for (const provider of providers) {
    const source = provider.parseUrl(url);
    if (source) return { provider, source };
  }
  return null;
}
