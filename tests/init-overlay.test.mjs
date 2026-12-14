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

test("omni init --mode in-repo is idempotent and generates OKF v0.3 knowledge/README.md", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-init-inrepo-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "# Existing AGENTS\n");
    fs.mkdirSync(path.join(tmpDir, ".planning"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".planning/STATE.md"), "# Existing STATE\n");

    const res = spawnSync(
      process.execPath,
      [OMNI_BIN, "init", tmpDir, "--mode", "in-repo", "--project", "demo-inrepo", "--skip-doctor"],
      { encoding: "utf8" }
    );
    assert.equal(res.status, 0, res.stderr || res.stdout);

    assert.equal(fs.readFileSync(path.join(tmpDir, "AGENTS.md"), "utf8"), "# Existing AGENTS\n");
    assert.equal(
      fs.readFileSync(path.join(tmpDir, ".planning/STATE.md"), "utf8"),
      "# Existing STATE\n"
    );

    const cfg = JSON.parse(
      fs.readFileSync(path.join(tmpDir, ".harness/omni.config.json"), "utf8")
    );
    assert.equal(cfg.project, "demo-inrepo");
    assert.equal(cfg.mode, "in-repo");

    const knowledgeReadme = fs.readFileSync(path.join(tmpDir, "knowledge/README.md"), "utf8");
    assert.match(knowledgeReadme, /okf_version:\s*"0\.3"/);
    assert.match(knowledgeReadme, /status:\s*stable/);
    assert.match(knowledgeReadme, /okf_type:\s*Guide/);

    const receiptPath = path.join(tmpDir, ".harness/reports/verification-receipt.json");
    const valRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", tmpDir, "--strict", "--receipt", receiptPath],
      { encoding: "utf8" }
    );
    assert.equal(valRes.status, 0, valRes.stderr || valRes.stdout);
    const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
    assert.equal(receipt.status, "pass");
    assert.equal(receipt.exitCode, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("omni init --mode overlay creates shadow overlay without touching targetDir and omni validate --overlay emits receipt", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omni-overlay-test-"));
  const tmpHome = path.join(tmpRoot, "home");
  const targetDir = path.join(tmpRoot, "target");
  fs.mkdirSync(tmpHome, { recursive: true });
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "ok.ts"), "export const x: number = 1;\n");

  try {
    const env = { ...process.env, HOME: tmpHome };
    const initRes = spawnSync(
      process.execPath,
      [
        OMNI_BIN,
        "init",
        targetDir,
        "--mode",
        "overlay",
        "--project",
        "smoke-slug",
        "--skip-doctor",
      ],
      { encoding: "utf8", env }
    );
    assert.equal(initRes.status, 0, initRes.stderr || initRes.stdout);

    // Target directory must remain completely untouched
    assert.deepEqual(fs.readdirSync(targetDir), ["ok.ts"]);

    const overlayDir = path.join(tmpHome, ".argus/overlays/smoke-slug");
    assert.ok(fs.existsSync(path.join(overlayDir, "overlay.json")));
    assert.ok(fs.existsSync(path.join(overlayDir, "AGENTS.md")));
    assert.ok(fs.existsSync(path.join(overlayDir, "oxlint.override.json")));
    assert.ok(fs.existsSync(path.join(overlayDir, "ast-grep-rules")));
    assert.ok(fs.existsSync(path.join(overlayDir, "reports")));

    const valRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", targetDir, "--overlay", "smoke-slug"],
      { encoding: "utf8", env }
    );
    assert.equal(valRes.status, 0, valRes.stderr || valRes.stdout);

    const receiptPath = path.join(overlayDir, "reports/verification-receipt.json");
    assert.ok(fs.existsSync(receiptPath));
    const receipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
    assert.equal(receipt.schemaVersion, "1.0.0");
    assert.equal(receipt.mode, "overlay");
    assert.equal(receipt.overlayDir, overlayDir);
    assert.ok(fs.existsSync(path.join(overlayDir, `reports/${receipt.gitHeadSha}.json`)));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
