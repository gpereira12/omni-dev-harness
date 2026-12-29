import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { MCPToolDefinition } from "./dev-tools.js";

const MAX_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_RESULTS = 10;
const DEFAULT_CONTEXT_LINES = 2;
const DEFAULT_MAX_BYTES = 12_000;
const HARD_MAX_BYTES = 48_000;
const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".stryker-tmp", ".next"]);
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|sql|prisma|go|py|cs|vue|yml|yaml|sh)$/;

export const SurgicalGrepInputSchema = z.object({
  query: z.string().trim().min(1, "query é obrigatória"),
  targetDir: z.string().trim().min(1).optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
  contextLines: z.number().int().min(0).max(8).optional(),
  maxBytes: z.number().int().min(512).max(HARD_MAX_BYTES).optional(),
  regex: z.boolean().optional(),
});

export type SurgicalGrepInput = z.infer<typeof SurgicalGrepInputSchema>;
export interface SurgicalGrepDeps {
  spawn?: typeof spawnSync;
  cwd?: string;
}

interface FileMatchGroup {
  relPath: string;
  absPath: string;
  hitLines: Set<number>;
  contextLines: Map<number, string>;
  totalLines: number;
}

interface RgJsonLine {
  type?: string;
  data?: { path?: { text?: string }; line_number?: number; lines?: { text?: string } };
}

function collectWithRipgrep(
  root: string,
  cwd: string,
  input: SurgicalGrepInput,
  spawnFn: typeof spawnSync
): Map<string, FileMatchGroup> | null {
  const ctx = input.contextLines ?? DEFAULT_CONTEXT_LINES;
  const rgArgs = ["--json", "--no-heading", "--line-number", "--ignore-case", "--max-filesize", "512K", "--context", String(ctx)];
  for (const dir of IGNORED_DIRS) rgArgs.push("--glob", `!${dir}/**`);
  if (!input.regex) rgArgs.push("--fixed-strings");
  rgArgs.push("--", input.query, root);

  const res = spawnFn("rg", rgArgs, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (res.error || (res.status !== 0 && res.status !== 1)) return null;

  const groups = new Map<string, FileMatchGroup>();
  const stdout = typeof res.stdout === "string" ? res.stdout : "";
  for (const rawLine of stdout.split("\n")) {
    if (!rawLine.trim()) continue;
    let parsed: RgJsonLine;
    try {
      parsed = JSON.parse(rawLine) as RgJsonLine;
    } catch {
      continue;
    }
    if (parsed.type !== "match" && parsed.type !== "context") continue;
    const filePath = parsed.data?.path?.text;
    const lineNum = parsed.data?.line_number;
    const lineText = parsed.data?.lines?.text;
    if (!filePath || typeof lineNum !== "number" || typeof lineText !== "string") continue;

    const absPath = path.resolve(filePath);
    const relPath = path.relative(cwd, absPath) || path.basename(absPath);
    let group = groups.get(absPath);
    if (!group) {
      group = { relPath, absPath, hitLines: new Set(), contextLines: new Map(), totalLines: 0 };
      groups.set(absPath, group);
    }
    if (parsed.type === "match") group.hitLines.add(lineNum);
    group.contextLines.set(lineNum, lineText.replace(/\r?\n$/, ""));
  }

  for (const group of groups.values()) {
    try {
      group.totalLines = fs.readFileSync(group.absPath, "utf8").split("\n").length;
    } catch {
      group.totalLines = Math.max(1, group.contextLines.size);
    }
  }
  return groups;
}

function collectWithPureJs(root: string, cwd: string, input: SurgicalGrepInput): Map<string, FileMatchGroup> {
  const ctx = input.contextLines ?? DEFAULT_CONTEXT_LINES;
  const matcher: (line: string) => boolean = input.regex
    ? ((re) => (line: string) => re.test(line))(new RegExp(input.query, "i"))
    : ((needle) => (line: string) => line.toLowerCase().includes(needle))(input.query.toLowerCase());
  const groups = new Map<string, FileMatchGroup>();

  const visitFile = (absPath: string): void => {
    if (fs.statSync(absPath).size > MAX_FILE_BYTES) return;
    const lines = fs.readFileSync(absPath, "utf8").split("\n");
    const hitLines = new Set<number>();
    for (let i = 0; i < lines.length; i += 1) {
      if (matcher(lines[i])) hitLines.add(i + 1);
    }
    if (hitLines.size === 0) return;

    const contextLines = new Map<number, string>();
    for (const hit of hitLines) {
      for (let ln = Math.max(1, hit - ctx); ln <= Math.min(lines.length, hit + ctx); ln += 1) {
        contextLines.set(ln, lines[ln - 1]);
      }
    }
    const relPath = path.relative(cwd, absPath) || path.basename(absPath);
    groups.set(absPath, { relPath, absPath, hitLines, contextLines, totalLines: lines.length });
  };

  const walk = (dir: string): void => {
    if (fs.statSync(dir).isFile()) {
      visitFile(dir);
      return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && CODE_EXT.test(entry.name)) visitFile(full);
    }
  };
  walk(root);
  return groups;
}

function renderGroupHunks(group: FileMatchGroup): string {
  const sortedLines = [...group.contextLines.keys()].sort((a, b) => a - b);
  const hunks: string[] = [];
  let buf: string[] = [];
  let hunkStart = -1;
  let prev = -1;

  const flush = (): void => {
    if (buf.length === 0) return;
    hunks.push(`📌 ${group.relPath}#L${hunkStart}-L${prev} (${group.hitLines.size} hits)\n\`\`\`\n${buf.join("\n")}\n\`\`\``);
    buf = [];
  };

  for (const ln of sortedLines) {
    if (prev !== -1 && ln > prev + 1) {
      flush();
      hunkStart = ln;
    }
    if (hunkStart === -1) hunkStart = ln;
    buf.push(`${group.hitLines.has(ln) ? ">" : " "}${ln}: ${group.contextLines.get(ln) ?? ""}`);
    prev = ln;
  }
  flush();
  return hunks.join("\n\n");
}

export function runSurgicalGrep(rawArgs: unknown, deps: SurgicalGrepDeps = {}): string {
  const parsed = SurgicalGrepInputSchema.safeParse(rawArgs);
  if (!parsed.success) return `Erro de validação: ${parsed.error.issues.map((i) => i.message).join("; ")}`;

  const input = parsed.data;
  const cwd = deps.cwd ?? process.cwd();
  const root = path.resolve(cwd, input.targetDir ?? "src");
  if (!fs.existsSync(root)) return `Diretório '${root}' não encontrado.`;

  const rgGroups = collectWithRipgrep(root, cwd, input, deps.spawn ?? spawnSync);
  const engine = rgGroups ? "rg" : "js-fallback";
  const groups = rgGroups ?? collectWithPureJs(root, cwd, input);
  if (groups.size === 0) {
    return `🔍 [SURGICAL-GREP:${engine}] Nada encontrado para '${input.query}' em '${path.relative(cwd, root) || "."}'.`;
  }

  const ranked = [...groups.values()].sort((a, b) => {
    const densityDiff = b.hitLines.size / Math.max(1, b.totalLines) - a.hitLines.size / Math.max(1, a.totalLines);
    if (b.hitLines.size !== a.hitLines.size) return b.hitLines.size - a.hitLines.size;
    return densityDiff !== 0 ? densityDiff : a.relPath.localeCompare(b.relPath);
  });

  const maxResults = input.maxResults ?? DEFAULT_MAX_RESULTS;
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_BYTES;
  const snippets: string[] = [];
  let usedBytes = 0;
  let truncated = false;

  for (const group of ranked.slice(0, maxResults)) {
    const rendered = renderGroupHunks(group);
    const blockBytes = Buffer.byteLength(rendered, "utf8");
    if (snippets.length > 0 && usedBytes + blockBytes > maxBytes) {
      truncated = true;
      break;
    }
    const capped = blockBytes > maxBytes ? `${rendered.slice(0, maxBytes)}\n... [truncated]` : rendered;
    snippets.push(capped);
    usedBytes += Buffer.byteLength(capped, "utf8");
  }

  const totalHits = ranked.reduce((acc, g) => acc + g.hitLines.size, 0);
  const footer = truncated ? `\n\n⚠️ Output truncado no limite de ${maxBytes} bytes.` : "";
  return `🔍 [SURGICAL-GREP:${engine}] ${totalHits} hit(s) em ${ranked.length} arquivo(s) (exibindo ${snippets.length}):\n\n${snippets.join("\n\n")}${footer}`;
}

export function createSurgicalGrepTool(name: string, description: string): MCPToolDefinition {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Termo, símbolo ou padrão (ex: 'tenant_id', 'OrderRepository')." },
        targetDir: { type: "string", description: "Diretório ou arquivo alvo (default: 'src')." },
        maxResults: { type: "number", description: "Máximo de arquivos ranqueados retornados (default: 10, max: 50)." },
        contextLines: { type: "number", description: "Linhas de contexto antes/depois (default: 2, max: 8)." },
        maxBytes: { type: "number", description: "Limite máximo em bytes da resposta (default: 12000, max: 48000)." },
        regex: { type: "boolean", description: "Interpretar query como regex (default: false)." },
      },
      required: ["query"],
    },
    handler: async (args: unknown) => ({ content: [{ type: "text" as const, text: runSurgicalGrep(args) }] }),
  };
}
