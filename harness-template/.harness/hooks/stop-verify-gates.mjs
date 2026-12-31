// Deterministic verification gates executed by stop-verify.mjs. Zero deps.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { overlayBaseDir } from "./project-profile.mjs";
import { evaluateWrite } from "./write-guard.mjs";

const CORE_AST_RULES_DIR = path.resolve(import.meta.dirname, "../../../validators/ast-grep-rules");
const CONCORDIA_TIMEOUT_MS = 8000;

function gitHeadContent(absPath) {
  const rootRes = spawnSync("git", ["-C", path.dirname(absPath), "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    timeout: 2000,
  });
  if (rootRes.status !== 0) return null;
  const root = rootRes.stdout.trim();
  const rel = path.relative(root, absPath).replaceAll("\\", "/");
  const showRes = spawnSync("git", ["-C", root, "show", `HEAD:${rel}`], {
    encoding: "utf8",
    timeout: 2000,
  });
  return showRes.status === 0 ? showRes.stdout : null;
}

export function runWriteGuardGate(files, env) {
  const findings = [];
  for (const absPath of files) {
    if (!fs.existsSync(absPath)) continue;
    const res = evaluateWrite({
      absPath,
      existingContent: gitHeadContent(absPath),
      nextContent: fs.readFileSync(absPath, "utf8"),
      env,
    });
    if (!res.deny) continue;
    const base = path.basename(absPath);
    findings.push(...res.violations.map((v) => `[write-guard:${v.id}] ${base}: ${v.message}`));
  }
  return { id: "omni-write-guard", status: findings.length === 0 ? "pass" : "fail", findings };
}

function listRuleFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .toSorted()
    .map((f) => path.join(dir, f));
}

function collectAstFindings(ruleFile, files) {
  const res = spawnSync("sg", ["scan", "-r", ruleFile, "--json=compact", ...files], {
    encoding: "utf8",
    timeout: 4000,
  });
  const text = (res.stdout || "").trim();
  if (!text.startsWith("[")) return [];
  return JSON.parse(text)
    .filter((m) => ["error", "warning"].includes(String(m.severity || "warning").toLowerCase()))
    .map((m) => `[ast-grep:${m.ruleId}] ${path.basename(m.file || "")}: ${m.message || ""}`);
}

export function runAstGrepGate({ files, overlaySlug, env }) {
  const sgProbe = spawnSync("which", ["sg"], { encoding: "utf8", timeout: 1000 });
  if (sgProbe.status !== 0) return { id: "ast-grep", status: "skipped", findings: [] };

  const overlayRules = overlaySlug
    ? listRuleFiles(path.join(overlayBaseDir(env), overlaySlug, "ast-grep-rules"))
    : [];
  const ruleFiles = [...listRuleFiles(CORE_AST_RULES_DIR), ...overlayRules];
  if (ruleFiles.length === 0) return { id: "ast-grep", status: "skipped", findings: [] };

  const findings = ruleFiles.flatMap((rf) => collectAstFindings(rf, files));
  return { id: "ast-grep", status: findings.length === 0 ? "pass" : "fail", findings };
}

function resolveConcordiaBin(repoRoot, env) {
  const binRel = "mcp/mcp-immaculata/tools/concordia-check/target/release/concordia-check";
  const candidates = [
    env.CONCORDIA_CHECK_BIN,
    path.resolve(repoRoot, "..", binRel),
    path.resolve(repoRoot, "../../immaculata", binRel),
    path.resolve(repoRoot, "../../../immaculata", binRel),
    "/usr/local/bin/concordia-check",
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function filterConcordiaErrors(stdout, relSet) {
  const parsed = JSON.parse(stdout);
  const violations = Array.isArray(parsed.violations) ? parsed.violations : [];
  return violations
    .filter((v) => String(v.severity || "").toLowerCase() === "error" && relSet.has(v.file))
    .map((v) => `[concordia-check:${v.rule}] ${v.file}:${v.line || 0} ${v.message || ""}`);
}

function buildConcordiaArgs(profile, relFiles) {
  const args = ["--root", profile.repoRoot, "standards", "--repo", profile.concordiaRepo, "--json"];
  if (profile.concordiaRepo === "app" || profile.concordiaRepo === "api") {
    args.push("--files", relFiles.join(","));
  }
  return args;
}

export function runConcordiaGate(profile, files, env) {
  if (!profile.concordiaRepo || !profile.repoRoot) return null;
  const bin = resolveConcordiaBin(profile.repoRoot, env);
  if (!bin) return { id: "concordia-check", status: "skipped", findings: [] };

  const relFiles = files.map((f) => path.relative(profile.repoRoot, f).replaceAll("\\", "/"));
  const res = spawnSync(bin, buildConcordiaArgs(profile, relFiles), {
    encoding: "utf8",
    timeout: CONCORDIA_TIMEOUT_MS,
  });
  if (res.error || !res.stdout) return { id: "concordia-check", status: "skipped", findings: [] };

  const findings = filterConcordiaErrors(res.stdout, new Set(relFiles));
  return { id: "concordia-check", status: findings.length === 0 ? "pass" : "fail", findings };
}
