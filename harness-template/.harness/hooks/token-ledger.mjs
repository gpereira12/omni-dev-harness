#!/usr/bin/env node
// Omni token-ledger Stop hook. Zero deps. Always fails open.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function ledgerDir(env = process.env) {
  return env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus");
}

export function slugifyProject(workspace) {
  if (!workspace || typeof workspace !== "string") return "unknown";
  const base = path.basename(workspace.replaceAll(/[\\/]+$/gu, ""));
  const slug = base
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return slug || "unknown";
}

export function estimateTranscriptTokens(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== "string") return 0;
  try {
    return Math.ceil(fs.readFileSync(transcriptPath, "utf8").length / 4);
  } catch {
    return 0;
  }
}

function matchesEventLine(line, conversationId, predicate) {
  try {
    const obj = JSON.parse(line);
    if (obj.conversationId !== conversationId) return false;
    return predicate ? Boolean(predicate(obj)) : true;
  } catch {
    return false;
  }
}

export function countConversationEvents(conversationId, dir, filename, predicate = null) {
  if (!conversationId) return 0;
  try {
    const raw = fs.readFileSync(path.join(dir, filename), "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim() && matchesEventLine(line, conversationId, predicate)).length;
  } catch {
    return 0;
  }
}

export function countBlockedReads(conversationId, dir) {
  return countConversationEvents(conversationId, dir, "blocked-reads.jsonl");
}

const firstString = (...vals) =>
  String(vals.find((v) => v !== undefined && v !== null && v !== "") ?? "");

function extractSessionMeta(payload) {
  return {
    conversationId: firstString(payload.conversationId, payload.session_id),
    workspace: firstString(payload.workspacePaths?.[0], payload.cwd),
    transcriptPath: firstString(payload.transcriptPath, payload.transcript_path),
  };
}

export function buildLedgerEntry(payload, env = process.env) {
  if (!payload || typeof payload !== "object") return null;
  const meta = extractSessionMeta(payload);
  const dir = ledgerDir(env);
  return {
    ts: new Date().toISOString(),
    conversationId: meta.conversationId,
    workspace: meta.workspace,
    project: slugifyProject(meta.workspace),
    estTokens: estimateTranscriptTokens(meta.transcriptPath),
    blockedReads: countBlockedReads(meta.conversationId, dir),
    blockedWrites: countConversationEvents(meta.conversationId, dir, "blocked-writes.jsonl"),
    autoHeals: countConversationEvents(
      meta.conversationId,
      dir,
      "guardrail-events.jsonl",
      (e) => e.continuationTriggered === true,
    ),
  };
}

export function recordStop(rawInput, env = process.env) {
  try {
    const entry = buildLedgerEntry(JSON.parse(rawInput || "{}"), env);
    if (!entry) return "{}";
    const dir = ledgerDir(env);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "token-ledger.jsonl"), `${JSON.stringify(entry)}\n`);
  } catch {
    /* fail open: never block agent Stop */
  }
  return "{}";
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
  process.stdin.on("data", (c) => {
    raw += c;
  });
  process.stdin.on("end", () => process.stdout.write(recordStop(raw)));
  process.stdin.on("error", () => process.stdout.write("{}"));
}
