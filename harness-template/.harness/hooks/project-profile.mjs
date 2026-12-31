// Omni project profile resolver & source path classifier. Zero deps.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_PROFILE, PROFILE_SPECS } from "./project-profile-specs.mjs";

export const AUDITABLE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".vue",
  ".css",
  ".scss",
  ".njk",
  ".py",
  ".php",
  ".go",
  ".cs",
  ".rs",
]);

const EXCLUDED_SEGMENTS = [
  "/.git/",
  "/node_modules/",
  "/dist/",
  "/build/",
  "/.next/",
  "/coverage/",
  "/vendor/",
  "/target/",
  "/.planning/",
  "/knowledge/",
  "/docs/",
  "/.harness/",
  "/.agents/",
  "/.claude/",
  "/.system_generated/",
  "/brain/",
  "/scratch/",
  "/migrations/",
  "/baselines/",
  "/fixtures/",
];

const GENERATED_SUFFIXES = [
  ".d.ts",
  "/api/v1/schema.ts",
  "/api-schema.ts",
  "/infra/database/types.ts",
];

const TEST_FILE_RE = /\.(?:test|spec)\.[a-z0-9]+$/iu;

export function normalizePosix(filePath) {
  return String(filePath || "").replaceAll("\\", "/");
}

export function overlayBaseDir(env = process.env) {
  return env.OMNI_OVERLAY_DIR || path.join(os.homedir(), ".argus", "overlays");
}

function isGeneratedFile(normLower) {
  if (normLower.includes(".gen.") || normLower.includes(".generated.")) return true;
  return GENERATED_SUFFIXES.some((suffix) => normLower.endsWith(suffix));
}

export function classifyPath(absPath) {
  const normPath = normalizePosix(absPath);
  const ext = path.extname(normPath).toLowerCase();
  if (!AUDITABLE_EXTS.has(ext)) return { auditable: false, isTest: false, ext, normPath };

  const normLower = normPath.toLowerCase();
  const excluded = EXCLUDED_SEGMENTS.some((seg) => normLower.includes(seg));
  if (excluded || isGeneratedFile(normLower)) {
    return { auditable: false, isTest: false, ext, normPath };
  }

  const isTest =
    normLower.includes("/__tests__/") ||
    normLower.includes("/tests/") ||
    TEST_FILE_RE.test(normLower);
  return { auditable: true, isTest, ext, normPath };
}

function readOverlayMaxLoc(overlaySlug, env) {
  if (!overlaySlug) return null;
  const metaPath = path.join(overlayBaseDir(env), overlaySlug, "overlay.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const candidate = Number(parsed?.maxLoc);
    return Number.isInteger(candidate) && candidate > 0 ? candidate : null;
  } catch {
    return null;
  }
}

function matchProfileSpec(normPath) {
  for (const spec of PROFILE_SPECS) {
    const match = spec.pattern.exec(normPath);
    if (match) {
      return { spec, repoRoot: normPath.slice(0, match.index + match[0].length) };
    }
  }
  return null;
}

export function resolveProjectProfile(absPath, env = process.env) {
  const normPath = normalizePosix(absPath);
  const hit = matchProfileSpec(normPath);
  const base = hit
    ? {
        id: hit.spec.id,
        overlaySlug: hit.spec.overlaySlug,
        maxLoc: hit.spec.maxLoc,
        concordiaRepo: hit.spec.concordiaRepo,
        repoRoot: hit.repoRoot,
        dsRules: [...hit.spec.dsRules],
      }
    : { ...DEFAULT_PROFILE, dsRules: [...DEFAULT_PROFILE.dsRules] };

  const envMax = Number.parseInt(env.OMNI_MAX_LOC ?? "", 10);
  if (Number.isInteger(envMax) && envMax > 0) {
    base.maxLoc = envMax;
    return base;
  }
  const overlayMax = readOverlayMaxLoc(base.overlaySlug, env);
  if (overlayMax !== null) base.maxLoc = overlayMax;
  return base;
}
