#!/usr/bin/env node
// Omni context-budget interceptor (PreToolUse). Zero deps. Fail open by design.
// Hosts: Antigravity (read_file|view_file) and Claude Code (Read).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_MAX_LINES = 350;
const MD_MAX_LINES = 800;
const SAMPLE_BYTES = 8192;
const AGY_TOOLS = new Set(["read_file", "view_file"]);
const CLAUDE_TOOLS = new Set(["Read"]);

const isSet = (v) => v !== undefined && v !== null && v !== "";

export function maxLines(env = process.env) {
  const n = Number.parseInt(env.OMNI_CONTEXT_BUDGET_LINES ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_LINES;
}

export function ledgerDir(env = process.env) {
  return env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus");
}

export function parseRequest(payload) {
  if (!payload || typeof payload !== "object") return null;
  const base = payload.cwd || payload.workspacePaths?.[0] || process.cwd();
  if (payload.toolCall) {
    const args = payload.toolCall.args ?? {};
    return {
      host: "antigravity",
      tool: payload.toolCall.name,
      toolCallId: payload.toolCall.id ?? "",
      conversationId: payload.conversationId ?? "",
      filePath: args.Path ?? args.AbsolutePath ?? "",
      hasRange: isSet(args.StartLine) || isSet(args.EndLine),
      base,
    };
  }
  if (payload.tool_name) {
    const input = payload.tool_input ?? {};
    return {
      host: "claude",
      tool: payload.tool_name,
      toolCallId: payload.tool_use_id ?? "",
      conversationId: payload.session_id ?? "",
      filePath: input.file_path ?? "",
      hasRange: isSet(input.offset) || isSet(input.limit),
      base,
    };
  }
  return null;
}

export function countLines(absPath) {
  try {
    const buf = fs.readFileSync(absPath);
    if (buf.subarray(0, SAMPLE_BYTES).includes(0)) return null;
    let lines = 0;
    for (let i = buf.indexOf(10); i !== -1; i = buf.indexOf(10, i + 1)) lines++;
    return buf.length > 0 && buf[buf.length - 1] !== 10 ? lines + 1 : lines;
  } catch {
    return null;
  }
}

function isAllowlisted(absPath, lines) {
  const norm = absPath.split(path.sep).join("/");
  if (norm.includes("/.planning/")) return true;
  return norm.toLowerCase().endsWith(".md") && lines <= MD_MAX_LINES;
}

export function evaluate(req, env = process.env) {
  const tools = req?.host === "antigravity" ? AGY_TOOLS : CLAUDE_TOOLS;
  if (!req || !tools.has(req.tool) || req.hasRange || !req.filePath) return { deny: false };
  if (env.OMNI_CONTEXT_BUDGET_DISABLED === "1") return { deny: false };
  const absPath = path.resolve(req.base, req.filePath);
  const lines = countLines(absPath);
  const limit = maxLines(env);
  if (lines === null || lines <= limit || isAllowlisted(absPath, lines)) return { deny: false };
  const range = req.host === "antigravity" ? "StartLine/EndLine" : "offset/limit";
  const reason =
    `[omni context-budget] ${path.basename(absPath)} has ${lines} lines (> ${limit}). ` +
    `Full reads are blocked to save tokens. Use surgical_grep (alias jev_grep) to locate symbols, ` +
    `bulk_read to ask a question about the file, or pass ${range} to read only the range you need.`;
  return { deny: true, reason, lines, absPath };
}

export function formatOutput(host, result) {
  if (!result.deny) return host === "claude" ? "" : "{}";
  if (host === "claude") {
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: result.reason,
      },
    });
  }
  return JSON.stringify({ decision: "deny", reason: result.reason });
}

function recordBlocked(req, result, env) {
  try {
    const dir = ledgerDir(env);
    fs.mkdirSync(dir, { recursive: true });
    const entry = {
      ts: new Date().toISOString(),
      conversationId: req.conversationId,
      toolCallId: req.toolCallId,
      host: req.host,
      path: result.absPath,
      lines: result.lines,
    };
    fs.appendFileSync(path.join(dir, "blocked-reads.jsonl"), `${JSON.stringify(entry)}\n`);
  } catch { /* telemetry is best-effort */ }
}

export function handle(rawInput, env = process.env) {
  let payload;
  try { payload = JSON.parse(rawInput || "{}"); } catch { return "{}"; }
  const req = parseRequest(payload);
  if (!req) return "{}";
  const result = evaluate(req, env);
  if (result.deny) recordBlocked(req, result, env);
  return formatOutput(req.host, result);
}

function isMain() {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch { return false; }
}

if (isMain()) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { process.stdout.write(handle(raw)); });
  process.stdin.on("error", () => { process.stdout.write("{}"); });
}
