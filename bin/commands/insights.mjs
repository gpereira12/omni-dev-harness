import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_LEDGER = () =>
  path.join(process.env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus"), "token-ledger.jsonl");

export function parseInsightsArgs(args = []) {
  let days = 0;
  let json = false;
  let ledgerPath = DEFAULT_LEDGER();

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--week") {
      days = 7;
    } else if (arg === "--days" && args[i + 1]) {
      days = Number.parseInt(args[++i], 10) || 0;
    } else if (arg.startsWith("--days=")) {
      days = Number.parseInt(arg.slice("--days=".length), 10) || 0;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--ledger" && args[i + 1]) {
      ledgerPath = args[++i];
    } else if (arg.startsWith("--ledger=")) {
      ledgerPath = arg.slice("--ledger=".length);
    }
  }
  return { days, json, ledgerPath };
}

export function readLedgerEntries(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return [];
  const raw = fs.readFileSync(ledgerPath, "utf8");
  const entries = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === "object") entries.push(obj);
    } catch { /* skip corrupt lines */ }
  }
  return entries;
}

export function summarizeLedger(entries, { days = 0, nowMs = Date.now() } = {}) {
  const cutoff = days > 0 ? nowMs - days * 86_400_000 : 0;
  const sessions = new Map();

  for (let idx = 0; idx < entries.length; idx++) {
    const e = entries[idx];
    const tsMs = Date.parse(e.ts || "");
    if (cutoff > 0 && (!Number.isFinite(tsMs) || tsMs < cutoff)) continue;
    const key = e.conversationId ? String(e.conversationId) : `anon-${idx}`;
    const prev = sessions.get(key);
    const estTokens = Number(e.estTokens) || 0;
    const blockedReads = Number(e.blockedReads) || 0;
    const project = String(e.project || "unknown");
    if (!prev) {
      sessions.set(key, { conversationId: key, project, estTokens, blockedReads, ts: e.ts || "" });
    } else {
      prev.estTokens = Math.max(prev.estTokens, estTokens);
      prev.blockedReads = Math.max(prev.blockedReads, blockedReads);
      if (e.ts && e.ts > prev.ts) prev.ts = e.ts;
    }
  }

  const byProjectMap = new Map();
  let totalEstTokens = 0;
  let totalBlockedReads = 0;
  for (const s of sessions.values()) {
    totalEstTokens += s.estTokens;
    totalBlockedReads += s.blockedReads;
    const agg = byProjectMap.get(s.project) || { project: s.project, sessions: 0, estTokens: 0, blockedReads: 0 };
    agg.sessions += 1;
    agg.estTokens += s.estTokens;
    agg.blockedReads += s.blockedReads;
    byProjectMap.set(s.project, agg);
  }

  const byProject = [...byProjectMap.values()].sort((a, b) => b.estTokens - a.estTokens);
  const topSessions = [...sessions.values()].sort((a, b) => b.estTokens - a.estTokens).slice(0, 10);

  return {
    windowDays: days || null,
    totalSessions: sessions.size,
    totalEstTokens,
    totalBlockedReads,
    byProject,
    topSessions,
  };
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
}

export function formatInsightsText(summary) {
  const scope = summary.windowDays ? `last ${summary.windowDays}d` : "all time";
  const lines = [
    `Omni Token Insights (${scope})`,
    `Sessions: ${summary.totalSessions} | Est. Tokens: ${fmtNum(summary.totalEstTokens)} | Blocked Full Reads: ${summary.totalBlockedReads}`,
  ];
  if (summary.totalSessions === 0) {
    lines.push("No ledger entries found.");
    return lines.join("\n");
  }
  lines.push("", "By Project:");
  for (const p of summary.byProject) {
    lines.push(
      `  - ${p.project}: ${fmtNum(p.estTokens)} tokens (${p.sessions} sessions, ${p.blockedReads} blocked reads)`
    );
  }
  lines.push("", "Top Sessions:");
  for (const s of summary.topSessions.slice(0, 5)) {
    const idShort = s.conversationId.slice(0, 12);
    lines.push(`  - [${s.project}] ${idShort}: ${fmtNum(s.estTokens)} tokens (${s.blockedReads} blocked)`);
  }
  return lines.join("\n");
}

export function runInsights(args = []) {
  if (args.includes("-h") || args.includes("--help")) {
    console.log("Usage: omni insights [--week] [--days N] [--json] [--ledger <path>]");
    return 0;
  }
  const opts = parseInsightsArgs(args);
  const entries = readLedgerEntries(opts.ledgerPath);
  const summary = summarizeLedger(entries, { days: opts.days });
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(formatInsightsText(summary));
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runInsights(process.argv.slice(2)));
}
