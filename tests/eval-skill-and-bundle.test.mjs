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

test("omni eval-skill returns SHIP, DROP_ZERO_LIFT, and DROP_REGRESSION accurately", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-eval-"));
  try {
    const suitePath = path.join(tmpDir, "suite.json");
    const basePath = path.join(tmpDir, "base.json");
    const shipCandPath = path.join(tmpDir, "cand-ship.json");
    const zeroCandPath = path.join(tmpDir, "cand-zero.json");
    const regCandPath = path.join(tmpDir, "cand-reg.json");
    const receiptPath = path.join(tmpDir, "eval-receipt.json");

    fs.writeFileSync(
      suitePath,
      JSON.stringify({
        cases: [
          { id: "c1", expectedBlock: true, weight: 1 },
          { id: "c2", expectedBlock: false, weight: 1 },
          { id: "c3", expectedBlock: true, weight: 1 },
        ],
      }),
    );
    fs.writeFileSync(
      basePath,
      JSON.stringify({
        results: [
          { id: "c1", blocked: true },
          { id: "c2", blocked: false },
          { id: "c3", blocked: false },
        ],
      }),
    );
    fs.writeFileSync(
      shipCandPath,
      JSON.stringify({
        results: [
          { id: "c1", blocked: true },
          { id: "c2", blocked: false },
          { id: "c3", blocked: true },
        ],
      }),
    );
    fs.writeFileSync(zeroCandPath, fs.readFileSync(basePath, "utf8"));
    fs.writeFileSync(
      regCandPath,
      JSON.stringify({
        results: [
          { id: "c1", blocked: false },
          { id: "c2", blocked: false },
          { id: "c3", blocked: true },
        ],
      }),
    );

    const shipRes = spawnSync(
      process.execPath,
      [
        OMNI_BIN,
        "eval-skill",
        "--suite",
        suitePath,
        "--baseline",
        basePath,
        "--candidate",
        shipCandPath,
        "--receipt",
        receiptPath,
        "--json",
      ],
      { encoding: "utf8" },
    );
    assert.equal(shipRes.status, 0, shipRes.stderr);
    const shipData = JSON.parse(shipRes.stdout);
    assert.equal(shipData.verdict, "SHIP");
    assert.ok(shipData.lift > 0);
    assert.equal(shipData.regressions, 0);
    assert.ok(fs.existsSync(receiptPath));

    const zeroRes = spawnSync(
      process.execPath,
      [
        OMNI_BIN,
        "eval-skill",
        "--suite",
        suitePath,
        "--baseline",
        basePath,
        "--candidate",
        zeroCandPath,
        "--json",
      ],
      { encoding: "utf8" },
    );
    assert.equal(zeroRes.status, 1);
    assert.equal(JSON.parse(zeroRes.stdout).verdict, "DROP_ZERO_LIFT");

    const regRes = spawnSync(
      process.execPath,
      [
        OMNI_BIN,
        "eval-skill",
        "--suite",
        suitePath,
        "--baseline",
        basePath,
        "--candidate",
        regCandPath,
        "--json",
      ],
      { encoding: "utf8" },
    );
    assert.equal(regRes.status, 1);
    const regData = JSON.parse(regRes.stdout);
    assert.equal(regData.verdict, "DROP_REGRESSION");
    assert.equal(regData.regressions, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("omni overlay provisions 3 elemental skills and export/import round-trips with SHA-256 verification", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omni-bundle-"));
  const homeA = path.join(tmpRoot, "homeA");
  const homeB = path.join(tmpRoot, "homeB");
  const repoA = path.join(tmpRoot, "teclat-a");
  const repoB = path.join(tmpRoot, "teclat-b");
  const bundlePath = path.join(tmpRoot, "teclat.omni-overlay.json");

  fs.mkdirSync(homeA, { recursive: true });
  fs.mkdirSync(homeB, { recursive: true });
  fs.mkdirSync(repoA, { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });
  fs.writeFileSync(path.join(repoA, "app.ts"), "export const a: number = 1;\n");
  fs.writeFileSync(path.join(repoB, "app.ts"), "export const b: number = 2;\n");

  try {
    const initRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "overlay", "init", repoA, "--project", "teclat"],
      { encoding: "utf8", env: { ...process.env, HOME: homeA } },
    );
    assert.equal(initRes.status, 0, initRes.stderr);

    const overlayA = path.join(homeA, ".argus/overlays/teclat");
    for (const skill of ["design-principles", "project-goals", "empirical-research"]) {
      assert.ok(fs.existsSync(path.join(overlayA, "skills", skill, "SKILL.md")));
    }

    const customRule =
      "id: custom-teclat-rule\nlanguage: TypeScript\nseverity: error\nmessage: custom\nrule:\n  pattern: eval($$$)\n";
    fs.writeFileSync(path.join(overlayA, "ast-grep-rules/custom.yml"), customRule, "utf8");

    const expRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "overlay", "export", "teclat", "--out", bundlePath],
      { encoding: "utf8", env: { ...process.env, HOME: homeA } },
    );
    assert.equal(expRes.status, 0, expRes.stderr);
    assert.ok(fs.existsSync(bundlePath));

    const impRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "overlay", "import", bundlePath, "--target", repoB],
      { encoding: "utf8", env: { ...process.env, HOME: homeB } },
    );
    assert.equal(impRes.status, 0, impRes.stderr);

    const overlayB = path.join(homeB, ".argus/overlays/teclat");
    assert.equal(
      fs.readFileSync(path.join(overlayB, "ast-grep-rules/custom.yml"), "utf8"),
      customRule,
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(overlayB, "overlay.json"), "utf8")).targetDir,
      repoB,
    );
    assert.deepEqual(fs.readdirSync(repoB), ["app.ts"]);

    // Tampered bundle must fail closed
    const tampered = JSON.parse(fs.readFileSync(bundlePath, "utf8"));
    tampered.files["AGENTS.md"] = "# Tampered\n";
    fs.writeFileSync(bundlePath, JSON.stringify(tampered), "utf8");

    const badImpRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "overlay", "import", bundlePath, "--target", repoB],
      { encoding: "utf8", env: { ...process.env, HOME: homeB } },
    );
    assert.equal(badImpRes.status, 1);
    assert.match(badImpRes.stderr, /sha256/i);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
