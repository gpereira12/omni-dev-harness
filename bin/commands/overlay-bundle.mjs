import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function computeFilesDigest(slug, files) {
  const ordered = {};
  for (const key of Object.keys(files).toSorted()) {
    ordered[key] = files[key];
  }
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ slug, files: ordered }))
    .digest("hex");
}

function collectRuleFiles(overlayDir, files) {
  const rulesDir = path.join(overlayDir, "ast-grep-rules");
  if (!fs.existsSync(rulesDir)) return;
  for (const entry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
    const isRule = entry.isFile() && (entry.name.endsWith(".yml") || entry.name.endsWith(".yaml"));
    if (isRule) {
      files[`ast-grep-rules/${entry.name}`] = fs.readFileSync(
        path.join(rulesDir, entry.name),
        "utf8",
      );
    }
  }
}

function collectSkillFiles(overlayDir, files) {
  const skillsDir = path.join(overlayDir, "skills");
  if (!fs.existsSync(skillsDir)) return;
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(skillsDir, entry.name, "SKILL.md");
    if (fs.existsSync(skillFile) && fs.statSync(skillFile).isFile()) {
      files[`skills/${entry.name}/SKILL.md`] = fs.readFileSync(skillFile, "utf8");
    }
  }
}

function collectOverlayFiles(overlayDir) {
  const files = {};
  for (const name of ["AGENTS.md", "oxlint.override.json"]) {
    const abs = path.join(overlayDir, name);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      files[name] = fs.readFileSync(abs, "utf8");
    }
  }
  collectRuleFiles(overlayDir, files);
  collectSkillFiles(overlayDir, files);
  return files;
}

function isSafeRelativeKey(relKey) {
  if (!relKey || typeof relKey !== "string") return false;
  if (path.isAbsolute(relKey) || relKey.includes("\\")) return false;
  return !relKey.split("/").some((p) => p === "" || p === "." || p === "..");
}

function readAndVerifyBundle(bundlePath) {
  const absBundle = path.resolve(process.cwd(), bundlePath);
  if (!fs.existsSync(absBundle)) {
    throw new Error(`Bundle file not found: ${absBundle}`);
  }
  const bundle = JSON.parse(fs.readFileSync(absBundle, "utf8"));
  if (
    !bundle ||
    typeof bundle.slug !== "string" ||
    !bundle.files ||
    typeof bundle.files !== "object"
  ) {
    throw new Error("Invalid overlay bundle format.");
  }
  if (bundle.sha256 !== computeFilesDigest(bundle.slug, bundle.files)) {
    throw new Error("Bundle integrity check failed (sha256 mismatch).");
  }
  return bundle;
}

export function exportOverlayBundle({ overlayDir, slug, outPath }) {
  if (!fs.existsSync(overlayDir)) {
    throw new Error(`Overlay not found: ${slug} (${overlayDir})`);
  }

  const metaPath = path.join(overlayDir, "overlay.json");
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : { slug };
  const files = collectOverlayFiles(overlayDir);
  const sha256 = computeFilesDigest(slug, files);

  const bundle = {
    schemaVersion: "1.0.0",
    slug,
    exportedAt: new Date().toISOString(),
    meta,
    files,
    sha256,
  };
  const jsonText = `${JSON.stringify(bundle, null, 2)}\n`;
  if (!outPath || outPath === "-") {
    process.stdout.write(jsonText);
    return { bundle, outPath: "-" };
  }

  const absOut = path.resolve(process.cwd(), outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, jsonText, "utf8");
  process.stdout.write(`✅ [OMNI OVERLAY] Exported '${slug}' bundle to ${absOut}\n`);
  return { bundle, outPath: absOut };
}

function writeBundleFiles(overlayDir, files) {
  for (const [relKey, content] of Object.entries(files)) {
    if (!isSafeRelativeKey(relKey) || typeof content !== "string") {
      throw new Error(`Unsafe or invalid bundle file key: ${relKey}`);
    }
    const dest = path.join(overlayDir, relKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
}

export function importOverlayBundle({
  bundlePath,
  targetDirOverride,
  slugOverride,
  getOverlayDirFn,
}) {
  const bundle = readAndVerifyBundle(bundlePath);
  const resolvedSlug = slugOverride || bundle.slug;
  const overlayDir = getOverlayDirFn(resolvedSlug);

  for (const sub of ["ast-grep-rules", "skills", "reports"]) {
    fs.mkdirSync(path.join(overlayDir, sub), { recursive: true });
  }
  writeBundleFiles(overlayDir, bundle.files);

  const resolvedTarget = targetDirOverride
    ? path.resolve(process.cwd(), targetDirOverride)
    : bundle.meta?.targetDir || "";
  const nextMeta = {
    schemaVersion: "1.0.0",
    ...bundle.meta,
    slug: resolvedSlug,
    mode: "overlay",
    targetDir: resolvedTarget,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(overlayDir, "overlay.json"),
    `${JSON.stringify(nextMeta, null, 2)}\n`,
    "utf8",
  );

  process.stdout.write(`✅ [OMNI OVERLAY] Imported '${resolvedSlug}' to ${overlayDir}\n`);
  return { overlayDir, slug: resolvedSlug, meta: nextMeta };
}
