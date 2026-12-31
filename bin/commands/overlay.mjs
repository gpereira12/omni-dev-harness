import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { scanProject } from "./scan.mjs";
import { exportOverlayBundle, importOverlayBundle } from "./overlay-bundle.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "../..");

export function getOverlayBaseDir() {
  return path.join(os.homedir(), ".argus", "overlays");
}

export function validateSlug(slug) {
  if (!slug || typeof slug !== "string") {
    throw new Error("Overlay project slug is required (--project <slug>).");
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(slug) || slug === "." || slug === "..") {
    throw new Error(`Invalid overlay slug "${slug}". Use only [a-zA-Z0-9._-].`);
  }
  return slug;
}

export function getOverlayDir(slug) {
  const safeSlug = validateSlug(slug);
  return path.join(getOverlayBaseDir(), safeSlug);
}

function writeIfMissing(filePath, content) {
  if (!fs.existsSync(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, "utf8");
    return true;
  }
  return false;
}

export function createOverlay({ slug, targetDir, scanResult }) {
  const overlayDir = getOverlayDir(slug);
  const rulesDir = path.join(overlayDir, "ast-grep-rules");
  const reportsDir = path.join(overlayDir, "reports");

  fs.mkdirSync(rulesDir, { recursive: true });
  fs.mkdirSync(reportsDir, { recursive: true });

  const now = new Date().toISOString();
  const overlayJsonPath = path.join(overlayDir, "overlay.json");
  const overlayMeta = {
    schemaVersion: "1.0.0",
    slug,
    targetDir,
    mode: "overlay",
    stacks: scanResult.stacks,
    validators: scanResult.applicableValidators,
    createdAt: now,
    updatedAt: now,
  };
  writeIfMissing(overlayJsonPath, JSON.stringify(overlayMeta, null, 2) + "\n");

  const agentsTplPath = path.join(ROOT_DIR, "harness-template/AGENTS.md.template");
  const agentsContent = fs.existsSync(agentsTplPath)
    ? fs.readFileSync(agentsTplPath, "utf8").replaceAll("{{PROJECT_NAME}}", slug)
    : `# AGENTS.md — ${slug}\n`;
  writeIfMissing(path.join(overlayDir, "AGENTS.md"), agentsContent);

  const oxlintOverridePath = path.join(overlayDir, "oxlint.override.json");
  writeIfMissing(oxlintOverridePath, JSON.stringify({ rules: {} }, null, 2) + "\n");

  for (const skill of ["design-principles", "project-goals", "empirical-research"]) {
    const srcSkill = path.join(ROOT_DIR, "harness-template/.harness/skills", skill, "SKILL.md");
    if (fs.existsSync(srcSkill)) {
      writeIfMissing(path.join(overlayDir, "skills", skill, "SKILL.md"), fs.readFileSync(srcSkill, "utf8"));
    }
  }

  return {
    overlayDir,
    overlayJsonPath,
    rulesDir,
    reportsDir,
  };
}

function listOverlays(json) {
  const baseDir = getOverlayBaseDir();
  if (!fs.existsSync(baseDir)) {
    if (json) console.log(JSON.stringify({ overlays: [] }, null, 2));
    else console.log("No overlays found.");
    return 0;
  }

  const entries = fs.readdirSync(baseDir, { withFileTypes: true }).filter((e) => e.isDirectory());
  const overlays = entries.map((e) => {
    const metaPath = path.join(baseDir, e.name, "overlay.json");
    let meta = { slug: e.name };
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      } catch {
        // ignore malformed overlay.json
      }
    }
    return meta;
  });

  if (json) {
    console.log(JSON.stringify({ overlays }, null, 2));
  } else if (overlays.length === 0) {
    console.log("No overlays found.");
  } else {
    for (const ov of overlays) {
      console.log(`- ${ov.slug} (${ov.targetDir || "unknown"})`);
    }
  }
  return 0;
}

function showOverlay(slug, json) {
  const overlayDir = getOverlayDir(slug);
  if (!fs.existsSync(overlayDir)) {
    console.error(`[omni overlay] Overlay not found: ${slug}`);
    return 1;
  }

  const metaPath = path.join(overlayDir, "overlay.json");
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : { slug };
  const receiptPath = path.join(overlayDir, "reports", "verification-receipt.json");
  const latestReceipt = fs.existsSync(receiptPath)
    ? JSON.parse(fs.readFileSync(receiptPath, "utf8"))
    : null;

  const payload = { overlayDir, meta, latestReceipt };
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`Overlay: ${slug} -> ${overlayDir}`);
    console.log(`Target: ${meta.targetDir || "unknown"}`);
    console.log(`Latest receipt: ${latestReceipt ? `${latestReceipt.status} (${latestReceipt.generatedAt})` : "none"}`);
  }
  return 0;
}

function removeOverlay(slug) {
  const overlayDir = getOverlayDir(slug);
  if (!fs.existsSync(overlayDir)) {
    console.error(`[omni overlay] Overlay not found: ${slug}`);
    return 1;
  }
  fs.rmSync(overlayDir, { recursive: true, force: true });
  console.log(`Removed overlay: ${slug}`);
  return 0;
}

function printHelp() {
  console.log(`Usage:
  omni overlay list [--json]
  omni overlay show <slug> [--json]
  omni overlay init [target_dir] --project <slug>
  omni overlay export <slug> [--out <bundle.json>]
  omni overlay import <bundle.json> [--target <target_dir>] [--project <slug>]
  omni overlay rm <slug>`);
}

export function runOverlay(args = []) {
  const sub = args[0] || "list";
  const json = args.includes("--json");

  if (sub === "-h" || sub === "--help" || sub === "help") {
    printHelp();
    return 0;
  }

  try {
    if (sub === "list") return listOverlays(json);
    if (sub === "show") return showOverlay(args[1], json);
    if (sub === "rm" || sub === "remove") return removeOverlay(args[1]);
    if (sub === "export") {
      const slug = validateSlug(args[1]);
      let outPath = `${slug}.omni-overlay.json`;
      for (let i = 2; i < args.length; i++) {
        if (args[i] === "--out" && args[i + 1]) outPath = args[++i];
        else if (args[i].startsWith("--out=")) outPath = args[i].slice("--out=".length);
      }
      exportOverlayBundle({ overlayDir: getOverlayDir(slug), slug, outPath });
      return 0;
    }
    if (sub === "import") {
      const bundlePath = args[1];
      if (!bundlePath) throw new Error("Bundle path is required: omni overlay import <bundle.json>");
      let targetDirOverride = "";
      let slugOverride = "";
      for (let i = 2; i < args.length; i++) {
        if (args[i] === "--target" && args[i + 1]) targetDirOverride = args[++i];
        else if (args[i].startsWith("--target=")) targetDirOverride = args[i].slice("--target=".length);
        else if (args[i] === "--project" && args[i + 1]) slugOverride = validateSlug(args[++i]);
        else if (args[i].startsWith("--project=")) slugOverride = validateSlug(args[i].slice("--project=".length));
      }
      importOverlayBundle({ bundlePath, targetDirOverride, slugOverride, getOverlayDirFn: getOverlayDir });
      return 0;
    }
    if (sub === "init") {
      let targetArg = ".";
      let projectSlug = "";
      for (let i = 1; i < args.length; i++) {
        if (args[i] === "--project" && args[i + 1]) projectSlug = args[++i];
        else if (args[i].startsWith("--project=")) projectSlug = args[i].slice("--project=".length);
        else if (!args[i].startsWith("-")) targetArg = args[i];
      }
      const targetDir = path.resolve(process.cwd(), targetArg);
      const slug = validateSlug(projectSlug || path.basename(targetDir));
      const scanResult = scanProject(targetDir);
      const created = createOverlay({ slug, targetDir, scanResult });
      console.log(`✅ [OMNI OVERLAY] Created/updated shadow overlay '${slug}' at ${created.overlayDir}`);
      return 0;
    }
  } catch (err) {
    console.error(`[omni overlay] ${err.message}`);
    return 1;
  }

  printHelp();
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runOverlay(process.argv.slice(2)));
}
