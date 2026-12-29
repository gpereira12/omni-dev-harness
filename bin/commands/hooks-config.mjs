import fs from "node:fs";
import path from "node:path";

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
  return groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => String(h?.command || "").includes(needle)));
}

/** Merges omni context-budget and token-ledger hooks into <targetDir>/.agents/hooks.json without clobbering existing entries. */
export function mergeAntigravityHooks(targetDir) {
  const filePath = path.join(targetDir, ".agents", "hooks.json");
  const loaded = readJsonSafe(filePath);
  if (!loaded.ok) return { updated: false, reason: "invalid-json" };

  const cfg = { ...loaded.data };
  if (!cfg["omni-context-budget"]) {
    cfg["omni-context-budget"] = {
      PreToolUse: [
        {
          matcher: "read_file|view_file",
          hooks: [{ type: "command", command: "node ../.harness/hooks/context-budget.mjs", timeout: 5 }],
        },
      ],
    };
  }
  if (!cfg["omni-token-ledger"]) {
    cfg["omni-token-ledger"] = {
      Stop: [{ type: "command", command: "node ../.harness/hooks/token-ledger.mjs", timeout: 5 }],
    };
  }
  writeJson(filePath, cfg);
  return { updated: true, filePath };
}

/** Merges omni hooks into <targetDir>/.claude/settings.json preserving all existing hooks (e.g. guard-db-operations.sh). */
export function mergeClaudeHooks(targetDir) {
  const filePath = path.join(targetDir, ".claude", "settings.json");
  const loaded = readJsonSafe(filePath);
  if (!loaded.ok) return { updated: false, reason: "invalid-json" };

  const cfg = { ...loaded.data };
  const hooks = cfg.hooks && typeof cfg.hooks === "object" ? { ...cfg.hooks } : {};
  const preTool = Array.isArray(hooks.PreToolUse) ? [...hooks.PreToolUse] : [];
  const stop = Array.isArray(hooks.Stop) ? [...hooks.Stop] : [];

  if (!hasCommand(preTool, "context-budget.mjs")) {
    preTool.push({
      matcher: "Read",
      hooks: [
        {
          type: "command",
          command: "node \"$CLAUDE_PROJECT_DIR/.harness/hooks/context-budget.mjs\"",
          timeout: 5,
        },
      ],
    });
  }
  if (!hasCommand(stop, "token-ledger.mjs")) {
    stop.push({
      hooks: [
        {
          type: "command",
          command: "node \"$CLAUDE_PROJECT_DIR/.harness/hooks/token-ledger.mjs\"",
          timeout: 5,
        },
      ],
    });
  }

  hooks.PreToolUse = preTool;
  hooks.Stop = stop;
  cfg.hooks = hooks;
  writeJson(filePath, cfg);
  return { updated: true, filePath };
}
