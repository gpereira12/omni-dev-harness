import fs from "fs";
import path from "path";

const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "vendor",
  ".git",
  ".next",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".turbo",
  ".cache",
  "target",
  "mcp_dev",
  ".harness",
]);

const EXT_TO_STACK = new Map([
  [".ts", "js"],
  [".tsx", "js"],
  [".js", "js"],
  [".jsx", "js"],
  [".mjs", "js"],
  [".cjs", "js"],
  [".vue", "js"],
  [".py", "py"],
  [".go", "go"],
  [".php", "php"],
]);

const AGENTS_BLOATED_BYTES = 12288;
const MAX_LOC_BUDGET = 250;

function walkSourceFiles(rootDir, currentDir = rootDir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return acc;
  }

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(rootDir, fullPath, acc);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (EXT_TO_STACK.has(ext)) {
        acc.push({ fullPath, relPath: path.relative(rootDir, fullPath), ext });
      }
    }
  }
  return acc;
}

function countLines(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  if (content.length === 0) return 0;
  let lines = 1;
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) lines++;
  }
  if (content.endsWith("\n")) lines--;
  return lines;
}

function detectPackageManagers(targetDir) {
  const managers = [];
  const checks = [
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["package-lock.json", "npm"],
    ["bun.lockb", "bun"],
    ["bun.lock", "bun"],
    ["poetry.lock", "poetry"],
    ["uv.lock", "uv"],
    ["Pipfile", "pipenv"],
    ["go.mod", "go"],
    ["composer.json", "composer"],
  ];

  for (const [file, pm] of checks) {
    if (fs.existsSync(path.join(targetDir, file)) && !managers.includes(pm)) {
      managers.push(pm);
    }
  }

  if (
    fs.existsSync(path.join(targetDir, "package.json")) &&
    !managers.some((m) => ["pnpm", "yarn", "npm", "bun"].includes(m))
  ) {
    managers.push("npm");
  }

  if (
    (fs.existsSync(path.join(targetDir, "requirements.txt")) ||
      fs.existsSync(path.join(targetDir, "pyproject.toml"))) &&
    !managers.some((m) => ["poetry", "uv", "pipenv"].includes(m))
  ) {
    managers.push("pip");
  }

  return managers;
}

function detectRootMarkerStacks(targetDir, stackSet) {
  if (fs.existsSync(path.join(targetDir, "package.json"))) stackSet.add("js");
  if (
    fs.existsSync(path.join(targetDir, "pyproject.toml")) ||
    fs.existsSync(path.join(targetDir, "requirements.txt"))
  ) {
    stackSet.add("py");
  }
  if (fs.existsSync(path.join(targetDir, "go.mod"))) stackSet.add("go");
  if (fs.existsSync(path.join(targetDir, "composer.json"))) stackSet.add("php");
}

function computeValidators(stacks) {
  const validators = ["module-budget", "ast-grep", "gitleaks"];
  if (stacks.includes("js")) validators.push("oxlint", "oxfmt");
  if (stacks.includes("py")) validators.push("ruff");
  if (stacks.includes("go")) validators.push("golangci-lint");
  if (stacks.includes("php")) validators.push("php-lint");
  return validators;
}

function hasCiConfig(targetDir) {
  const ghWorkflows = path.join(targetDir, ".github", "workflows");
  if (fs.existsSync(ghWorkflows)) {
    try {
      const files = fs.readdirSync(ghWorkflows);
      if (files.some((f) => f.endsWith(".yml") || f.endsWith(".yaml"))) return true;
    } catch {
      // ignore unreadable directory
    }
  }
  return (
    fs.existsSync(path.join(targetDir, ".gitlab-ci.yml")) ||
    fs.existsSync(path.join(targetDir, ".circleci", "config.yml"))
  );
}

export function scanProject(targetDirInput = ".") {
  const targetDir = path.resolve(process.cwd(), targetDirInput);
  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    throw new Error(`Target directory not found: ${targetDir}`);
  }

  const stackSet = new Set();
  detectRootMarkerStacks(targetDir, stackSet);

  const sourceFiles = walkSourceFiles(targetDir);
  const filesOverBudget = [];

  for (const item of sourceFiles) {
    const stack = EXT_TO_STACK.get(item.ext);
    if (stack) stackSet.add(stack);
    const lines = countLines(item.fullPath);
    if (lines > MAX_LOC_BUDGET) {
      filesOverBudget.push({ file: item.relPath, lines });
    }
  }

  const stacks = Array.from(stackSet).sort();
  const packageManagers = detectPackageManagers(targetDir);
  const hasHarness = fs.existsSync(path.join(targetDir, ".harness"));
  const hasPlanning = fs.existsSync(path.join(targetDir, ".planning"));
  const hasCi = hasCiConfig(targetDir);

  const agentsPath = path.join(targetDir, "AGENTS.md");
  const agentsMdBytes = fs.existsSync(agentsPath) ? fs.statSync(agentsPath).size : 0;
  const agentsMdBloated = agentsMdBytes > AGENTS_BLOATED_BYTES;

  const recommendedMode =
    !hasHarness && (agentsMdBloated || filesOverBudget.length > 0 || hasCi)
      ? "overlay"
      : "in-repo";

  return {
    readOnly: true,
    targetDir,
    stacks,
    packageManagers,
    hasHarness,
    hasPlanning,
    hasCi,
    agentsMdBytes,
    agentsMdBloated,
    filesOverBudget,
    recommendedMode,
    applicableValidators: computeValidators(stacks),
  };
}

function parseScanArgs(args) {
  let json = false;
  let targetArg = ".";

  for (const arg of args) {
    if (arg === "--json") {
      json = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log("Usage: omni scan [target_dir] [--json]");
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      targetArg = arg;
    }
  }

  return { targetArg, json };
}

export function runScan(args = []) {
  const { targetArg, json } = parseScanArgs(args);
  let result;
  try {
    result = scanProject(targetArg);
  } catch (err) {
    console.error(`[omni scan] ${err.message}`);
    return 1;
  }

  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`🔍 [OMNI SCAN] ${result.targetDir} (read-only)`);
    console.log(`  Stacks: ${result.stacks.join(", ") || "none"}`);
    console.log(`  Package Managers: ${result.packageManagers.join(", ") || "none"}`);
    console.log(`  Harness: ${result.hasHarness} | Planning: ${result.hasPlanning} | CI: ${result.hasCi}`);
    console.log(`  AGENTS.md: ${result.agentsMdBytes} bytes (bloated=${result.agentsMdBloated})`);
    console.log(`  Files > 250 LOC: ${result.filesOverBudget.length}`);
    console.log(`  Recommended mode: ${result.recommendedMode}`);
    console.log(`  Validators: ${result.applicableValidators.join(", ")}`);
  }

  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runScan(process.argv.slice(2)));
}
