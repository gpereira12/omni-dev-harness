import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOOK_PATH = path.resolve(__dirname, "../harness-template/.harness/hooks/context-budget.mjs");

function makeLines(n) {
  return Array.from({ length: n }, (_, i) => `export const line${i + 1} = ${i + 1};`).join("\n") + "\n";
}

function runHook(payload, env = {}) {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  return spawnSync(process.execPath, [HOOK_PATH], {
    input,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

test("Antigravity PreToolUse: allows small file, denies 600-line full read, allows ranged read", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-cb-agy-"));
  const ledgerDir = path.join(tmp, "ledger");
  const smallFile = path.join(tmp, "small.ts");
  const bigFile = path.join(tmp, "big.ts");
  fs.writeFileSync(smallFile, makeLines(120));
  fs.writeFileSync(bigFile, makeLines(600));

  try {
    const allowSmall = runHook(
      {
        conversationId: "conv-1",
        cwd: tmp,
        toolCall: { id: "tc-1", name: "read_file", args: { Path: smallFile } },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(allowSmall.status, 0);
    assert.deepEqual(JSON.parse(allowSmall.stdout), {});

    const denyBig = runHook(
      {
        conversationId: "conv-1",
        cwd: tmp,
        toolCall: { id: "tc-2", name: "read_file", args: { Path: bigFile } },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(denyBig.status, 0);
    const denyOut = JSON.parse(denyBig.stdout);
    assert.equal(denyOut.decision, "deny");
    assert.match(denyOut.reason, /600 lines/);
    assert.match(denyOut.reason, /surgical_grep/);
    assert.match(denyOut.reason, /bulk_read/);
    assert.match(denyOut.reason, /StartLine\/EndLine/);

    const blockedLog = fs.readFileSync(path.join(ledgerDir, "blocked-reads.jsonl"), "utf8").trim().split("\n");
    assert.equal(blockedLog.length, 1);
    assert.equal(JSON.parse(blockedLog[0]).conversationId, "conv-1");

    const allowRange = runHook(
      {
        conversationId: "conv-1",
        cwd: tmp,
        toolCall: {
          id: "tc-3",
          name: "view_file",
          args: { AbsolutePath: bigFile, StartLine: 1, EndLine: 50 },
        },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(allowRange.status, 0);
    assert.deepEqual(JSON.parse(allowRange.stdout), {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Claude Code PreToolUse: denies large Read without range and allows offset/limit or non-Read", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-cb-claude-"));
  const ledgerDir = path.join(tmp, "ledger");
  const bigFile = path.join(tmp, "big.py");
  fs.writeFileSync(bigFile, makeLines(500));

  try {
    const deny = runHook(
      {
        session_id: "sess-claude-1",
        cwd: tmp,
        tool_name: "Read",
        tool_use_id: "tu-1",
        tool_input: { file_path: bigFile },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(deny.status, 0);
    const out = JSON.parse(deny.stdout);
    assert.equal(out.hookSpecificOutput.hookEventName, "PreToolUse");
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /offset\/limit/);

    const allowWithLimit = runHook(
      {
        session_id: "sess-claude-1",
        cwd: tmp,
        tool_name: "Read",
        tool_input: { file_path: bigFile, offset: 10, limit: 40 },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(allowWithLimit.status, 0);
    assert.equal(allowWithLimit.stdout, "");

    const allowBash = runHook(
      {
        session_id: "sess-claude-1",
        cwd: tmp,
        tool_name: "Bash",
        tool_input: { command: "ls" },
      },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(allowBash.status, 0);
    assert.equal(allowBash.stdout, "");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Allowlist (.planning/**, *.md <= 800), custom threshold, and fail-open on missing/invalid input", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-cb-allow-"));
  const ledgerDir = path.join(tmp, "ledger");
  fs.mkdirSync(path.join(tmp, ".planning/specs"), { recursive: true });
  const planningDoc = path.join(tmp, ".planning/specs/SPEC-999.md");
  const medMd = path.join(tmp, "README.md");
  const hugeMd = path.join(tmp, "HUGE.md");
  const mediumCode = path.join(tmp, "med.ts");
  fs.writeFileSync(planningDoc, makeLines(950));
  fs.writeFileSync(medMd, makeLines(600));
  fs.writeFileSync(hugeMd, makeLines(900));
  fs.writeFileSync(mediumCode, makeLines(200));

  try {
    for (const file of [planningDoc, medMd, path.join(tmp, "does-not-exist.ts")]) {
      const res = runHook(
        { cwd: tmp, toolCall: { name: "read_file", args: { Path: file } } },
        { OMNI_LEDGER_DIR: ledgerDir }
      );
      assert.equal(res.status, 0);
      assert.deepEqual(JSON.parse(res.stdout), {});
    }

    const denyHugeMd = runHook(
      { cwd: tmp, toolCall: { name: "read_file", args: { Path: hugeMd } } },
      { OMNI_LEDGER_DIR: ledgerDir }
    );
    assert.equal(JSON.parse(denyHugeMd.stdout).decision, "deny");

    const denyCustomLimit = runHook(
      { cwd: tmp, toolCall: { name: "read_file", args: { Path: mediumCode } } },
      { OMNI_LEDGER_DIR: ledgerDir, OMNI_CONTEXT_BUDGET_LINES: "150" }
    );
    assert.equal(JSON.parse(denyCustomLimit.stdout).decision, "deny");

    const corruptStdin = runHook("{not valid json", { OMNI_LEDGER_DIR: ledgerDir });
    assert.equal(corruptStdin.status, 0);
    assert.deepEqual(JSON.parse(corruptStdin.stdout), {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
