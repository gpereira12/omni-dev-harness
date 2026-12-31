import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ALLOWED_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".vue", ".php", ".py", ".go"]);
const EXCLUDED_PATH_RE =
  /\/(node_modules|dist|build|vendor|\.next|coverage|mcp_dev|\.harness|__tests__|mocks|fixtures)\//u;
const TEST_FILE_RE = /\.(test|spec)\.[^/]+$/iu;
const NUMERIC_FLAGS = { "--cold-hours": "coldHours", "--max-loc": "maxLoc", "--limit": "limit" };

function applyNumericFlag(opts, flag, rawVal) {
  const key = NUMERIC_FLAGS[flag];
  if (!key || rawVal === undefined) return false;
  const parsed = Number(rawVal);
  if (Number.isFinite(parsed) && parsed >= 0) opts[key] = parsed;
  return true;
}

function parseScoutArgs(argv) {
  const opts = { targetDir: process.cwd(), coldHours: 72, maxLoc: 250, limit: 5, json: false };
  let hasTarget = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (NUMERIC_FLAGS[arg]) {
      if (applyNumericFlag(opts, arg, argv[i + 1])) i++;
      continue;
    }
    if (!arg.startsWith("-") && !hasTarget) {
      opts.targetDir = path.resolve(process.cwd(), arg);
      hasTarget = true;
    }
  }
  return opts;
}

function runGit(targetDir, gitArgs) {
  return spawnSync("git", ["-C", targetDir, "-c", "core.quotePath=false", ...gitArgs], {
    encoding: "utf8",
  });
}

function addLines(set, text) {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) set.add(trimmed);
  }
}

function isGitWorktree(targetDir) {
  if (!fs.existsSync(targetDir)) return false;
  const res = runGit(targetDir, ["rev-parse", "--is-inside-work-tree"]);
  return res.status === 0 && res.stdout.trim() === "true";
}

function isTrackedCandidatePath(relPath) {
  const ext = path.extname(relPath).toLowerCase();
  if (!ALLOWED_EXTS.has(ext) || TEST_FILE_RE.test(relPath)) return false;
  return !EXCLUDED_PATH_RE.test(`/${relPath}`);
}

function collectDirtyFiles(targetDir, excluded) {
  const res = runGit(targetDir, ["status", "--porcelain"]);
  if (res.status !== 0) return;
  for (const line of res.stdout.split("\n")) {
    if (line.length < 4) continue;
    const entry = line.slice(3).trim();
    if (!entry.includes(" -> ")) {
      excluded.add(entry);
      continue;
    }
    for (const part of entry.split(" -> ")) excluded.add(part.trim());
  }
}

function collectRecentFiles(targetDir, coldHours, excluded) {
  if (coldHours <= 0) return;
  const res = runGit(targetDir, [
    "log",
    `--since=${coldHours} hours ago`,
    "--name-only",
    "--pretty=format:",
  ]);
  if (res.status === 0) addLines(excluded, res.stdout);
}

function collectActiveBranchFiles(targetDir, excluded) {
  const refs = runGit(targetDir, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/remotes/origin/feat*",
    "refs/remotes/origin/fix*",
  ]);
  if (refs.status !== 0) return;
  for (const branch of refs.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const diff = runGit(targetDir, ["diff", "--name-only", `HEAD...${branch}`]);
    if (diff.status === 0) addLines(excluded, diff.stdout);
  }
}

function countNewlines(filePath) {
  if (!fs.existsSync(filePath)) return 0;
  let count = 0;
  for (const byte of fs.readFileSync(filePath)) {
    if (byte === 10) count++;
  }
  return count;
}

function compareCandidates(a, b) {
  if (b.excessLoc !== a.excessLoc) return b.excessLoc - a.excessLoc;
  return a.file.localeCompare(b.file);
}

function printHumanSummary(report) {
  if (!report.actionable) {
    process.stdout.write(
      `[omni scout] No cold candidates > ${report.maxLoc} LOC (coldHours=${report.coldHours}).\n`,
    );
    return;
  }
  process.stdout.write(
    `[omni scout] ${report.candidates.length}/${report.totalColdCandidates} cold candidates > ${report.maxLoc} LOC (coldHours=${report.coldHours}):\n`,
  );
  for (const c of report.candidates) {
    process.stdout.write(`  - ${c.file} (${c.loc} LOC, +${c.excessLoc})\n`);
  }
}

export function runScout(argv = []) {
  const opts = parseScoutArgs(argv);
  if (!isGitWorktree(opts.targetDir)) {
    process.stderr.write(`[omni scout] Not a git worktree: ${opts.targetDir}\n`);
    return 1;
  }
  const lsRes = runGit(opts.targetDir, ["ls-files"]);
  if (lsRes.status !== 0) {
    process.stderr.write(`[omni scout] Failed to list tracked files in ${opts.targetDir}\n`);
    return 1;
  }
  const excluded = new Set();
  collectDirtyFiles(opts.targetDir, excluded);
  collectRecentFiles(opts.targetDir, opts.coldHours, excluded);
  collectActiveBranchFiles(opts.targetDir, excluded);

  const tracked = lsRes.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((f) => f && isTrackedCandidatePath(f) && !excluded.has(f));

  const oversized = [];
  for (const file of tracked) {
    const loc = countNewlines(path.join(opts.targetDir, file));
    if (loc > opts.maxLoc) {
      oversized.push({ file, loc, maxLoc: opts.maxLoc, excessLoc: loc - opts.maxLoc });
    }
  }
  const candidates = oversized.toSorted(compareCandidates).slice(0, opts.limit);
  const report = {
    schemaVersion: "1.0.0",
    targetDir: opts.targetDir,
    coldHours: opts.coldHours,
    maxLoc: opts.maxLoc,
    actionable: candidates.length > 0,
    totalColdCandidates: oversized.length,
    candidates,
  };
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  }
  printHumanSummary(report);
  return 0;
}
