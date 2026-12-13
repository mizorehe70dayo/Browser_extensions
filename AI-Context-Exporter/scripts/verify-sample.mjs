// Optional local verification. Never checks a real conversation into source control.
// node scripts/verify-sample.mjs C:/private/response.json 'https://...share_conversation_id=...'
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { resolveProvider } from "../src/providers/index.js";
import { extractGeminiShare } from "../src/providers/gemini/extract.js";
import { exportMarkdown, buildFilename } from "../src/core/export.js";
const [input, url, outDir] = process.argv.slice(2);
if (!input || !url) throw new Error("Usage: node scripts/verify-sample.mjs <local-response.json|txt> <share-url> [private-output-directory]");
const matched = resolveProvider(url);
if (!matched) throw new Error("Unsupported share URL");
const rawText = await readFile(input, "utf8");
const raw = matched.provider.id === "gemini" && /^\uFEFF?\)\]\}'/.test(rawText)
  ? extractGeminiShare(rawText, matched.source)
  : JSON.parse(rawText);
const d = matched.provider.normalize(raw, matched.source);
const md = exportMarkdown(d);
if (outDir) {
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, buildFilename(d)), md);
}
console.log(JSON.stringify({ provider: matched.provider.id, turns: d.conversation.turnCount, messages: d.conversation.messageCount, selectedModels: d.conversation.selectedModels, internalModels: d.conversation.internalModels, counts: d.conversation.blockCounts, markdownBytes: Buffer.byteLength(md) }, null, 2));
