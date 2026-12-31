import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const RULES_DIR = path.join(ROOT_DIR, "validators", "ast-grep-rules");
const OXLINT_CFG = path.join(ROOT_DIR, "validators", "oxlint.json");
const BAD_DIR = path.join(ROOT_DIR, "tests", "fixtures", "ast-grep", "bad");
const GOOD_DIR = path.join(ROOT_DIR, "tests", "fixtures", "ast-grep", "good");

const EXPECTED_RULES = [
  { file: "no-any-or-weak-types.yml", expectedIds: ["no-explicit-any-ts"] },
  { file: "no-nested-ternary.yml", expectedIds: ["no-nested-ternary-ts", "no-nested-ternary-py"] },
  {
    file: "no-excuse-comments.yml",
    expectedIds: [
      "no-excuse-todo-comment",
      "no-excuse-todo-comment-py",
      "no-ts-ignore-or-nocheck",
      "no-bare-eslint-disable-ts",
      "no-bare-py-type-ignore",
    ],
  },
  { file: "no-debug-artifacts.yml", expectedIds: ["no-debug-artifacts-ts", "no-debug-artifacts-php"] },
  { file: "no-unfiltered-tenant-query.yml", expectedIds: ["no-unfiltered-tenant-query-ts"] },
  { file: "no-base64-media-payload.yml", expectedIds: ["no-base64-data-uri-ts"] },
  {
    file: "no-prod-mock-data.yml",
    expectedIds: ["no-prod-mock-identifier-ts", "no-prod-mock-identifier-py"],
  },
  {
    file: "no-silent-empty-catch.yml",
    expectedIds: ["no-silent-empty-catch-ts", "no-silent-empty-catch-py"],
  },
];

test("all ast-grep rules include structured CAUSA RAIZ and CORREÇÃO notes", () => {
  for (const { file } of EXPECTED_RULES) {
    const content = fs.readFileSync(path.join(RULES_DIR, file), "utf8");
    assert.match(content, /note:/);
    assert.match(content, /CAUSA RAIZ:/);
    assert.match(content, /CORREÇÃO:/);
  }
});

for (const { file, expectedIds } of EXPECTED_RULES) {
  test(`ast-grep rule ${file} blocks negative fixtures and passes positive fixtures`, () => {
    const rulePath = path.join(RULES_DIR, file);

    const badRes = spawnSync("ast-grep", ["scan", "--rule", rulePath, "--json", BAD_DIR], {
      encoding: "utf8",
    });
    assert.notEqual(badRes.status, 0, `${file} should fail on bad fixtures`);
    const findings = JSON.parse(badRes.stdout || "[]");
    const foundIds = new Set(findings.map((f) => f.ruleId));
    for (const id of expectedIds) {
      assert.ok(foundIds.has(id), `${file} expected ruleId '${id}' in bad fixtures, got: ${[...foundIds].join(", ")}`);
    }

    const goodRes = spawnSync("ast-grep", ["scan", "--rule", rulePath, "--json", GOOD_DIR], {
      encoding: "utf8",
    });
    assert.equal(goodRes.status, 0, `${file} should pass on good fixtures: ${goodRes.stderr || goodRes.stdout}`);
    const goodFindings = JSON.parse(goodRes.stdout || "[]");
    assert.equal(goodFindings.length, 0, `${file} had unexpected findings on good fixtures: ${goodRes.stdout}`);
  });
}

test("oxlint.json promotes debug and ts-comment rules to error and is compatible with oxlint", () => {
  const cfg = JSON.parse(fs.readFileSync(OXLINT_CFG, "utf8"));
  assert.equal(cfg.rules["eslint/no-console"], "error");
  assert.equal(cfg.rules["eslint/no-debugger"], "error");
  assert.equal(cfg.rules["eslint/no-alert"], "error");
  assert.equal(cfg.rules["typescript/ban-ts-comment"], "error");

  const badRes = spawnSync("oxlint", ["-c", OXLINT_CFG, path.join(BAD_DIR, "violations.ts")], {
    encoding: "utf8",
  });
  assert.notEqual(badRes.status, 0, "oxlint should fail on bad/violations.ts");

  const goodRes = spawnSync("oxlint", ["-c", OXLINT_CFG, path.join(GOOD_DIR, "clean.ts")], {
    encoding: "utf8",
  });
  assert.equal(goodRes.status, 0, `oxlint should pass on good/clean.ts: ${goodRes.stderr || goodRes.stdout}`);
});
