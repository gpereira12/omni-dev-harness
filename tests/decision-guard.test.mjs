import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const GUARD_SCRIPT = path.join(ROOT_DIR, "harness-template", ".harness", "hooks", "decision-guard.mjs");

function withTempGitRepo(files, fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-dg-"));
  try {
    const init = spawnSync("git", ["init", "-q"], { cwd: tmpDir, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, "utf8");
    }
    return fn(tmpDir);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function runGuard(cwd, extraEnv = {}) {
  return spawnSync(process.execPath, [GUARD_SCRIPT], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GEMINI_API_KEY: "", ...extraEnv },
  });
}

test("decision-guard blocks explicit any with GEMINI_API_KEY empty", () => {
  withTempGitRepo({ "src/bad.ts": "export const val: any = 42;\n" }, (dir) => {
    const res = runGuard(dir);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stderr, /no-explicit-any-ts/);
  });
});

test("decision-guard blocks Kysely query without tenant_id filter with GEMINI_API_KEY empty", () => {
  withTempGitRepo(
    {
      "src/repo.ts":
        'export function list(db: { selectFrom: (t: string) => { execute: () => unknown } }) { return db.selectFrom("orders").execute(); }\n',
    },
    (dir) => {
      const res = runGuard(dir);
      assert.equal(res.status, 1, res.stdout + res.stderr);
      assert.match(res.stderr, /no-unfiltered-tenant-query-ts/);
    }
  );
});

test("decision-guard blocks debug artifacts with GEMINI_API_KEY empty", () => {
  withTempGitRepo({ "src/debug.ts": 'export function logIt(): void { console.log("leak"); }\n' }, (dir) => {
    const res = runGuard(dir);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stderr, /no-debug-artifacts-ts/);
  });
});

test("decision-guard blocks fake AKIA secret via gitleaks with GEMINI_API_KEY empty", () => {
  withTempGitRepo({ "src/secrets.ts": 'export const awsKey = "AKIA234567ABCDEFGHJK";\n' }, (dir) => {
    const res = runGuard(dir);
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stderr, /Gitleaks/);
  });
});

test("decision-guard passes on clean diff in under 2s with GEMINI_API_KEY empty", () => {
  withTempGitRepo(
    {
      "src/clean.ts": [
        "export function safeAdd(a: number, b: number): number {",
        "  return a + b;",
        "}",
        'export async function fetchOrders(db: { selectFrom: (t: string) => { where: (c: string, op: string, v: string) => { execute: () => Promise<unknown[]> } } }, tenantId: string): Promise<unknown[]> {',
        '  return db.selectFrom("orders").where("tenant_id", "=", tenantId).execute();',
        "}",
        "",
      ].join("\n"),
    },
    (dir) => {
      const t0 = Date.now();
      const res = runGuard(dir);
      const elapsed = Date.now() - t0;
      assert.equal(res.status, 0, res.stdout + res.stderr);
      assert.match(res.stdout, /Auditoria offline determinística aprovada/);
      assert.ok(elapsed < 2000, `Expected < 2000ms, took ${elapsed}ms`);
    }
  );
});

test("decision-guard fails closed when required binaries are missing from PATH", () => {
  withTempGitRepo({ "src/clean.ts": "export const ok = 1;\n" }, (dir) => {
    const res = runGuard(dir, { PATH: "/usr/bin:/bin" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /fail-closed/i);
  });
});
