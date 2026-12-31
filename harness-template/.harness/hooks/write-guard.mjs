#!/usr/bin/env node
// Omni write-guard interceptor (PreToolUse). Zero deps. Fail open on parse/IO errors.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classifyPath, resolveProjectProfile } from "./project-profile.mjs";
import {
  checkLocBudget,
  countTextLines,
  evaluateDesignSystemRules,
  extractAddedLines,
} from "./write-guard-rules.mjs";

const AGY_TOOLS = new Set([
  "write_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
]);
const CLAUDE_TOOLS = new Set(["Write", "Edit", "MultiEdit"]);

export function ledgerDir(env = process.env) {
  return env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus");
}

function parseAgyRequest(payload, base) {
  const name = payload.toolCall.name;
  if (!AGY_TOOLS.has(name)) return null;
  const args = payload.toolCall.args ?? {};
  return {
    host: "antigravity",
    tool: name,
    toolCallId: payload.toolCall.id ?? "",
    conversationId: payload.conversationId ?? "",
    filePath: args.Path ?? args.TargetFile ?? "",
    args,
    base,
  };
}

function parseClaudeRequest(payload, base) {
  const name = payload.tool_name;
  if (!CLAUDE_TOOLS.has(name)) return null;
  const args = payload.tool_input ?? {};
  return {
    host: "claude",
    tool: name,
    toolCallId: payload.tool_use_id ?? "",
    conversationId: payload.session_id ?? "",
    filePath: args.file_path ?? "",
    args,
    base,
  };
}

const resolvePayloadBase = (p) => p.cwd || p.workspacePaths?.[0] || process.cwd();

export function parseWriteRequest(payload) {
  if (!payload || typeof payload !== "object") return null;
  const base = resolvePayloadBase(payload);
  if (payload.toolCall) return parseAgyRequest(payload, base);
  return payload.tool_name ? parseClaudeRequest(payload, base) : null;
}

function readExistingSafe(absPath) {
  try {
    return fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : null;
  } catch {
    return null;
  }
}

function applyReplacements(baseText, pairs, replaceAll) {
  let next = baseText;
  for (const { target, replacement } of pairs) {
    if (!target || !next.includes(target)) return null;
    next = replaceAll
      ? next.split(target).join(replacement)
      : next.replace(target, () => replacement);
  }
  return next;
}

const mapEdits = (list, tKey, rKey) =>
  Array.isArray(list)
    ? list.map((e) => ({ target: e[tKey] ?? "", replacement: e[rKey] ?? "" }))
    : [];

function collectEditFilePairs(args) {
  return Array.isArray(args.Edits)
    ? mapEdits(args.Edits, "Target", "Replacement")
    : [{ target: String(args.Target ?? ""), replacement: String(args.Replacement ?? "") }];
}

function collectAgyPairs(tool, args) {
  if (tool === "edit_file") return collectEditFilePairs(args);
  if (tool === "replace_file_content") {
    return [
      {
        target: String(args.TargetContent ?? ""),
        replacement: String(args.ReplacementContent ?? ""),
      },
    ];
  }
  return mapEdits(args.ReplacementChunks, "TargetContent", "ReplacementContent");
}

function collectClaudePairs(tool, args) {
  return tool === "Edit"
    ? [{ target: args.old_string ?? "", replacement: args.new_string ?? "" }]
    : mapEdits(args.edits, "old_string", "new_string");
}

function simulateFullWrite(req, existingContent) {
  if (req.tool === "Write") return String(req.args.content ?? "");
  const content = String(req.args.Content ?? "");
  return req.args.Append && existingContent !== null ? existingContent + content : content;
}

function simulateContent(req, existingContent) {
  if (req.tool === "write_file" || req.tool === "Write") {
    return simulateFullWrite(req, existingContent);
  }
  if (existingContent === null) return null;
  const isAgy = req.host === "antigravity";
  const pairs = isAgy
    ? collectAgyPairs(req.tool, req.args)
    : collectClaudePairs(req.tool, req.args);
  const replaceAll = isAgy ? req.tool === "edit_file" : Boolean(req.args.replace_all);
  return applyReplacements(existingContent, pairs, replaceAll);
}

export function evaluateWrite({ absPath, existingContent, nextContent, env = process.env }) {
  const info = classifyPath(absPath);
  if (!info.auditable) return { deny: false, violations: [], profile: null, info };

  const profile = resolveProjectProfile(absPath, env);
  const existingLoc = existingContent === null ? null : countTextLines(existingContent);
  const nextLoc = countTextLines(nextContent);
  const violations = [];

  const locHit = checkLocBudget({
    existingLoc,
    nextLoc,
    maxLoc: profile.maxLoc,
    isTest: info.isTest,
  });
  if (locHit) violations.push(locHit);

  const addedLines = extractAddedLines(existingContent, nextContent);
  violations.push(
    ...evaluateDesignSystemRules({
      normPath: info.normPath,
      ext: info.ext,
      isTest: info.isTest,
      existingContent,
      nextContent,
      addedLines,
      dsRules: profile.dsRules,
    }),
  );
  return { deny: violations.length > 0, violations, profile, info, existingLoc, nextLoc };
}

function formatDenyReason(absPath, result) {
  const header = `[omni write-guard] Blocked ${path.basename(absPath)} (${result.profile.id}, maxLoc=${result.profile.maxLoc}):`;
  return [header, ...result.violations.map((v) => `- [${v.id}] ${v.message}`)].join("\n");
}

function formatOutput(host, reason) {
  if (!reason) return host === "claude" ? "" : "{}";
  if (host === "claude") {
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      },
    });
  }
  return JSON.stringify({ decision: "deny", reason });
}

function recordBlockedWrite({ req, absPath, result, env }) {
  try {
    const dir = ledgerDir(env);
    fs.mkdirSync(dir, { recursive: true });
    const entry = {
      ts: new Date().toISOString(),
      conversationId: req.conversationId,
      toolCallId: req.toolCallId,
      host: req.host,
      project: result.profile.id,
      overlaySlug: result.profile.overlaySlug,
      path: absPath,
      rules: result.violations.map((v) => v.id),
      existingLoc: result.existingLoc,
      nextLoc: result.nextLoc,
      maxLoc: result.profile.maxLoc,
    };
    fs.appendFileSync(path.join(dir, "blocked-writes.jsonl"), `${JSON.stringify(entry)}\n`);
  } catch {
    /* telemetry is best-effort */
  }
}

function parseJsonPayload(rawInput) {
  try {
    return JSON.parse(rawInput || "{}");
  } catch {
    return null;
  }
}

function runGuardForRequest(req, env) {
  const absPath = path.resolve(req.base, req.filePath);
  if (!classifyPath(absPath).auditable) return "{}";
  const existingContent = readExistingSafe(absPath);
  const nextContent = simulateContent(req, existingContent);
  if (nextContent === null) return "{}";
  const result = evaluateWrite({ absPath, existingContent, nextContent, env });
  if (!result.deny) return formatOutput(req.host, "");
  recordBlockedWrite({ req, absPath, result, env });
  return formatOutput(req.host, formatDenyReason(absPath, result));
}

export function handleWriteGuard(rawInput, env = process.env) {
  if (env.OMNI_WRITE_GUARD_DISABLED === "1") return "{}";
  const req = parseWriteRequest(parseJsonPayload(rawInput));
  return req?.filePath ? runGuardForRequest(req, env) : "{}";
}

function isMain() {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === import.meta.filename;
  } catch {
    return false;
  }
}

if (isMain()) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
  });
  process.stdin.on("end", () => process.stdout.write(handleWriteGuard(raw)));
  process.stdin.on("error", () => process.stdout.write("{}"));
}
