import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanProject } from "./scan.mjs";
import { exportOverlayBundle, importOverlayBundle } from "./overlay-bundle.mjs";

const ROOT_DIR = path.resolve(import.meta.dirname, "../..");

export function getOverlayBaseDir() {
  return process.env.OMNI_OVERLAY_DIR || path.join(os.homedir(), ".argus", "overlays");
}

export function validateSlug(slug) {
  if (!slug || typeof slug !== "string") {
    throw new Error("Overlay project slug is required (--project <slug>).");
  }
  if (!/^[a-zA-Z0-9._-]+$/u.test(slug) || slug === "." || slug === "..") {
    throw new Error(`Invalid overlay slug "${slug}". Use only [a-zA-Z0-9._-].`);
  }
  return slug;
}

export const getOverlayDir = (slug) => path.join(getOverlayBaseDir(), validateSlug(slug));

function writeIfMissing(filePath, content) {
  if (fs.existsSync(filePath)) return;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function createOverlay({ slug, targetDir, scanResult }) {
  const overlayDir = getOverlayDir(slug);
  const rulesDir = path.join(overlayDir, "ast-grep-rules");
  const reportsDir = path.join(overlayDir, "reports");
  fs.mkdirSync(rulesDir, { recursive: true });
  fs.mkdirSync(reportsDir, { recursive: true });

  const now = new Date().toISOString();
  const overlayJsonPath = path.join(overlayDir, "overlay.json");
  const meta = {
    schemaVersion: "1.0.0",
    slug,
    targetDir,
    mode: "overlay",
    stacks: scanResult.stacks,
    validators: scanResult.applicableValidators,
    createdAt: now,
    updatedAt: now,
  };
  writeIfMissing(overlayJsonPath, `${JSON.stringify(meta, null, 2)}\n`);

  const tplPath = path.join(ROOT_DIR, "harness-template/AGENTS.md.template");
  const agents = fs.existsSync(tplPath)
    ? fs.readFileSync(tplPath, "utf8").replaceAll("{{PROJECT_NAME}}", slug)
    : `# AGENTS.md — ${slug}\n`;
  writeIfMissing(path.join(overlayDir, "AGENTS.md"), agents);
  writeIfMissing(
    path.join(overlayDir, "oxlint.override.json"),
    `${JSON.stringify({ rules: {} }, null, 2)}\n`,
  );

  for (const skill of ["design-principles", "project-goals", "empirical-research"]) {
    const src = path.join(ROOT_DIR, "harness-template/.harness/skills", skill, "SKILL.md");
    if (fs.existsSync(src))
      writeIfMissing(
        path.join(overlayDir, "skills", skill, "SKILL.md"),
        fs.readFileSync(src, "utf8"),
      );
  }
  return { overlayDir, overlayJsonPath, rulesDir, reportsDir };
}

const readReceipt = (dir) =>
  readJsonSafe(path.join(dir, "reports", "verification-receipt.json"), null);

function formatOverlayLine(ov) {
  const target = ov.targetDir || ov.targetRepo || ov.targetRoot || "unknown";
  const receipt = ov.latestReceipt
    ? ` [receipt: ${ov.latestReceipt.status} @ ${ov.latestReceipt.generatedAt}]`
    : " [receipt: none]";
  return `- ${ov.slug} (${target})${receipt}\n`;
}

function listOverlays(json) {
  const baseDir = getOverlayBaseDir();
  if (!fs.existsSync(baseDir)) {
    process.stdout.write(
      json ? `${JSON.stringify({ overlays: [] }, null, 2)}\n` : "No overlays found.\n",
    );
    return 0;
  }
  const overlays = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      const dir = path.join(baseDir, e.name);
      return {
        slug: e.name,
        ...readJsonSafe(path.join(dir, "overlay.json"), { slug: e.name }),
        latestReceipt: readReceipt(dir),
      };
    });
  if (json) {
    process.stdout.write(`${JSON.stringify({ overlays }, null, 2)}\n`);
    return 0;
  }
  process.stdout.write(
    overlays.length === 0 ? "No overlays found.\n" : overlays.map(formatOverlayLine).join(""),
  );
  return 0;
}

function showOverlay(slug, json) {
  const overlayDir = getOverlayDir(slug);
  if (!fs.existsSync(overlayDir)) {
    process.stderr.write(`[omni overlay] Overlay not found: ${slug}\n`);
    return 1;
  }
  const meta = readJsonSafe(path.join(overlayDir, "overlay.json"), { slug });
  const latestReceipt = readReceipt(overlayDir);
  if (json) {
    process.stdout.write(`${JSON.stringify({ overlayDir, meta, latestReceipt }, null, 2)}\n`);
    return 0;
  }
  const statusText = latestReceipt
    ? `${latestReceipt.status} (${latestReceipt.generatedAt})`
    : "none";
  process.stdout.write(
    `Overlay: ${slug} -> ${overlayDir}\nTarget: ${meta.targetDir || meta.targetRepo || meta.targetRoot || "unknown"}\nLatest receipt: ${statusText}\n`,
  );
  return 0;
}

function removeOverlay(slug) {
  const overlayDir = getOverlayDir(slug);
  if (!fs.existsSync(overlayDir)) {
    process.stderr.write(`[omni overlay] Overlay not found: ${slug}\n`);
    return 1;
  }
  fs.rmSync(overlayDir, { recursive: true, force: true });
  process.stdout.write(`Removed overlay: ${slug}\n`);
  return 0;
}

function extractFlag(args, flag) {
  for (let i = 1; i < args.length; i++) {
    if (args[i] === flag && args[i + 1]) return args[i + 1];
    if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
  }
  return "";
}

function handleExport(args) {
  const slug = validateSlug(args[1]);
  const outPath = extractFlag(args, "--out") || `${slug}.omni-overlay.json`;
  exportOverlayBundle({ overlayDir: getOverlayDir(slug), slug, outPath });
  return 0;
}

function handleImport(args) {
  const bundlePath = args[1];
  if (!bundlePath) throw new Error("Bundle path is required: omni overlay import <bundle.json>");
  const targetDirOverride = extractFlag(args, "--target");
  const slugRaw = extractFlag(args, "--project");
  importOverlayBundle({
    bundlePath,
    targetDirOverride,
    slugOverride: slugRaw ? validateSlug(slugRaw) : "",
    getOverlayDirFn: getOverlayDir,
  });
  return 0;
}

function handleInit(args) {
  const targetArg =
    args.slice(1).find((a, idx, arr) => !a.startsWith("-") && arr[idx - 1] !== "--project") || ".";
  const projectSlug = extractFlag(args, "--project");
  const targetDir = path.resolve(process.cwd(), targetArg);
  const slug = validateSlug(projectSlug || path.basename(targetDir));
  const created = createOverlay({ slug, targetDir, scanResult: scanProject(targetDir) });
  process.stdout.write(
    `✅ [OMNI OVERLAY] Created/updated shadow overlay '${slug}' at ${created.overlayDir}\n`,
  );
  return 0;
}

const HELP_TEXT = `Usage:
  omni overlay list [--json]
  omni overlay show <slug> [--json]
  omni overlay init [target_dir] --project <slug>
  omni overlay export <slug> [--out <bundle.json>]
  omni overlay import <bundle.json> [--target <target_dir>] [--project <slug>]
  omni overlay rm <slug>\n`;

const COMMAND_HANDLERS = {
  list: (_args, json) => listOverlays(json),
  show: (args, json) => showOverlay(args[1], json),
  rm: (args) => removeOverlay(args[1]),
  remove: (args) => removeOverlay(args[1]),
  export: (args) => handleExport(args),
  import: (args) => handleImport(args),
  init: (args) => handleInit(args),
};

const HELP_ALIASES = new Set(["-h", "--help", "help"]);

export function runOverlay(args = []) {
  const sub = args[0] || "list";
  if (HELP_ALIASES.has(sub)) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  const handler = COMMAND_HANDLERS[sub];
  if (!handler) {
    process.stdout.write(HELP_TEXT);
    return 1;
  }
  try {
    return handler(args, args.includes("--json"));
  } catch (err) {
    process.stderr.write(`[omni overlay] ${err.message}\n`);
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runOverlay(process.argv.slice(2)));
}
