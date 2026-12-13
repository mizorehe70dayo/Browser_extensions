import "./agentmore/route.js";
import "./doubao/route.js";
import "./deepseek/route.js";
import "./grok/route.js";
import "./gemini/route.js";

export const contentFiles = ["src/providers/agentmore/route.js", "src/providers/doubao/route.js", "src/providers/deepseek/route.js", "src/providers/grok/route.js", "src/providers/gemini/route.js", "src/content.js"];
export function resolveSource(url) {
  for (const route of Object.values(globalThis.AIContextProviderRoutes)) {
    const source = route.parseUrl(url);
    if (source) return source;
  }
  return null;
}
export function isSupportedOrigin(value) {
  try { return Object.values(globalThis.AIContextProviderRoutes).some(route => route.origin === new URL(value).origin); }
  catch { return false; }
}
