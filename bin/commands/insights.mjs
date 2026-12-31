import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_LEDGER = () =>
  path.join(process.env.OMNI_LEDGER_DIR || path.join(os.homedir(), ".argus"), "token-ledger.jsonl");

const BOOL_FLAGS = {
  "--week": (o) => {
    o.days = 7;
  },
  "--json": (o) => {
    o.json = true;
  },
};
const VAL_FLAGS = {
  "--days": (o, v) => {
    o.days = Number.parseInt(v, 10) || 0;
  },
  "--ledger": (o, v) => {
    o.ledgerPath = v;
  },
};

function parseFlag(args, index, opts) {
  const arg = args[index];
  if (BOOL_FLAGS[arg]) {
    BOOL_FLAGS[arg](opts);
    return index;
  }
  if (VAL_FLAGS[arg] && args[index + 1]) {
    VAL_FLAGS[arg](opts, args[index + 1]);
    return index + 1;
  }
  const eq = arg.indexOf("=");
  const key = eq === -1 ? "" : arg.slice(0, eq);
  if (VAL_FLAGS[key]) VAL_FLAGS[key](opts, arg.slice(eq + 1));
  return index;
}

export function parseInsightsArgs(args = []) {
  const opts = { days: 0, json: false, ledgerPath: DEFAULT_LEDGER() };
  for (let i = 0; i < args.length; i++) i = parseFlag(args, i, opts);
  return opts;
}

export function readLedgerEntries(ledgerPath) {
  if (!fs.existsSync(ledgerPath)) return [];
  const entries = [];
  for (const line of fs.readFileSync(ledgerPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === "object") entries.push(obj);
    } catch {
      /* skip corrupt lines */
    }
  }
  return entries;
}

const inWindow = (ts, cutoff) => {
  if (cutoff <= 0) return true;
  const tsMs = Date.parse(ts || "");
  return Number.isFinite(tsMs) && tsMs >= cutoff;
};

const toCount = (v) => Number(v) || 0;

const normalizeEntry = (entry, idx) => ({
  conversationId: entry.conversationId ? String(entry.conversationId) : `anon-${idx}`,
  project: String(entry.project || "unknown"),
  estTokens: toCount(entry.estTokens),
  blockedReads: toCount(entry.blockedReads),
  blockedWrites: toCount(entry.blockedWrites),
  autoHeals: toCount(entry.autoHeals),
  ts: String(entry.ts || ""),
});

function mergeSession(sessions, entry, idx) {
  const norm = normalizeEntry(entry, idx);
  const prev = sessions.get(norm.conversationId);
  if (!prev) {
    sessions.set(norm.conversationId, norm);
    return;
  }
  prev.estTokens = Math.max(prev.estTokens, norm.estTokens);
  prev.blockedReads = Math.max(prev.blockedReads, norm.blockedReads);
  prev.blockedWrites = Math.max(prev.blockedWrites, norm.blockedWrites);
  prev.autoHeals = Math.max(prev.autoHeals, norm.autoHeals);
  if (norm.ts && norm.ts > prev.ts) prev.ts = norm.ts;
}

function mergeFallbackBlockedWrites(sessions, ledgerPath, cutoff) {
  const fallbackFile = path.join(path.dirname(ledgerPath), "blocked-writes.jsonl");
  const counts = new Map();
  for (const e of readLedgerEntries(fallbackFile)) {
    if (!inWindow(e.ts, cutoff) || !e.conversationId) continue;
    const key = String(e.conversationId);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let extra = 0;
  for (const [key, count] of counts) {
    const existing = sessions.get(key);
    if (existing) existing.blockedWrites = Math.max(existing.blockedWrites, count);
    else extra += count;
  }
  return extra;
}

function aggregateTotals(sessions, extraWrites) {
  const byProjectMap = new Map();
  const totals = { estTokens: 0, blockedReads: 0, blockedWrites: extraWrites, autoHeals: 0 };
  for (const s of sessions.values()) {
    totals.estTokens += s.estTokens;
    totals.blockedReads += s.blockedReads;
    totals.blockedWrites += s.blockedWrites;
    totals.autoHeals += s.autoHeals;
    const agg = byProjectMap.get(s.project) || {
      project: s.project,
      sessions: 0,
      estTokens: 0,
      blockedReads: 0,
      blockedWrites: 0,
      autoHeals: 0,
    };
    agg.sessions += 1;
    agg.estTokens += s.estTokens;
    agg.blockedReads += s.blockedReads;
    agg.blockedWrites += s.blockedWrites;
    agg.autoHeals += s.autoHeals;
    byProjectMap.set(s.project, agg);
  }
  return {
    totals,
    byProject: [...byProjectMap.values()].toSorted((a, b) => b.estTokens - a.estTokens),
  };
}

export function summarizeLedger(entries, opts = {}) {
  const days = opts.days || 0;
  const cutoff = days > 0 ? (opts.nowMs ?? Date.now()) - days * 86_400_000 : 0;
  const sessions = new Map();
  entries.forEach((e, idx) => {
    if (inWindow(e.ts, cutoff)) mergeSession(sessions, e, idx);
  });
  const extraWrites = opts.ledgerPath
    ? mergeFallbackBlockedWrites(sessions, opts.ledgerPath, cutoff)
    : 0;
  const { totals, byProject } = aggregateTotals(sessions, extraWrites);
  return {
    windowDays: days || null,
    totalSessions: sessions.size,
    totalEstTokens: totals.estTokens,
    totalBlockedReads: totals.blockedReads,
    totalBlockedWrites: totals.blockedWrites,
    totalAutoHeals: totals.autoHeals,
    byProject,
    topSessions: [...sessions.values()].toSorted((a, b) => b.estTokens - a.estTokens).slice(0, 10),
  };
}

const fmtNum = (n) => Number(n || 0).toLocaleString("en-US");

export function formatInsightsText(summary) {
  const scope = summary.windowDays ? `last ${summary.windowDays}d` : "all time";
  const lines = [
    `Omni Token Insights (${scope})`,
    `Sessions: ${summary.totalSessions} | Est. Tokens: ${fmtNum(summary.totalEstTokens)} | Blocked Full Reads: ${summary.totalBlockedReads} | Blocked Writes (LOC/DS): ${summary.totalBlockedWrites} | Auto-Heals: ${summary.totalAutoHeals}`,
  ];
  if (summary.totalSessions === 0) return [...lines, "No ledger entries found."].join("\n");
  lines.push("", "By Project:");
  for (const p of summary.byProject) {
    lines.push(
      `  - ${p.project}: ${fmtNum(p.estTokens)} tokens (${p.sessions} sessions, ${p.blockedReads} blocked reads, ${p.blockedWrites} blocked writes)`,
    );
  }
  lines.push("", "Top Sessions:");
  for (const s of summary.topSessions.slice(0, 5)) {
    lines.push(
      `  - [${s.project}] ${s.conversationId.slice(0, 12)}: ${fmtNum(s.estTokens)} tokens (${s.blockedReads} blocked reads, ${s.blockedWrites} blocked writes)`,
    );
  }
  return lines.join("\n");
}

export function runInsights(args = []) {
  if (args.includes("-h") || args.includes("--help")) {
    process.stdout.write("Usage: omni insights [--week] [--days N] [--json] [--ledger <path>]\n");
    return 0;
  }
  const opts = parseInsightsArgs(args);
  const summary = summarizeLedger(readLedgerEntries(opts.ledgerPath), {
    days: opts.days,
    ledgerPath: opts.ledgerPath,
  });
  const out = opts.json ? JSON.stringify(summary, null, 2) : formatInsightsText(summary);
  process.stdout.write(`${out}\n`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runInsights(process.argv.slice(2)));
}
