#!/usr/bin/env node
// Omni turn-verifier (PostToolUse tracker + Stop scoped verifier & receipt emitter). Zero deps.
import fs from "node:fs";
import path from "node:path";
import { classifyPath, overlayBaseDir, resolveProjectProfile } from "./project-profile.mjs";
import { runAstGrepGate, runConcordiaGate, runWriteGuardGate } from "./stop-verify-gates.mjs";
import { ledgerDir, parseWriteRequest } from "./write-guard.mjs";

const MAX_STOP_LINES = 10;

const safeConvId = (raw) => String(raw || "default").replaceAll(/[^a-zA-Z0-9._-]/gu, "_");
const sessionEditsPath = (convId, env) =>
  path.join(ledgerDir(env), "session-edits", `${safeConvId(convId)}.json`);

function readJsonSafe(filePath, fallback) {
  try {
    return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, "utf8")) : fallback;
  } catch {
    return fallback;
  }
}

function removeFileSafe(filePath) {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    /* ignore cleanup failure */
  }
}

function recordEditedPath(req, env) {
  const absPath = path.resolve(req.base, req.filePath);
  if (!classifyPath(absPath).auditable) return;
  const stateFile = sessionEditsPath(req.conversationId, env);
  const items = new Set([...readJsonSafe(stateFile, []), absPath]);
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify([...items], null, 2), "utf8");
}

export function handlePostTool(rawInput, env = process.env) {
  try {
    const payload = JSON.parse(rawInput || "{}");
    if (payload.error) return "{}";
    const req = parseWriteRequest(payload);
    if (req?.filePath) recordEditedPath(req, env);
  } catch {
    /* fail open: never break PostToolUse */
  }
  return "{}";
}

function groupByProfile(files, env) {
  const groups = new Map();
  for (const f of files) {
    const profile = resolveProjectProfile(f, env);
    const prev = groups.get(profile.id) || { profile, files: [] };
    prev.files.push(f);
    groups.set(profile.id, prev);
  }
  return [...groups.values()];
}

function writeReceipt({ profile, conversationId, files, gates, status, env }) {
  if (!profile.overlaySlug) return;
  const ovDir = path.join(overlayBaseDir(env), profile.overlaySlug);
  if (!fs.existsSync(ovDir)) return;
  const reportsDir = path.join(ovDir, "reports");
  fs.mkdirSync(reportsDir, { recursive: true });
  const receipt = {
    schemaVersion: "1.0.0",
    slug: profile.overlaySlug,
    mode: "turn-stop-hook",
    conversationId,
    status,
    checkedFiles: files,
    gates: gates.map((g) => ({ id: g.id, status: g.status, findingsCount: g.findings.length })),
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(reportsDir, "verification-receipt.json"),
    `${JSON.stringify(receipt, null, 2)}\n`,
  );
}

function appendEvent(entry, env) {
  try {
    const dir = ledgerDir(env);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "guardrail-events.jsonl"), `${JSON.stringify(entry)}\n`);
  } catch {
    /* telemetry is best-effort */
  }
}

function evaluateGroup({ group, convId, continuationActive, env }) {
  const gates = [
    runWriteGuardGate(group.files, env),
    runAstGrepGate({ files: group.files, overlaySlug: group.profile.overlaySlug, env }),
  ];
  const ccGate = runConcordiaGate(group.profile, group.files, env);
  if (ccGate) gates.push(ccGate);

  const findings = gates.flatMap((g) => g.findings);
  const status = findings.length === 0 ? "pass" : "fail";
  const disabled = env.OMNI_STOP_VERIFY_DISABLED === "1";
  writeReceipt({
    profile: group.profile,
    conversationId: convId,
    files: group.files,
    gates,
    status,
    env,
  });
  appendEvent(
    {
      ts: new Date().toISOString(),
      conversationId: convId,
      project: group.profile.id,
      overlaySlug: group.profile.overlaySlug,
      status,
      violationCount: findings.length,
      continuationTriggered: status === "fail" && !continuationActive && !disabled,
    },
    env,
  );
  return findings;
}

function buildStopResponse(payload, findings) {
  const isClaude = Boolean(payload.session_id && !payload.conversationId);
  const summary = findings.slice(0, MAX_STOP_LINES).join("\n");
  const reason = `[omni turn-verifier] Violations detected in files edited this turn:\n${summary}\nRefactor/fix these issues now before concluding.`;
  return JSON.stringify({ decision: isClaude ? "block" : "continue", reason });
}

function loadEditedFiles(convId, env) {
  const stateFile = sessionEditsPath(convId, env);
  const edited = readJsonSafe(stateFile, []).filter(
    (f) => fs.existsSync(f) && classifyPath(f).auditable,
  );
  removeFileSafe(stateFile);
  return edited;
}

const isNormalStop = (p) => !p.terminationReason || p.terminationReason === "NO_TOOL_CALL";
const resolveConvId = (p) => String(p.conversationId ?? p.session_id ?? "default");
const shouldContinue = (findings, cont, env) =>
  findings.length > 0 && !cont && env.OMNI_STOP_VERIFY_DISABLED !== "1";

function runStopTurn(payload, env) {
  if (!isNormalStop(payload)) return "{}";
  const convId = resolveConvId(payload);
  const edited = loadEditedFiles(convId, env);
  if (edited.length === 0) return "{}";

  const continuationActive = Boolean(payload.continuationActive || payload.stop_hook_active);
  const findings = groupByProfile(edited, env).flatMap((group) =>
    evaluateGroup({ group, convId, continuationActive, env }),
  );
  return shouldContinue(findings, continuationActive, env)
    ? buildStopResponse(payload, findings)
    : "{}";
}

export function handleStop(rawInput, env = process.env) {
  try {
    return runStopTurn(JSON.parse(rawInput || "{}"), env);
  } catch {
    return "{}";
  }
}

function isMain() {
  try {
    return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === import.meta.filename;
  } catch {
    return false;
  }
}

if (isMain()) {
  const isPost = process.argv.includes("--post-tool");
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
  });
  process.stdin.on("end", () =>
    process.stdout.write(isPost ? handlePostTool(raw) : handleStop(raw)),
  );
  process.stdin.on("error", () => process.stdout.write("{}"));
}
