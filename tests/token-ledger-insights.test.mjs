import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const LEDGER_HOOK = path.join(ROOT_DIR, "harness-template/.harness/hooks/token-ledger.mjs");
const OMNI_BIN = path.join(ROOT_DIR, "bin/omni.js");

test("token-ledger Stop hook records estTokens and blockedReads, and fails open on missing transcript", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-ledger-test-"));
  const ledgerDir = path.join(tmp, "argus");
  fs.mkdirSync(ledgerDir, { recursive: true });
  const transcript = path.join(tmp, "transcript.jsonl");
  fs.writeFileSync(transcript, "a".repeat(4000)); // 1000 est tokens

  fs.writeFileSync(
    path.join(ledgerDir, "blocked-reads.jsonl"),
    [
      JSON.stringify({ conversationId: "conv-alpha", path: "/x/a.ts", lines: 500 }),
      JSON.stringify({ conversationId: "conv-alpha", path: "/x/b.ts", lines: 700 }),
      JSON.stringify({ conversationId: "conv-other", path: "/x/c.ts", lines: 400 }),
    ].join("\n") + "\n"
  );

  try {
    const res = spawnSync(process.execPath, [LEDGER_HOOK], {
      input: JSON.stringify({
        conversationId: "conv-alpha",
        workspacePaths: ["/Users/dev/Desktop/Projetos/Painel Familiar"],
        transcriptPath: transcript,
      }),
      encoding: "utf8",
      env: { ...process.env, OMNI_LEDGER_DIR: ledgerDir },
    });
    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), {});

    const lines = fs
      .readFileSync(path.join(ledgerDir, "token-ledger.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].conversationId, "conv-alpha");
    assert.equal(lines[0].project, "painel-familiar");
    assert.equal(lines[0].estTokens, 1000);
    assert.equal(lines[0].blockedReads, 2);

    // Fail-open with missing transcript & malformed stdin
    const resMissing = spawnSync(process.execPath, [LEDGER_HOOK], {
      input: JSON.stringify({ conversationId: "conv-missing", transcriptPath: "/no/such/file" }),
      encoding: "utf8",
      env: { ...process.env, OMNI_LEDGER_DIR: ledgerDir },
    });
    assert.equal(resMissing.status, 0);
    assert.deepEqual(JSON.parse(resMissing.stdout), {});

    const resBad = spawnSync(process.execPath, [LEDGER_HOOK], {
      input: "<<<broken>>>",
      encoding: "utf8",
      env: { ...process.env, OMNI_LEDGER_DIR: ledgerDir },
    });
    assert.equal(resBad.status, 0);
    assert.deepEqual(JSON.parse(resBad.stdout), {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("omni insights aggregates per-project totals, deduplicates multi-turn sessions, and filters --week", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-insights-test-"));
  const ledgerPath = path.join(tmp, "token-ledger.jsonl");
  const now = Date.now();
  const recentTs = new Date(now - 2 * 3600_000).toISOString();
  const oldTs = new Date(now - 20 * 86_400_000).toISOString();

  const rows = [
    { ts: recentTs, conversationId: "s1", project: "acutis", estTokens: 5000, blockedReads: 1 },
    { ts: recentTs, conversationId: "s1", project: "acutis", estTokens: 12000, blockedReads: 3 },
    { ts: recentTs, conversationId: "s2", project: "qompyl", estTokens: 8000, blockedReads: 2 },
    { ts: oldTs, conversationId: "s-old", project: "acutis", estTokens: 99000, blockedReads: 9 },
  ];
  fs.writeFileSync(ledgerPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

  try {
    const weekJson = spawnSync(
      process.execPath,
      [OMNI_BIN, "insights", "--week", "--json", "--ledger", ledgerPath],
      { encoding: "utf8" }
    );
    assert.equal(weekJson.status, 0, weekJson.stderr);
    const data = JSON.parse(weekJson.stdout);
    assert.equal(data.windowDays, 7);
    assert.equal(data.totalSessions, 2);
    assert.equal(data.totalEstTokens, 20000);
    assert.equal(data.totalBlockedReads, 5);
    assert.equal(data.byProject[0].project, "acutis");
    assert.equal(data.byProject[0].estTokens, 12000);
    assert.equal(data.topSessions[0].conversationId, "s1");

    const textOut = spawnSync(
      process.execPath,
      [OMNI_BIN, "insights", "--ledger", ledgerPath],
      { encoding: "utf8" }
    );
    assert.equal(textOut.status, 0);
    assert.match(textOut.stdout, /Omni Token Insights \(all time\)/);
    assert.match(textOut.stdout, /acutis:/);
    assert.match(textOut.stdout, /qompyl:/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
