import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { runDoctor } from "./doctor.mjs";
import { scanProject } from "./scan.mjs";
import { createOverlay, validateSlug } from "./overlay.mjs";
import { mergeAntigravityHooks, mergeClaudeHooks } from "./hooks-config.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");

function parseInitArgs(args) {
  let targetArg = ".";
  let mode = "in-repo";
  let projectSlug = "";
  let skipDoctor = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--mode" && args[i + 1]) {
      mode = args[++i];
    } else if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length);
    } else if (arg === "--project" && args[i + 1]) {
      projectSlug = args[++i];
    } else if (arg.startsWith("--project=")) {
      projectSlug = arg.slice("--project=".length);
    } else if (arg === "--skip-doctor") {
      skipDoctor = true;
    } else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: omni init [target_dir] [--mode in-repo|overlay] [--project <slug>] [--skip-doctor]"
      );
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      targetArg = arg;
    }
  }

  if (mode !== "in-repo" && mode !== "overlay") {
    throw new Error(`Invalid --mode "${mode}". Expected "in-repo" or "overlay".`);
  }

  return { targetArg, mode, projectSlug, skipDoctor };
}

function writeIfMissing(filePath, content) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, "utf8");
    return true;
  }
  return false;
}

function copyDirRecursive(src, dest, { skipNames = new Set(), overwrite = true } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath, { skipNames, overwrite });
    } else if (overwrite || !fs.existsSync(destPath)) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function chmodScriptsExecutable(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.endsWith(".sh")) {
      fs.chmodSync(full, 0o755);
    }
  }
}

function registerClaudeAgents(targetDir) {
  const agentsDir = path.join(targetDir, ".harness", "agents");
  const claudeDir = path.join(targetDir, ".claude", "agents");
  if (!fs.existsSync(agentsDir)) return;

  fs.mkdirSync(claudeDir, { recursive: true });
  for (const entry of fs.readdirSync(agentsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const src = path.join(agentsDir, entry.name);
    const firstLine = fs.readFileSync(src, "utf8").split("\n")[0]?.replace(/\r$/, "");
    if (firstLine === "---") {
      fs.copyFileSync(src, path.join(claudeDir, entry.name));
    }
  }
}

function renderTemplate(content, vars) {
  let out = content;
  for (const [key, val] of Object.entries(vars)) {
    out = out.replaceAll(`{{${key}}}`, val);
  }
  return out;
}

function initInRepo({ targetDir, projectSlug, scanResult }) {
  const harnessDest = path.join(targetDir, ".harness");
  copyDirRecursive(path.join(ROOT_DIR, "harness-template/.harness"), harnessDest, {
    skipNames: new Set(["omni.config.json.template"]),
  });

  for (const sub of ["queue", "attention", "archive"]) {
    fs.mkdirSync(path.join(harnessDest, "handoffs", sub), { recursive: true });
  }
  chmodScriptsExecutable(path.join(harnessDest, "hooks"));
  chmodScriptsExecutable(path.join(harnessDest, "handoffs"));

  const now = new Date().toISOString();
  const tplVars = {
    PROJECT_NAME: projectSlug,
    STACKS_JSON: JSON.stringify(scanResult.stacks),
    VALIDATORS_JSON: JSON.stringify(scanResult.applicableValidators),
    GENERATED_AT: now,
  };

  const configTpl = fs.readFileSync(
    path.join(ROOT_DIR, "harness-template/.harness/omni.config.json.template"),
    "utf8"
  );
  writeIfMissing(path.join(harnessDest, "omni.config.json"), renderTemplate(configTpl, tplVars));

  const agentsTpl = fs.readFileSync(
    path.join(ROOT_DIR, "harness-template/AGENTS.md.template"),
    "utf8"
  );
  writeIfMissing(path.join(targetDir, "AGENTS.md"), renderTemplate(agentsTpl, tplVars));

  const planningDir = path.join(targetDir, ".planning");
  fs.mkdirSync(path.join(planningDir, "decisions"), { recursive: true });
  fs.mkdirSync(path.join(planningDir, "specs"), { recursive: true });
  copyDirRecursive(
    path.join(ROOT_DIR, "harness-template/.planning/templates"),
    path.join(planningDir, "templates")
  );

  writeIfMissing(
    path.join(planningDir, "STATE.md"),
    `# GSD State — ${projectSlug}\n\n## Current Status: Initialized with Omni Dev Harness & SDD Engine\n- **Sprint / Task Atual**: Setup de Governança\n- **Invariantes Ativas**: 18 REST Rules, SDD Evidence-Based, Matriz de Testes Concebida na Spec, Module Budget (LOC <= 250), Zero Circular Deps, McCabe M < 5.\n`
  );

  writeIfMissing(
    path.join(planningDir, "BACKLOG.md"),
    `# Project Backlog — ${projectSlug}\n\nRegistro de melhorias e tarefas descobertas fora do escopo cirúrgico das specs ativas.\n\n- [ ] Setup inicial de testes e qualidade\n`
  );

  const knowledgeTpl = fs.readFileSync(
    path.join(ROOT_DIR, "harness-template/knowledge/README.md"),
    "utf8"
  );
  writeIfMissing(
    path.join(targetDir, "knowledge/README.md"),
    renderTemplate(knowledgeTpl, tplVars)
  );

  const mcpDest = path.join(targetDir, "mcp_dev");
  if (!fs.existsSync(mcpDest)) {
    copyDirRecursive(path.join(ROOT_DIR, "mcp-template"), mcpDest);
  }

  registerClaudeAgents(targetDir);
  mergeAntigravityHooks(targetDir);
  mergeClaudeHooks(targetDir);
}

export function runInit(args = []) {
  let opts;
  try {
    opts = parseInitArgs(args);
  } catch (err) {
    console.error(`[omni init] ${err.message}`);
    return 1;
  }

  const targetDir = path.resolve(process.cwd(), opts.targetArg);
  let scanResult;
  try {
    scanResult = scanProject(targetDir);
  } catch (err) {
    console.error(`[omni init] ${err.message}`);
    return 1;
  }

  const projectSlug = validateSlug(opts.projectSlug || path.basename(targetDir));

  if (!opts.skipDoctor && scanResult.stacks.length > 0) {
    const doctorCode = runDoctor(["--stack", scanResult.stacks.join(",")]);
    if (doctorCode !== 0) {
      console.error("[omni init] Doctor check failed. Re-run with --skip-doctor to bypass.");
      return doctorCode;
    }
  }

  if (opts.mode === "overlay") {
    const created = createOverlay({ slug: projectSlug, targetDir, scanResult });
    console.log(
      `✅ [OMNI INIT] Shadow overlay '${projectSlug}' ready at ${created.overlayDir} (target untouched)`
    );
    return 0;
  }

  initInRepo({ targetDir, projectSlug, scanResult });
  console.log(`✅ [OMNI INIT] Project '${projectSlug}' initialized in-repo at ${targetDir}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runInit(process.argv.slice(2)));
}
