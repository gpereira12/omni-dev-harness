import { spawnSync } from "child_process";
import path from "path";
import { z } from "zod";

export interface LoadedFile {
  relPath: string;
  absPath: string;
  lines: string[];
  chars: number;
}

export const ModelResponseSchema = z.object({
  answer: z.string(),
  citations: z
    .array(
      z.object({
        path: z.string().min(1),
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
      })
    )
    .default([]),
});

export type BulkCitation = z.infer<typeof ModelResponseSchema>["citations"][number];
export type BulkModelOutput = z.infer<typeof ModelResponseSchema>;

export interface BulkModelAdapter {
  name: string;
  isAvailable: () => boolean;
  invoke: (prompt: string, signal: AbortSignal) => Promise<BulkModelOutput>;
}

interface BreakerEntry {
  failures: number;
  openedUntil: number;
}

export class ProviderCircuitBreaker {
  private readonly state = new Map<string, BreakerEntry>();
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(options: { threshold?: number; cooldownMs?: number; now?: () => number } = {}) {
    this.threshold = options.threshold ?? 2;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  isOpen(provider: string): boolean {
    const entry = this.state.get(provider);
    if (!entry) return false;
    if (entry.openedUntil > this.now()) return true;
    if (entry.openedUntil > 0) this.state.delete(provider);
    return false;
  }

  recordSuccess(provider: string): void {
    this.state.delete(provider);
  }

  recordFailure(provider: string): void {
    const entry = this.state.get(provider) ?? { failures: 0, openedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= this.threshold) {
      entry.openedUntil = this.now() + this.cooldownMs;
    }
    this.state.set(provider, entry);
  }
}

export function parseModelJson(raw: string): BulkModelOutput {
  const trimmed = raw.trim();
  const unfenced = trimmed.startsWith("```")
    ? trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
    : trimmed;
  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  const jsonSlice =
    firstBrace !== -1 && lastBrace > firstBrace ? unfenced.slice(firstBrace, lastBrace + 1) : unfenced;
  return ModelResponseSchema.parse(JSON.parse(jsonSlice));
}

export function createDefaultAdapters(env: NodeJS.ProcessEnv = process.env): BulkModelAdapter[] {
  const ollamaUrl = (env.OMNI_OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
  const ollamaModel = env.OMNI_BULK_MODEL || "qwen3.5:4b";

  const cfAccount = env.CLOUDFLARE_ACCOUNT_ID || env.CF_ACCOUNT_ID || "";
  const cfToken = env.CLOUDFLARE_API_TOKEN || env.CF_API_TOKEN || "";
  const cfModel = env.OMNI_CF_BULK_MODEL || "@cf/meta/llama-3.1-8b-instruct-fast";

  const geminiKey = env.GEMINI_API_KEY || "";
  const geminiModel = env.OMNI_GEMINI_BULK_MODEL || "gemini-2.5-flash-lite";

  return [
    {
      name: `ollama:${ollamaModel}`,
      isAvailable: () => env.OMNI_DISABLE_OLLAMA !== "1",
      invoke: async (prompt, signal) => {
        const res = await fetch(`${ollamaUrl}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: ollamaModel, stream: false, think: false, format: "json",
            options: { temperature: 0 }, messages: [{ role: "user", content: prompt }],
          }),
          signal,
        });
        if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
        const data = (await res.json()) as { message?: { content?: string } };
        return parseModelJson(data.message?.content ?? "");
      },
    },
    {
      name: `workers-ai:${cfModel}`,
      isAvailable: () => Boolean(cfAccount && cfToken),
      invoke: async (prompt, signal) => {
        const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/${cfModel}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfToken}` },
          body: JSON.stringify({ messages: [{ role: "user", content: prompt }], response_format: { type: "json_object" } }),
          signal,
        });
        if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}`);
        const data = (await res.json()) as { result?: { response?: unknown } };
        const raw = data.result?.response;
        return typeof raw === "string" ? parseModelJson(raw) : ModelResponseSchema.parse(raw);
      },
    },
    {
      name: `gemini:${geminiModel}`,
      isAvailable: () => Boolean(geminiKey),
      invoke: async (prompt, signal) => {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json" },
          }),
          signal,
        });
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
        const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        return parseModelJson(data.candidates?.[0]?.content?.parts?.[0]?.text ?? "");
      },
    },
  ];
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "how", "does", "what", "where",
  "when", "which", "into", "about", "como", "para", "onde", "qual", "quais", "funciona",
  "sobre", "com", "uma", "dos", "das", "por", "que",
]);

function extractKeywords(question: string): string[] {
  const tokens = question
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return [...new Set(tokens)].slice(0, 12);
}

function rankWithRipgrep(keywords: string[], files: LoadedFile[]): Map<string, number[]> | null {
  if (keywords.length === 0 || files.length === 0) return null;
  const pattern = keywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const args = ["--json", "--ignore-case", "-e", pattern, "--", ...files.map((f) => f.absPath)];
  const res = spawnSync("rg", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  if (res.error || (res.status !== 0 && res.status !== 1)) return null;

  const hits = new Map<string, number[]>();
  for (const raw of (res.stdout ?? "").split("\n")) {
    if (!raw.trim()) continue;
    try {
      const ev = JSON.parse(raw) as { type?: string; data?: { path?: { text?: string }; line_number?: number } };
      if (ev.type !== "match") continue;
      const p = ev.data?.path?.text;
      const ln = ev.data?.line_number;
      if (!p || typeof ln !== "number") continue;
      const abs = path.resolve(p);
      const list = hits.get(abs) ?? [];
      list.push(ln);
      hits.set(abs, list);
    } catch {
      continue;
    }
  }
  return hits;
}

export function deterministicFallback(question: string, files: LoadedFile[]): BulkModelOutput {
  const keywords = extractKeywords(question);
  const rgHits = rankWithRipgrep(keywords, files);
  const scored: Array<{ file: LoadedFile; score: number; hitLines: number[] }> = [];

  for (const file of files) {
    if (rgHits) {
      const hitLines = rgHits.get(file.absPath) ?? [];
      if (hitLines.length > 0) scored.push({ file, score: hitLines.length, hitLines });
      continue;
    }
    const hitLines: number[] = [];
    let score = 0;
    for (let i = 0; i < file.lines.length; i += 1) {
      const lower = file.lines[i].toLowerCase();
      let lineHits = 0;
      for (const kw of keywords) {
        if (lower.includes(kw)) lineHits += 1;
      }
      if (lineHits > 0) {
        score += lineHits;
        hitLines.push(i + 1);
      }
    }
    if (score > 0) scored.push({ file, score, hitLines });
  }

  scored.sort((a, b) => b.score - a.score || a.file.relPath.localeCompare(b.file.relPath));

  const citations: BulkCitation[] = [];
  for (const item of scored.slice(0, 6)) {
    const first = item.hitLines[0];
    const startLine = Math.max(1, first - 2);
    const endLine = Math.min(item.file.lines.length, first + 12);
    citations.push({ path: item.file.relPath, startLine, endLine });
  }

  const engine = rgHits ? "rg" : "js";
  const answer =
    citations.length > 0
      ? `[deterministic-fallback:${engine}] Nenhum modelo acessível; selecionados ${citations.length} trechos ranqueados por palavras-chave (${keywords.join(", ")}).`
      : `[deterministic-fallback:${engine}] Nenhum modelo acessível e nenhuma correspondência lexical para (${keywords.join(", ")}) nos ${files.length} arquivo(s) lidos.`;

  return { answer, citations };
}
