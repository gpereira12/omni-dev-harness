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
const TEST_MATRIX_SH = path.join(ROOT_DIR, "harness-template/.harness/hooks/test-matrix.sh");
const HARDENING_SH = path.join(ROOT_DIR, "harness-template/.harness/hooks/hardening-sensor.sh");

function initGitRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-ratchet-"));
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, encoding: "utf8", stdio: "pipe" });

  assert.equal(run("git", ["init", "-q"]).status, 0);
  assert.equal(run("git", ["config", "user.email", "test@omni.local"]).status, 0);
  assert.equal(run("git", ["config", "user.name", "Omni Test"]).status, 0);

  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  assert.equal(run("git", ["add", "-A"]).status, 0);
  assert.equal(run("git", ["commit", "-q", "-m", "init"]).status, 0);
  return dir;
}

test("omni validate --changed --strict enforces progressive ratchet without blocking shrinking legacy files", () => {
  const legacy300 =
    Array.from({ length: 300 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const dir = initGitRepo({ "src/legacy.ts": legacy300 });

  try {
    // 1. Editing legacy 300-LOC down to 295-LOC must PASS
    const legacy295 =
      Array.from({ length: 295 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "src/legacy.ts"), legacy295, "utf8");
    const shrinkRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", dir, "--changed", "--strict"],
      { encoding: "utf8" },
    );
    assert.equal(shrinkRes.status, 0, shrinkRes.stdout + shrinkRes.stderr);

    // 2. Growing legacy 300-LOC up to 305-LOC must FAIL (legacy_loc_regressed)
    const legacy305 =
      Array.from({ length: 305 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "src/legacy.ts"), legacy305, "utf8");
    const growRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", dir, "--changed", "--strict"],
      { encoding: "utf8" },
    );
    assert.equal(growRes.status, 1);
    assert.match(growRes.stdout, /legacy_loc_regressed/);

    // 3. Reset legacy and add a brand-new 260-LOC file -> must FAIL (added_exceeds_budget)
    fs.writeFileSync(path.join(dir, "src/legacy.ts"), legacy300, "utf8");
    const added260 =
      Array.from({ length: 260 }, (_, i) => `export const n${i} = ${i};`).join("\n") + "\n";
    fs.writeFileSync(path.join(dir, "src/new-big.ts"), added260, "utf8");
    const addRes = spawnSync(
      process.execPath,
      [OMNI_BIN, "validate", dir, "--changed", "--strict"],
      { encoding: "utf8" },
    );
    assert.equal(addRes.status, 1);
    assert.match(addRes.stdout, /added_exceeds_budget/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("test-matrix.sh --strict triggers ZERO-WORK GUARD when package has source files but no test runner", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-zerowork-"));
  try {
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src/app.ts"), "export const ok = true;\n");
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "no-tests" }));

    const res = spawnSync("bash", [TEST_MATRIX_SH, "--coverage", "--strict"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(res.status, 1);
    assert.match(res.stdout + res.stderr, /ZERO-WORK GUARD/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("hardening-sensor tenant_check catches unfiltered second Kysely query in multi-query file", () => {
  const cleanFile = [
    "export async function listA(db: { selectFrom: (t: string) => { where: (c: string, o: string, v: string) => { execute: () => Promise<unknown[]> } } }, tenantId: string): Promise<unknown[]> {",
    '  return db.selectFrom("orders").where("tenant_id", "=", tenantId).execute();',
    "}",
    "",
  ].join("\n");

  const dir = initGitRepo({ "src/orders.ts": cleanFile });
  try {
    const mixedFile = [
      cleanFile,
      "export async function leakB(db: { selectFrom: (t: string) => { execute: () => Promise<unknown[]> } }): Promise<unknown[]> {",
      '  return db.selectFrom("invoices").execute();',
      "}",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(dir, "src/orders.ts"), mixedFile, "utf8");

    const rulesDir = path.join(ROOT_DIR, "validators/ast-grep-rules");
    const res = spawnSync("bash", [HARDENING_SH, "--strict"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, OMNI_AST_GREP_RULES_DIR: rulesDir },
    });
    assert.equal(res.status, 1);
    const tenantLog = fs.readFileSync(path.join(dir, ".harness/reports/tenant.log"), "utf8");
    assert.match(tenantLog, /no-unfiltered-tenant-query-ts/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
