import fs from "node:fs";
import path from "node:path";

const AGY_WRITE_MATCHER = "write_file|edit_file|replace_file_content|multi_replace_file_content";
const CLAUDE_WRITE_MATCHER = "Write|Edit|MultiEdit";

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ok: true, data: parsed }
      : { ok: false, data: null };
  } catch {
    return { ok: false, data: null };
  }
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function hasCommand(groups, needle) {
  if (!Array.isArray(groups)) return false;
  return groups.some(
    (g) =>
      Array.isArray(g?.hooks) && g.hooks.some((h) => String(h?.command || "").includes(needle)),
  );
}

function ensureAgyDefaults(cfg) {
  if (!cfg["omni-context-budget"]) {
    cfg["omni-context-budget"] = {
      PreToolUse: [
        {
          matcher: "read_file|view_file",
          hooks: [
            { type: "command", command: "node ../.harness/hooks/context-budget.mjs", timeout: 5 },
          ],
        },
      ],
    };
  }
  if (!cfg["omni-write-guard"]) {
    cfg["omni-write-guard"] = {
      PreToolUse: [
        {
          matcher: AGY_WRITE_MATCHER,
          hooks: [
            { type: "command", command: "node ../.harness/hooks/write-guard.mjs", timeout: 5 },
          ],
        },
      ],
    };
  }
  if (!cfg["omni-turn-verifier"]) {
    cfg["omni-turn-verifier"] = {
      PostToolUse: [
        {
          matcher: AGY_WRITE_MATCHER,
          hooks: [
            {
              type: "command",
              command: "node ../.harness/hooks/stop-verify.mjs --post-tool",
              timeout: 5,
            },
          ],
        },
      ],
      Stop: [{ type: "command", command: "node ../.harness/hooks/stop-verify.mjs", timeout: 15 }],
    };
  }
  if (!cfg["omni-token-ledger"]) {
    cfg["omni-token-ledger"] = {
      Stop: [{ type: "command", command: "node ../.harness/hooks/token-ledger.mjs", timeout: 5 }],
    };
  }
}

/** Merges omni hooks into <targetDir>/.agents/hooks.json without clobbering existing entries. */
export function mergeAntigravityHooks(targetDir) {
  const filePath = path.join(targetDir, ".agents", "hooks.json");
  const loaded = readJsonSafe(filePath);
  if (!loaded.ok) return { updated: false, reason: "invalid-json" };

  const cfg = { ...loaded.data };
  ensureAgyDefaults(cfg);
  writeJson(filePath, cfg);
  return { updated: true, filePath };
}

function pushClaudeHook({ list, needle, matcher, cmd, timeout }) {
  if (hasCommand(list, needle)) return;
  const entry = { hooks: [{ type: "command", command: cmd, timeout }] };
  if (matcher) entry.matcher = matcher;
  list.push(entry);
}

/** Merges omni hooks into <targetDir>/.claude/settings.json preserving all existing hooks. */
export function mergeClaudeHooks(targetDir) {
  const filePath = path.join(targetDir, ".claude", "settings.json");
  const loaded = readJsonSafe(filePath);
  if (!loaded.ok) return { updated: false, reason: "invalid-json" };

  const cfg = { ...loaded.data };
  const hooks = cfg.hooks && typeof cfg.hooks === "object" ? { ...cfg.hooks } : {};
  const preTool = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse] : [];
  const postTool = Array.isArray(hooks.PostToolUse) ? [...hooks.PostToolUse] : [];
  const stop = Array.isArray(hooks.Stop) ? [...hooks.Stop] : [];

  pushClaudeHook({
    list: preTool,
    needle: "context-budget.mjs",
    matcher: "Read",
    cmd: 'node "$CLAUDE_PROJECT_DIR/.harness/hooks/context-budget.mjs"',
    timeout: 5,
  });
  pushClaudeHook({
    list: preTool,
    needle: "write-guard.mjs",
    matcher: CLAUDE_WRITE_MATCHER,
    cmd: 'node "$CLAUDE_PROJECT_DIR/.harness/hooks/write-guard.mjs"',
    timeout: 5,
  });
  pushClaudeHook({
    list: postTool,
    needle: "stop-verify.mjs",
    matcher: CLAUDE_WRITE_MATCHER,
    cmd: 'node "$CLAUDE_PROJECT_DIR/.harness/hooks/stop-verify.mjs" --post-tool',
    timeout: 5,
  });
  pushClaudeHook({
    list: stop,
    needle: "stop-verify.mjs",
    matcher: "",
    cmd: 'node "$CLAUDE_PROJECT_DIR/.harness/hooks/stop-verify.mjs"',
    timeout: 15,
  });
  pushClaudeHook({
    list: stop,
    needle: "token-ledger.mjs",
    matcher: "",
    cmd: 'node "$CLAUDE_PROJECT_DIR/.harness/hooks/token-ledger.mjs"',
    timeout: 5,
  });

  hooks.PreToolUse = preTool;
  hooks.PostToolUse = postTool;
  hooks.Stop = stop;
  cfg.hooks = hooks;
  writeJson(filePath, cfg);
  return { updated: true, filePath };
}
