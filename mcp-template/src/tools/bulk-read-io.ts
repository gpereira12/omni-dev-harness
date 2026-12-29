import fs from "fs";
import path from "path";
import { BulkCitation, LoadedFile } from "./bulk-read-providers.js";

const MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_INPUT_CHARS = 24_000;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".stryker-tmp"]);
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|sql|prisma|go|py|cs|vue|yml|yaml|sh)$/;

export interface VerifiedCitation {
  file: LoadedFile;
  startLine: number;
  endLine: number;
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function collectFilesFromTarget(target: string, out: Set<string>): void {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (stat.size <= MAX_FILE_BYTES) out.add(path.resolve(target));
    return;
  }
  if (!stat.isDirectory()) return;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(target, entry.name);
    if (entry.isDirectory()) {
      collectFilesFromTarget(full, out);
    } else if (entry.isFile() && CODE_EXT.test(entry.name) && fs.statSync(full).size <= MAX_FILE_BYTES) {
      out.add(path.resolve(full));
    }
  }
}

export function loadTargetFiles(paths: string[] | undefined, glob: string | undefined, cwd: string): LoadedFile[] {
  const absSet = new Set<string>();
  for (const p of paths ?? []) collectFilesFromTarget(path.resolve(cwd, p), absSet);
  if (glob) {
    for (const match of fs.globSync(glob, { cwd })) collectFilesFromTarget(path.resolve(cwd, match), absSet);
  }
  const files: LoadedFile[] = [];
  for (const absPath of [...absSet].sort()) {
    const content = fs.readFileSync(absPath, "utf8");
    if (content.includes("\0")) continue;
    const relPath = path.relative(cwd, absPath) || path.basename(absPath);
    files.push({ relPath, absPath, lines: content.split("\n"), chars: content.length });
  }
  return files;
}

function rankFilesForPrompt(question: string, files: LoadedFile[]): LoadedFile[] {
  const keywords = question
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length >= 3);
  if (keywords.length === 0) return files;
  return [...files].sort((a, b) => {
    const score = (f: LoadedFile): number => {
      const hay = `${f.relPath}\n${f.lines.join("\n")}`.toLowerCase();
      return keywords.reduce((acc, kw) => acc + (hay.includes(kw) ? 1 : 0), 0);
    };
    return score(b) - score(a) || a.relPath.localeCompare(b.relPath);
  });
}

export function buildBulkPrompt(question: string, files: LoadedFile[]): string {
  const maxInputChars = Number(process.env.OMNI_BULK_MAX_INPUT_CHARS || DEFAULT_MAX_INPUT_CHARS);
  const ordered = files.reduce((s, f) => s + f.chars, 0) > maxInputChars ? rankFilesForPrompt(question, files) : files;
  const chunks: string[] = [];
  let usedChars = 0;
  for (const file of ordered) {
    const numbered = file.lines.map((l, idx) => `${idx + 1}: ${l}`).join("\n");
    const block = `=== FILE: ${file.relPath} ===\n${numbered}\n`;
    if (usedChars + block.length > maxInputChars) {
      const remaining = maxInputChars - usedChars;
      if (remaining > 500) chunks.push(`${block.slice(0, remaining)}\n... [truncated]`);
      break;
    }
    chunks.push(block);
    usedChars += block.length;
  }
  return [
    "You are a code-reading assistant. Answer concisely using ONLY the provided files.",
    'Return strict JSON: {"answer":"...","citations":[{"path":"relative/path","startLine":1,"endLine":10}]}',
    "Cite exact paths from === FILE: ... === headers and valid 1-based line ranges. Keep ranges tight.",
    `Question: ${question}`,
    "Files:",
    chunks.join("\n"),
  ].join("\n\n");
}

function buildFileLookup(files: LoadedFile[]): Map<string, LoadedFile> {
  const map = new Map<string, LoadedFile>();
  const baseCounts = new Map<string, number>();
  for (const f of files) {
    const normRel = f.relPath.replace(/\\/g, "/");
    map.set(normRel, f);
    map.set(f.absPath, f);
    const base = path.basename(normRel);
    baseCounts.set(base, (baseCounts.get(base) ?? 0) + 1);
  }
  for (const f of files) {
    const base = path.basename(f.relPath);
    if (baseCounts.get(base) === 1 && !map.has(base)) map.set(base, f);
  }
  return map;
}

export function verifyCitations(
  rawCitations: BulkCitation[],
  files: LoadedFile[]
): { verified: VerifiedCitation[]; dropped: number } {
  const lookup = buildFileLookup(files);
  const verified: VerifiedCitation[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const c of rawCitations) {
    const key = c.path.replace(/\\/g, "/").replace(/^\.\//, "");
    const file = lookup.get(key) ?? lookup.get(c.path);
    const valid =
      file !== undefined &&
      Number.isInteger(c.startLine) &&
      Number.isInteger(c.endLine) &&
      c.startLine >= 1 &&
      c.startLine <= c.endLine &&
      c.endLine <= file.lines.length;
    if (!valid || !file) {
      dropped += 1;
      continue;
    }
    const dedupeKey = `${file.relPath}:${c.startLine}-${c.endLine}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    verified.push({ file, startLine: c.startLine, endLine: c.endLine });
  }
  return { verified, dropped };
}

export function formatBoundedXml(
  answer: string,
  verified: VerifiedCitation[],
  maxTokens: number
): { xml: string; emittedCitations: number } {
  const maxChars = maxTokens * 4;
  const cleanAnswer = answer.replace(/<\/answer>/gi, "[/answer]").trim();
  const maxAnswerChars = Math.max(80, Math.floor(maxChars * 0.4));
  const boundedAnswer =
    cleanAnswer.length > maxAnswerChars ? `${cleanAnswer.slice(0, maxAnswerChars - 3)}...` : cleanAnswer;
  const answerXml = `<answer>${boundedAnswer}</answer>`;

  const blocks: string[] = [];
  let usedChars = answerXml.length + 2;

  for (const item of verified) {
    const attrPath = escapeXmlAttr(item.file.relPath);
    const overhead = `<file path="${attrPath}" lines="L${item.startLine}-L${item.endLine}">\n\n</file>`.length + 2;
    const budget = maxChars - usedChars - overhead;
    if (budget < 40) break;

    const slice = item.file.lines.slice(item.startLine - 1, item.endLine);
    const kept: string[] = [];
    let bodyLen = 0;
    for (const line of slice) {
      const safeLine = line.replace(/<\/file>/gi, "[/file]");
      const addLen = safeLine.length + (kept.length > 0 ? 1 : 0);
      if (bodyLen + addLen > budget) break;
      kept.push(safeLine);
      bodyLen += addLen;
    }
    if (kept.length === 0) break;

    const actualEnd = item.startLine + kept.length - 1;
    const block = `<file path="${attrPath}" lines="L${item.startLine}-L${actualEnd}">\n${kept.join("\n")}\n</file>`;
    blocks.push(block);
    usedChars += block.length + 2;
  }

  const xml = blocks.length > 0 ? `${blocks.join("\n\n")}\n\n${answerXml}` : answerXml;
  return { xml, emittedCitations: blocks.length };
}
