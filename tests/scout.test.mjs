import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const OMNI_BIN = path.join(ROOT_DIR, "bin/omni.js");

function git(cwd, args, envExtra = {}) {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...envExtra },
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return res;
}

function initTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-scout-test-"));
  git(dir, ["init"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Omni Test"]);
  return dir;
}

function daysAgoIso(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

test("omni scout detects cold oversized file committed 5 days ago", () => {
  const dir = initTempGitRepo();
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src/legacy.ts"), "export const x = 1;\n".repeat(270));
    git(dir, ["add", "src/legacy.ts"]);
    const fiveDaysAgo = daysAgoIso(5);
    git(dir, ["commit", "-m", "old commit"], {
      GIT_AUTHOR_DATE: fiveDaysAgo,
      GIT_COMMITTER_DATE: fiveDaysAgo,
    });

    const res = spawnSync(
      process.execPath,
      [OMNI_BIN, "scout", dir, "--cold-hours", "72", "--json"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const data = JSON.parse(res.stdout);
    assert.equal(data.schemaVersion, "1.0.0");
    assert.equal(data.actionable, true);
    assert.equal(data.totalColdCandidates, 1);
    assert.equal(data.candidates.length, 1);
    assert.deepEqual(data.candidates[0], {
      file: "src/legacy.ts",
      loc: 270,
      maxLoc: 250,
      excessLoc: 20,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("omni scout excludes recently committed oversized file under --cold-hours 72", () => {
  const dir = initTempGitRepo();
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src/recent.ts"), "export const y = 2;\n".repeat(270));
    git(dir, ["add", "src/recent.ts"]);
    git(dir, ["commit", "-m", "recent commit"]);

    const res = spawnSync(
      process.execPath,
      [OMNI_BIN, "scout", dir, "--cold-hours", "72", "--json"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const data = JSON.parse(res.stdout);
    assert.equal(data.actionable, false);
    assert.deepEqual(data.candidates, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("omni scout excludes dirty modified file even if committed 5 days ago", () => {
  const dir = initTempGitRepo();
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const targetFile = path.join(dir, "src/dirty.ts");
    fs.writeFileSync(targetFile, "export const z = 3;\n".repeat(270));
    git(dir, ["add", "src/dirty.ts"]);
    const fiveDaysAgo = daysAgoIso(5);
    git(dir, ["commit", "-m", "old commit"], {
      GIT_AUTHOR_DATE: fiveDaysAgo,
      GIT_COMMITTER_DATE: fiveDaysAgo,
    });

    fs.appendFileSync(targetFile, "export const extra = 4;\n");

    const res = spawnSync(
      process.execPath,
      [OMNI_BIN, "scout", dir, "--cold-hours", "72", "--json"],
      { encoding: "utf8" },
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);
    const data = JSON.parse(res.stdout);
    assert.equal(data.actionable, false);
    assert.deepEqual(data.candidates, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("omni scout exits 1 for non-git directory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-scout-nongit-"));
  try {
    const res = spawnSync(process.execPath, [OMNI_BIN, "scout", dir, "--json"], {
      encoding: "utf8",
    });
    assert.equal(res.status, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
