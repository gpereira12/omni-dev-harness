import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const WRITE_GUARD = path.join(ROOT_DIR, "harness-template/.harness/hooks/write-guard.mjs");
const STOP_VERIFY = path.join(ROOT_DIR, "harness-template/.harness/hooks/stop-verify.mjs");

function runHook(scriptPath, payload, env = {}, extraArgs = []) {
  const res = spawnSync(process.execPath, [scriptPath, ...extraArgs], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return res.stdout ? JSON.parse(res.stdout) : {};
}

function withTempEnv(prefix, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const ledgerDir = path.join(root, "ledger");
  const overlayDir = path.join(root, "overlays");
  fs.mkdirSync(ledgerDir, { recursive: true });
  fs.mkdirSync(overlayDir, { recursive: true });
  const env = { OMNI_LEDGER_DIR: ledgerDir, OMNI_OVERLAY_DIR: overlayDir };
  try {
    fn({ root, ledgerDir, overlayDir, env });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const readJsonLines = (file) =>
  fs
    .readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

const w = (id, Path, Content, conversationId = "c1") => ({
  conversationId,
  toolCall: { id, name: "write_file", args: { Path, Content } },
});

const e = (id, Path, Target, Replacement, conversationId = "c2") => ({
  conversationId,
  toolCall: { id, name: "edit_file", args: { Path, Target, Replacement } },
});

test("write-guard blocks >1000 LOC new file in app-concordia and logs telemetry", () => {
  withTempEnv("omni-wg-loc-", ({ root, ledgerDir, env }) => {
    const fp = path.join(root, "immaculata/app-concordia/src/modules/Orders/GiantPage.tsx");
    const body = Array.from({ length: 1050 }, (_, i) => `export const l${i} = ${i};`).join("\n");
    const out = runHook(WRITE_GUARD, w("t1", fp, `${body}\n`), env);
    assert.equal(out.decision, "deny");
    assert.match(out.reason, /loc-budget-exceeded/);
    assert.match(out.reason, /1050 LOC/);
    const entries = readJsonLines(path.join(ledgerDir, "blocked-writes.jsonl"));
    assert.equal(entries.length, 1);
    assert.equal(entries[0].project, "concordia-app");
    assert.equal(entries[0].overlaySlug, "concordia");
    assert.equal(entries[0].nextLoc, 1050);
  });
});

test("write-guard enforces progressive ratchet on legacy oversized files", () => {
  withTempEnv("omni-wg-ratchet-", ({ root, env }) => {
    const fp = path.join(root, "immaculata/app-concordia/src/modules/Orders/Legacy.ts");
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const body = Array.from({ length: 900 }, (_, i) => `export const v${i} = ${i};`).join("\n");
    fs.writeFileSync(fp, `${body}\n`);
    const grow = runHook(
      WRITE_GUARD,
      e("g", fp, "export const v0 = 0;", "export const v0 = 0;\nexport const e1 = 1;"),
      env,
    );
    assert.equal(grow.decision, "deny");
    assert.match(grow.reason, /loc-ratchet-regression/);
    const shrink = runHook(
      WRITE_GUARD,
      e(
        "s",
        fp,
        "export const v0 = 0;\nexport const v1 = 1;\nexport const v2 = 2;",
        "export const v0 = 0;",
      ),
      env,
    );
    assert.deepEqual(shrink, {});
  });
});

test("write-guard enforces Concordia DS rules and resolves worktree paths to concordia-app", () => {
  withTempEnv("omni-wg-concordia-ds-", ({ root, ledgerDir, env }) => {
    const fp = path.join(root, "immaculata/app-concordia/src/modules/Orders/OrderForm.tsx");
    const bad = `export function OrderForm() {\n  return (<div sx={{ p: 2 }} style={{ color: '#ff0000' }}>!important --mui-palette-primary-main --color-danger<TextField /><Select /><TableCard /></div>);\n}`;
    const denied = runHook(WRITE_GUARD, w("t1", fp, bad, "c-ds"), env);
    assert.equal(denied.decision, "deny");
    for (const r of [
      "no-important",
      "no-hardcoded-color",
      "concordia-css-tokens",
      "no-inline-style-sx",
      "concordia-ui-catalog",
    ]) {
      assert.match(denied.reason, new RegExp(r));
    }
    const clean = `import { EditorialTableCard, EntityPicker } from '@/core/ui';\nexport const F = () => <a href="#d" style={{ '--p': '50%' }}><EditorialTableCard /><EntityPicker label="" /></a>;`;
    assert.deepEqual(runHook(WRITE_GUARD, w("t2", fp, clean, "c-ds"), env), {});

    const wtPath = path.join(
      root,
      "immaculata-worktrees/blog-studio-redesign/app-concordia/src/modules/Blog/Post.tsx",
    );
    const wtDenied = runHook(
      WRITE_GUARD,
      w("t3", wtPath, `export const Post = () => <TextField />;`, "c-wt"),
      env,
    );
    assert.equal(wtDenied.decision, "deny");
    assert.match(wtDenied.reason, /concordia-app, maxLoc=500/);
    assert.match(wtDenied.reason, /concordia-ui-catalog/);
    const wtEntry = readJsonLines(path.join(ledgerDir, "blocked-writes.jsonl")).at(-1);
    assert.equal(wtEntry.project, "concordia-app");
    assert.equal(wtEntry.overlaySlug, "concordia");
    assert.equal(wtEntry.maxLoc, 500);
  });
});

test("write-guard enforces Acutis Atomic folders, Sonner, RBAC and TeclaT @obt/ui", () => {
  withTempEnv("omni-wg-acutis-teclat-", ({ root, env }) => {
    const badAc = path.join(root, "acutis/acutis-sis-web/src/components/ui/button.tsx");
    const out1 = runHook(
      WRITE_GUARD,
      w(
        "t1",
        badAc,
        `import { toast } from "sonner";\nexport const B = (s) => s.user.role === "ADMIN" ? toast("FINANCEIRO") : "FINANCEIRO";\nconst role = "FINANCEIRO";`,
        "c-ac",
      ),
      env,
    );
    assert.equal(out1.decision, "deny");
    assert.match(out1.reason, /acutis-atomic-folders/);
    assert.match(out1.reason, /acutis-no-direct-sonner/);
    assert.match(out1.reason, /acutis-rbac-roles/);
    const okAc = path.join(root, "acutis/acutis-sis-web/src/components/molecules/field.tsx");
    assert.deepEqual(
      runHook(
        WRITE_GUARD,
        w(
          "t2",
          okAc,
          `import { podeAcessar } from "@/lib/permissions";\nexport const F = (s) => podeAcessar(s?.user?.permissoes, "x");`,
          "c-ac",
        ),
        env,
      ),
      {},
    );
    const badTc = path.join(root, "TeclaT/workspace/obt-app/src/Screen.tsx");
    const out3 = runHook(
      WRITE_GUARD,
      w(
        "t3",
        badTc,
        `import { TextField } from "@mui/material";\nexport const S = () => <TextField />;`,
        "c-tc",
      ),
      env,
    );
    assert.equal(out3.decision, "deny");
    assert.match(out3.reason, /teclat-ui-catalog/);
  });
});

test("stop-verify tracks PostToolUse edits, emits continue on failure, and flips receipt to pass on auto-heal", () => {
  withTempEnv("omni-stop-verify-", ({ root, overlayDir, env }) => {
    fs.mkdirSync(path.join(overlayDir, "qompyl"), { recursive: true });
    const fp = path.join(root, "Qompyl/Q-TSW-MVP/src/styles/card.css");
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, `.card { color: #ff0000 !important; }\n`);
    assert.deepEqual(runHook(STOP_VERIFY, w("p1", fp, "", "c-s"), env, ["--post-tool"]), {});
    const stopFail = runHook(
      STOP_VERIFY,
      { conversationId: "c-s", terminationReason: "NO_TOOL_CALL", continuationActive: false },
      env,
    );
    assert.equal(stopFail.decision, "continue");
    assert.match(stopFail.reason, /omni turn-verifier/);
    const receiptPath = path.join(overlayDir, "qompyl/reports/verification-receipt.json");
    assert.equal(JSON.parse(fs.readFileSync(receiptPath, "utf8")).status, "fail");
    fs.writeFileSync(fp, `.card { color: var(--color-primary); }\n`);
    runHook(STOP_VERIFY, w("p2", fp, "", "c-s"), env, ["--post-tool"]);
    assert.deepEqual(
      runHook(
        STOP_VERIFY,
        { conversationId: "c-s", terminationReason: "NO_TOOL_CALL", continuationActive: true },
        env,
      ),
      {},
    );
    assert.equal(JSON.parse(fs.readFileSync(receiptPath, "utf8")).status, "pass");
  });
});
