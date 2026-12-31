import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const OMNI_BIN = path.join(ROOT_DIR, "bin/omni.js");

test("omni init merges .agents/hooks.json and .claude/settings.json without clobbering existing hooks", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omni-init-hooks-"));
  try {
    // Seed existing Antigravity & Claude Code hooks (like acutis guard-db-operations.sh)
    fs.mkdirSync(path.join(tmp, ".agents"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".agents/hooks.json"),
      JSON.stringify({
        "custom-lint": {
          PostToolUse: [
            { matcher: "run_command", hooks: [{ type: "command", command: "./lint.sh" }] },
          ],
        },
      }),
    );

    fs.mkdirSync(path.join(tmp, ".claude"), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, ".claude/settings.json"),
      JSON.stringify({
        permissions: { allow: ["Read"] },
        hooks: {
          PreToolUse: [
            {
              matcher: "Bash",
              hooks: [
                {
                  type: "command",
                  command: '"$CLAUDE_PROJECT_DIR/.harness/hooks/guard-db-operations.sh"',
                  timeout: 10,
                },
              ],
            },
          ],
        },
      }),
    );

    // Run omni init twice to verify idempotency
    for (let i = 0; i < 2; i++) {
      const res = spawnSync(
        process.execPath,
        [OMNI_BIN, "init", tmp, "--mode", "in-repo", "--project", "acutis-demo", "--skip-doctor"],
        { encoding: "utf8" },
      );
      assert.equal(res.status, 0, res.stderr || res.stdout);
    }

    const agyHooks = JSON.parse(fs.readFileSync(path.join(tmp, ".agents/hooks.json"), "utf8"));
    assert.ok(agyHooks["custom-lint"], "existing Antigravity hook preserved");
    assert.equal(agyHooks["omni-context-budget"].PreToolUse[0].matcher, "read_file|view_file");
    assert.ok(
      agyHooks["omni-write-guard"].PreToolUse[0].hooks[0].command.includes("write-guard.mjs"),
    );
    assert.ok(
      agyHooks["omni-turn-verifier"].PostToolUse[0].hooks[0].command.includes(
        "stop-verify.mjs --post-tool",
      ),
    );
    assert.ok(agyHooks["omni-turn-verifier"].Stop[0].command.includes("stop-verify.mjs"));
    assert.ok(agyHooks["omni-token-ledger"].Stop[0].command.includes("token-ledger.mjs"));

    const claudeCfg = JSON.parse(fs.readFileSync(path.join(tmp, ".claude/settings.json"), "utf8"));
    assert.deepEqual(claudeCfg.permissions, { allow: ["Read"] });
    assert.equal(
      claudeCfg.hooks.PreToolUse.length,
      3,
      "guard-db + context-budget + write-guard without duplicates",
    );
    assert.ok(claudeCfg.hooks.PreToolUse[0].hooks[0].command.includes("guard-db-operations.sh"));
    assert.equal(claudeCfg.hooks.PreToolUse[1].matcher, "Read");
    assert.ok(claudeCfg.hooks.PreToolUse[1].hooks[0].command.includes("context-budget.mjs"));
    assert.ok(claudeCfg.hooks.PreToolUse[2].hooks[0].command.includes("write-guard.mjs"));
    assert.equal(claudeCfg.hooks.PostToolUse.length, 1);
    assert.ok(claudeCfg.hooks.PostToolUse[0].hooks[0].command.includes("stop-verify.mjs"));
    assert.equal(claudeCfg.hooks.Stop.length, 2);
    assert.ok(claudeCfg.hooks.Stop[0].hooks[0].command.includes("stop-verify.mjs"));
    assert.ok(claudeCfg.hooks.Stop[1].hooks[0].command.includes("token-ledger.mjs"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
