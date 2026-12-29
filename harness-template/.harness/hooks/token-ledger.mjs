#!/usr/bin/env node
// Omni token-ledger Stop hook. Zero deps. Always fails open.
// Estimates session tokens (chars / 4) from transcriptPath and appends to ~/.argus/token-ledger.jsonl.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function ledgerDir(env = process.env) {
  return env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus");
}

export function slugifyProject(workspace) {
  if (!workspace || typeof workspace !== "string") return "unknown";
  const base = path.basename(workspace.replace(/[\\/]+$/, ""));
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "unknown";
}

export function estimateTranscriptTokens(transcriptPath) {
  if (!transcriptPath || typeof transcriptPath !== "string") return 0;
  try {
    const content = fs.readFileSync(transcriptPath, "utf8");
    return Math.ceil(content.length / 4);
  } catch {
    return 0;
  }
}

export function countBlockedReads(conversationId, dir) {
  if (!conversationId) return 0;
  const blockedFile = path.join(dir, "blocked-reads.jsonl");
  try {
    const raw = fs.readFileSync(blockedFile, "utf8");
    let count = 0;
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        if (JSON.parse(line).conversationId === conversationId) count++;
      } catch { /* ignore malformed lines */ }
    }
    return count;
  } catch {
    return 0;
  }
}

export function buildLedgerEntry(payload, env = process.env) {
  if (!payload || typeof payload !== "object") return null;
  const conversationId = String(payload.conversationId ?? payload.session_id ?? "");
  const workspace = String(payload.workspacePaths?.[0] ?? payload.cwd ?? "");
  const transcriptPath = String(payload.transcriptPath ?? payload.transcript_path ?? "");
  const dir = ledgerDir(env);
  const estTokens = estimateTranscriptTokens(transcriptPath);
  const blockedReads = countBlockedReads(conversationId, dir);
  return {
    ts: new Date().toISOString(),
    conversationId,
    workspace,
    project: slugifyProject(workspace),
    estTokens,
    blockedReads,
  };
}

export function recordStop(rawInput, env = process.env) {
  try {
    const payload = JSON.parse(rawInput || "{}");
    const entry = buildLedgerEntry(payload, env);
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
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch { return false; }
}

if (isMain()) {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; });
  process.stdin.on("end", () => { process.stdout.write(recordStop(raw)); });
  process.stdin.on("error", () => { process.stdout.write("{}"); });
}
