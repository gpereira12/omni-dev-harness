#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Decision Guard — Sensor Determinístico Offline (Fail-Closed)
 *
 * Executa localmente em < 2s:
 * 1. Regras ast-grep (tipagem fraca, ternário aninhado, /no-comments, debug, tenant_id)
 * 2. Gitleaks (detecção de segredos e credenciais nos arquivos alterados)
 *
 * Política fail-closed: retorna exit 1 se houver violação ou binário ausente.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const startMs = Date.now();

function resolveBinary(candidates) {
  for (const bin of candidates) {
    const res = spawnSync(bin, ["--version"], { encoding: "utf8", stdio: "pipe" });
    if (res.status === 0) return bin;
    if (bin === "gitleaks") {
      const vRes = spawnSync(bin, ["version"], { encoding: "utf8", stdio: "pipe" });
      if (vRes.status === 0) return bin;
    }
  }
  return null;
}

function resolveRulesDir() {
  const candidates = [
    process.env.OMNI_AST_GREP_RULES_DIR,
    path.resolve(process.cwd(), ".harness/ast-grep-rules"),
    path.resolve(process.cwd(), "validators/ast-grep-rules"),
    path.resolve(__dirname, "../../../validators/ast-grep-rules"),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
      const ymls = fs.readdirSync(dir).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));
      if (ymls.length > 0) {
        return { dir, rules: ymls.sort().map((f) => path.join(dir, f)) };
      }
    }
  }
  return null;
}

function runGitLines(args) {
  const res = spawnSync("git", args, { encoding: "utf8", stdio: "pipe" });
  if (res.status !== 0) return [];
  return (res.stdout || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

function collectTargetFiles(cliArgs) {
  const explicit = cliArgs.filter((a) => !a.startsWith("-"));
  if (explicit.length > 0) {
    return [...new Set(explicit.map((p) => path.resolve(process.cwd(), p)))].filter(
      (p) => fs.existsSync(p) && fs.statSync(p).isFile()
    );
  }

  const inGit = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    encoding: "utf8",
    stdio: "pipe",
  });
  if (inGit.status !== 0) {
    console.error("❌ [DECISION GUARD] Diretório atual não é um repositório git válido (fail-closed).");
    process.exit(1);
  }

  const hasHead =
    spawnSync("git", ["rev-parse", "--verify", "HEAD"], { encoding: "utf8", stdio: "pipe" }).status === 0;

  const files = new Set([
    ...(hasHead ? runGitLines(["diff", "--name-only", "--diff-filter=ACMR", "HEAD"]) : []),
    ...runGitLines(["diff", "--name-only", "--cached", "--diff-filter=ACMR"]),
    ...runGitLines(["ls-files", "--others", "--exclude-standard"]),
  ]);

  return [...files]
    .map((rel) => path.resolve(process.cwd(), rel))
    .filter((abs) => fs.existsSync(abs) && fs.statSync(abs).isFile());
}

function runAstGrep(sgBin, rules, files) {
  let violations = 0;
  for (const rule of rules) {
    const res = spawnSync(sgBin, ["scan", "--rule", rule, ...files], {
      encoding: "utf8",
      stdio: "pipe",
    });
    if (res.status !== 0) {
      violations++;
      if (res.stdout) process.stderr.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
  }
  return violations;
}

function runGitleaks(gitleaksBin, files) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "omni-gitleaks-"));
  try {
    for (const absFile of files) {
      const rel = path.relative(process.cwd(), absFile);
      const safeRel = rel.startsWith("..") ? path.basename(absFile) : rel;
      const dest = path.join(tmpDir, safeRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(absFile, dest);
    }

    const res = spawnSync(gitleaksBin, ["dir", tmpDir, "--no-banner", "--redact"], {
      encoding: "utf8",
      stdio: "pipe",
    });

    if (res.status !== 0) {
      console.error("❌ [BLOCK] Gitleaks detectou segredo ou credencial hardcoded nos arquivos alterados:");
      if (res.stdout) process.stderr.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      return 1;
    }
    return 0;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const sgBin = resolveBinary(["ast-grep", "sg"]);
  if (!sgBin) {
    console.error("❌ [DECISION GUARD] Binário obrigatório 'ast-grep' (ou 'sg') não encontrado no PATH (fail-closed).");
    process.exit(1);
  }

  const gitleaksBin = resolveBinary(["gitleaks"]);
  if (!gitleaksBin) {
    console.error("❌ [DECISION GUARD] Binário obrigatório 'gitleaks' não encontrado no PATH (fail-closed).");
    process.exit(1);
  }

  const rulesInfo = resolveRulesDir();
  if (!rulesInfo) {
    console.error("❌ [DECISION GUARD] Diretório de regras ast-grep não encontrado (fail-closed).");
    process.exit(1);
  }

  const files = collectTargetFiles(process.argv.slice(2));
  if (files.length === 0) {
    console.log("✅ [DECISION GUARD] Nenhum arquivo alterado para auditar (0 violações).");
    process.exit(0);
  }

  const astViolations = runAstGrep(sgBin, rulesInfo.rules, files);
  const secretViolations = runGitleaks(gitleaksBin, files);
  const totalViolations = astViolations + secretViolations;
  const elapsedMs = Date.now() - startMs;

  if (totalViolations > 0) {
    console.error(
      `\n🔴 [DECISION GUARD] Bloqueado: ${totalViolations} categoria(s) de violação detectada(s) em ${elapsedMs}ms.`
    );
    process.exit(1);
  }

  console.log(
    `✅ [DECISION GUARD] Auditoria offline determinística aprovada (${files.length} arquivo(s), ${elapsedMs}ms).`
  );
  process.exit(0);
}

main();
