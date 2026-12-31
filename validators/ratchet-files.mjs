#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const VALID_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".vue",
  ".css",
  ".scss",
  ".njk",
  ".php",
  ".py",
  ".go",
  ".cs",
]);
const EXCLUDED_SEGMENTS = [
  "/node_modules/",
  "/dist/",
  "/build/",
  "/vendor/",
  "/.git/",
  "/.next/",
  "/coverage/",
  "/mcp_dev/",
  "/.harness/",
];

const FLAG_KEY_MAP = {
  "--target": "target",
  "--base": "base",
  "--max-loc": "maxLocRaw",
};

function parseArgs(argv) {
  const raw = { target: ".", base: "HEAD", maxLocRaw: "250" };
  for (let i = 0; i < argv.length; i++) {
    const key = FLAG_KEY_MAP[argv[i]];
    if (key && argv[i + 1]) {
      raw[key] = argv[++i];
    }
  }
  const parsedMax = Math.trunc(Number(raw.maxLocRaw));
  return {
    target: path.resolve(process.cwd(), raw.target),
    base: raw.base,
    maxLoc: Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 250,
  };
}

function countLines(text) {
  if (!text) return 0;
  const parts = text.split("\n");
  return text.endsWith("\n") ? parts.length - 1 : parts.length;
}

function runGitLines(target, args) {
  const res = spawnSync("git", ["-C", target, ...args], { encoding: "utf8", stdio: "pipe" });
  if (res.status !== 0) return [];
  return (res.stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function isIncludedSource(relPath) {
  const normalized = `/${relPath.replaceAll("\\", "/")}`;
  if (!VALID_EXTS.has(path.extname(relPath))) return false;
  return !EXCLUDED_SEGMENTS.some((seg) => normalized.includes(seg));
}

function getBaseLoc(target, base, relPath) {
  const gitRel = relPath.replaceAll("\\", "/");
  const res = spawnSync("git", ["-C", target, "show", `${base}:${gitRel}`], {
    encoding: "utf8",
    stdio: "pipe",
  });
  if (res.status !== 0) return null;
  return countLines(res.stdout || "");
}

function classifyViolation({ relPath, baseLoc, currentLoc, maxLoc }) {
  if (baseLoc === null) {
    return currentLoc > maxLoc
      ? { file: relPath, reason: "added_exceeds_budget", baseLoc: null, currentLoc, maxLoc }
      : null;
  }
  if (baseLoc <= maxLoc && currentLoc > maxLoc) {
    return { file: relPath, reason: "crossed_budget_ceiling", baseLoc, currentLoc, maxLoc };
  }
  if (baseLoc > maxLoc && currentLoc > baseLoc) {
    return { file: relPath, reason: "legacy_loc_regressed", baseLoc, currentLoc, maxLoc };
  }
  return null;
}

function evaluateFileRatchet({ target, base, hasBase, maxLoc, relPath }) {
  const absPath = path.join(target, relPath);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null;

  const currentLoc = countLines(fs.readFileSync(absPath, "utf8"));
  const baseLoc = hasBase ? getBaseLoc(target, base, relPath) : null;
  const violation = classifyViolation({ relPath, baseLoc, currentLoc, maxLoc });
  return { absPath, violation };
}

function collectRatchetReport({ target, base, maxLoc }) {
  const inGit = spawnSync("git", ["-C", target, "rev-parse", "--is-inside-work-tree"], {
    encoding: "utf8",
    stdio: "pipe",
  });
  if (inGit.status !== 0) {
    return { changedFiles: [], relFiles: [], violations: [] };
  }

  const hasBase =
    spawnSync("git", ["-C", target, "rev-parse", "--verify", base], {
      encoding: "utf8",
      stdio: "pipe",
    }).status === 0;

  const rawFiles = new Set([
    ...(hasBase ? runGitLines(target, ["diff", "--name-only", "--diff-filter=ACMR", base]) : []),
    ...runGitLines(target, ["diff", "--name-only", "--cached", "--diff-filter=ACMR"]),
    ...runGitLines(target, ["ls-files", "--others", "--exclude-standard"]),
  ]);

  const relFiles = [...rawFiles].filter((f) => isIncludedSource(f)).toSorted();
  const changedFiles = [];
  const violations = [];

  for (const relPath of relFiles) {
    const entry = evaluateFileRatchet({ target, base, hasBase, maxLoc, relPath });
    if (!entry) continue;
    changedFiles.push(entry.absPath);
    if (entry.violation) violations.push(entry.violation);
  }

  return { changedFiles, relFiles, violations };
}

const opts = parseArgs(process.argv.slice(2));
const report = collectRatchetReport(opts);
process.stdout.write(`${JSON.stringify(report)}\n`);
