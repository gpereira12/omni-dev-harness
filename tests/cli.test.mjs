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

test("omni doctor --stack js,py,go --json succeeds when toolchain is present", () => {
  const res = spawnSync(process.execPath, [OMNI_BIN, "doctor", "--stack", "js,py,go", "--json"], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  const data = JSON.parse(res.stdout);
  assert.equal(data.ok, true);
  assert.deepEqual(data.missing, []);
});

test("omni doctor --stack js exits 1 when PATH has no toolchain", () => {
  const res = spawnSync(process.execPath, [OMNI_BIN, "doctor", "--stack", "js", "--json"], {
    encoding: "utf8",
    env: { ...process.env, PATH: "/usr/bin:/bin" },
  });
  assert.equal(res.status, 1);
  const data = JSON.parse(res.stdout);
  assert.equal(data.ok, false);
  assert.ok(data.missing.includes("oxlint"));
});

test("omni validate --strict --receipt emits schema 1.0.0 receipt", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-test-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "bad.ts"), "export const x: any = 1;\n");
    const receiptPath = path.join(tmpDir, "receipt.json");
    const res = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", tmpDir, "--strict", "--receipt", receiptPath],
      { encoding: "utf8" }
    );
    assert.equal(res.status, 1);
    const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
    assert.equal(receipt.schemaVersion, "1.0.0");
    assert.equal(receipt.strict, true);
    assert.equal(receipt.exitCode, 1);
    assert.equal(receipt.status, "fail");
    assert.match(receipt.gitHeadSha, /^[0-9a-f]{40}$/);
    assert.ok(receipt.gates.some((g) => g.status === "fail"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
