import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const OMNI_BIN = path.join(ROOT_DIR, "bin/omni.js");

test("omni scan detects stacks, bloated AGENTS.md, files over 250 LOC, and stays read-only", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-scan-test-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "package.json"), JSON.stringify({ name: "demo" }));
    fs.writeFileSync(path.join(tmpDir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "x".repeat(13000));
    fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "src/big.ts"), "export const a = 1;\n".repeat(260));
    fs.writeFileSync(path.join(tmpDir, "src/app.py"), "print('ok')\n");

    const beforeEntries = fs.readdirSync(tmpDir).sort();
    const res = spawnSync(process.execPath, [OMNI_BIN, "scan", tmpDir, "--json"], {
      encoding: "utf8",
    });

    assert.equal(res.status, 0, res.stderr || res.stdout);
    const data = JSON.parse(res.stdout);

    assert.equal(data.readOnly, true);
    assert.equal(data.targetDir, path.resolve(tmpDir));
    assert.deepEqual(data.stacks, ["js", "py"]);
    assert.deepEqual(data.packageManagers, ["pnpm"]);
    assert.equal(data.hasHarness, false);
    assert.equal(data.hasPlanning, false);
    assert.equal(data.hasCi, false);
    assert.equal(data.agentsMdBytes, 13000);
    assert.equal(data.agentsMdBloated, true);
    assert.equal(data.filesOverBudget.length, 1);
    assert.equal(data.filesOverBudget[0].file, path.join("src", "big.ts"));
    assert.equal(data.filesOverBudget[0].lines, 260);
    assert.equal(data.recommendedMode, "overlay");
    assert.ok(data.applicableValidators.includes("oxlint"));
    assert.ok(data.applicableValidators.includes("ruff"));

    const afterEntries = fs.readdirSync(tmpDir).sort();
    assert.deepEqual(afterEntries, beforeEntries);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("omni scan fails cleanly on non-existent directory", () => {
  const missingDir = path.join(os.tmpdir(), "omni-scan-missing-dir-xyz");
  const res = spawnSync(process.execPath, [OMNI_BIN, "scan", missingDir, "--json"], {
    encoding: "utf8",
  });
  assert.equal(res.status, 1);
});
