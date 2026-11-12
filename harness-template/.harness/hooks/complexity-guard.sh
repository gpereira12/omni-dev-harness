#!/usr/bin/env bash
set -euo pipefail

# 🧠 Omni Complexity Guard
# Complexidade Ciclomática (McCabe) sobre arquivos ALTERADOS (adoção progressiva).
# Limites: M < 5 (ideal) | M 5-7 (aviso) | M >= 8 (bloqueante).
#
# Fonte da verdade:
#   1. ESLint (AST real) se o projeto tiver ESLint configurado.
#   2. Heurística embutida (contagem de bifurcações) apenas quando ESLint não existe.

MAX_COMPLEXITY="${MAX_COMPLEXITY:-8}"
WARN_COMPLEXITY="${WARN_COMPLEXITY:-5}"
FAILED=0

echo "🧠 [COMPLEXITY GUARD] Auditando complexidade ciclomática em arquivos alterados..."

CHANGED_FILES="$(
  {
    git diff --name-only --cached 2>/dev/null || true
    git diff --name-only HEAD 2>/dev/null || true
    git ls-files --others --exclude-standard 2>/dev/null || true
  } | sort -u | grep -E '\.(ts|tsx|js|jsx)$' | grep -vE '(\.test\.|\.spec\.|\.d\.ts$|__tests__)' || true
)"

EXISTING_FILES=""
for f in $CHANGED_FILES; do
  [ -f "$f" ] && EXISTING_FILES="$EXISTING_FILES $f"
done

if [ -z "${EXISTING_FILES// /}" ]; then
  echo "✅ Nenhum arquivo JS/TS de produção alterado."
  exit 0
fi

HAS_ESLINT=0
if [ -f "package.json" ] && grep -q '"eslint"' package.json 2>/dev/null && command -v npx >/dev/null 2>&1; then
  HAS_ESLINT=1
fi

if [ "$HAS_ESLINT" -eq 1 ]; then
  echo "ℹ️ ESLint detectado (AST real). Limite bloqueante: M >= $MAX_COMPLEXITY."
  # shellcheck disable=SC2086
  if ! npx --no-install eslint --rule "complexity: [\"error\", $((MAX_COMPLEXITY - 1))]" $EXISTING_FILES; then
    echo "❌ [ERRO COMPLEXIDADE] ESLint encontrou funções com M >= $MAX_COMPLEXITY."
    FAILED=1
  fi
else
  echo "ℹ️ ESLint ausente. Usando heurística de bifurcações (aproximação, não AST)."
  CHANGED_FILES="$EXISTING_FILES" MAX_COMPLEXITY="$MAX_COMPLEXITY" WARN_COMPLEXITY="$WARN_COMPLEXITY" node -e '
    const fs = require("fs");
    const files = (process.env.CHANGED_FILES || "").split(/\s+/).filter(Boolean);
    const MAX = Number(process.env.MAX_COMPLEXITY);
    const WARN = Number(process.env.WARN_COMPLEXITY);
    // Bifurcações: if/for/while/catch/case, &&, ||, ??, ternário.
    // Exclui optional chaining (?.) e propriedades opcionais TS (?:).
    const BRANCH = /\b(if|for|while|catch|case)\b|&&|\|\||\?\?|\?(?![.:?])/g;
    const FUNC_DECL = /^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/;
    const FUNC_EXPR = /^(?:export\s+)?(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/;
    let violations = 0;

    const report = (fn, file) => {
      if (!fn) return;
      if (fn.m >= MAX) {
        console.log(`   ❌ [M≈${fn.m}] ${fn.name} em ${file}:${fn.line}`);
        violations++;
      } else if (fn.m >= WARN) {
        console.log(`   ⚠️ [M≈${fn.m}] ${fn.name} em ${file}:${fn.line}`);
      }
    };

    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      let current = null;
      lines.forEach((raw, idx) => {
        const line = raw.trim();
        if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) return;
        const match = line.match(FUNC_DECL) || line.match(FUNC_EXPR);
        if (match) {
          report(current, file);
          current = { name: match[1], line: idx + 1, m: 1 };
        }
        if (current) current.m += (line.match(BRANCH) || []).length;
      });
      report(current, file);
    }
    process.exit(violations > 0 ? 1 : 0);
  ' || {
    echo "❌ [ERRO COMPLEXIDADE] Funções com M >= $MAX_COMPLEXITY (heurística)."
    FAILED=1
  }
fi

# CRAP não é calculado aqui: exige cobertura POR FUNÇÃO (relatório de coverage).
# É responsabilidade do agente Hardening, usando o relatório do test runner.

if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [COMPLEXITY GUARD] FALHOU. Decomponha em funções menores (early returns, lookup tables, Strategy)."
  exit 1
fi

echo "✅ [COMPLEXITY GUARD] Complexidade dentro dos limites."
exit 0
