import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const TOOL_CATALOG = {
  "ast-grep": {
    stack: "core",
    bins: ["ast-grep", "sg"],
    versionArgs: ["--version"],
    installHint: "brew install ast-grep",
  },
  gitleaks: {
    stack: "core",
    bins: ["gitleaks"],
    versionArgs: ["--version"],
    installHint: "brew install gitleaks",
  },
  oxlint: {
    stack: "js",
    bins: ["oxlint"],
    versionArgs: ["--version"],
    installHint: "brew install oxlint",
  },
  oxfmt: {
    stack: "js",
    bins: ["oxfmt"],
    versionArgs: ["--version"],
    installHint: "npm i -g oxfmt",
  },
  madge: {
    stack: "js",
    bins: ["madge"],
    versionArgs: ["--version"],
    installHint: "npm i -g madge",
  },
  knip: {
    stack: "js",
    bins: ["knip"],
    versionArgs: ["--version"],
    installHint: "npm i -g knip",
  },
  ruff: {
    stack: "py",
    bins: ["ruff"],
    versionArgs: ["--version"],
    installHint: "brew install ruff",
  },
  "golangci-lint": {
    stack: "go",
    bins: ["golangci-lint"],
    versionArgs: ["--version"],
    installHint: "brew install golangci-lint",
  },
  php: {
    stack: "php",
    bins: ["php"],
    versionArgs: ["--version"],
    installHint: "brew install php",
  },
};

const VALID_STACKS = new Set(["js", "py", "go", "php", "all"]);

function findBinaryInPath(binName) {
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, binName);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        return candidate;
      }
    } catch {
      // Not found or not executable in this PATH entry
    }
  }
  return null;
}

function checkTool(name, spec) {
  let resolvedPath = null;
  for (const bin of spec.bins) {
    resolvedPath = findBinaryInPath(bin);
    if (resolvedPath) break;
  }

  if (!resolvedPath) {
    return {
      ok: false,
      stack: spec.stack,
      path: null,
      version: null,
      error: `Binary not found in PATH (${spec.bins.join(", ")})`,
      installHint: spec.installHint,
    };
  }

  const res = spawnSync(resolvedPath, spec.versionArgs, {
    encoding: "utf8",
    timeout: 5000,
  });

  if (res.error || res.status !== 0) {
    return {
      ok: false,
      stack: spec.stack,
      path: resolvedPath,
      version: null,
      error: res.error ? res.error.message : (res.stderr || res.stdout || `exit ${res.status}`).trim(),
      installHint: spec.installHint,
    };
  }

  const rawVersion = (res.stdout || res.stderr || "").trim().split("\n")[0] || "unknown";
  return {
    ok: true,
    stack: spec.stack,
    path: resolvedPath,
    version: rawVersion,
    installHint: spec.installHint,
  };
}

function parseArgs(args) {
  let stackArg = "all";
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--stack" && args[i + 1]) {
      stackArg = args[++i];
    } else if (arg.startsWith("--stack=")) {
      stackArg = arg.slice("--stack=".length);
    } else if (arg === "-h" || arg === "--help") {
      console.log(`Usage: omni doctor [--stack js,py,go,php,all] [--json]`);
      process.exit(0);
    }
  }

  const requestedStacks = stackArg
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  for (const s of requestedStacks) {
    if (!VALID_STACKS.has(s)) {
      console.error(`[omni doctor] Invalid stack "${s}". Valid values: js, py, go, php, all`);
      process.exit(1);
    }
  }

  const includeAll = requestedStacks.includes("all") || requestedStacks.length === 0;
  const activeStacks = new Set(["core"]);
  if (includeAll) {
    activeStacks.add("js");
    activeStacks.add("py");
    activeStacks.add("go");
    activeStacks.add("php");
  } else {
    for (const s of requestedStacks) {
      activeStacks.add(s);
    }
  }

  return { activeStacks, json };
}

export function runDoctor(args = []) {
  const { activeStacks, json } = parseArgs(args);

  const checked = [];
  const missing = [];
  const tools = {};

  for (const [name, spec] of Object.entries(TOOL_CATALOG)) {
    if (!activeStacks.has(spec.stack)) continue;
    checked.push(name);
    const result = checkTool(name, spec);
    tools[name] = result;
    if (!result.ok) {
      missing.push(name);
    }
  }

  const ok = missing.length === 0;
  const payload = { ok, checked, missing, tools };

  if (json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`🩺 [OMNI DOCTOR] Checked ${checked.length} tool(s):`);
    for (const name of checked) {
      const info = tools[name];
      if (info.ok) {
        console.log(`  ✅ ${name} (${info.stack}) — ${info.version} [${info.path}]`);
      } else {
        console.log(`  ❌ ${name} (${info.stack}) — MISSING (${info.installHint})`);
      }
    }
    if (!ok) {
      console.error(`\n🚫 [OMNI DOCTOR] Missing required tool(s): ${missing.join(", ")}`);
    } else {
      console.log(`\n🎉 [OMNI DOCTOR] All required tools are available.`);
    }
  }

  return ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runDoctor(process.argv.slice(2)));
}
