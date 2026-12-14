#!/usr/bin/env bash
set -euo pipefail

# 🧠 Omni Complexity Guard
# Complexidade Ciclomática (McCabe) sobre arquivos ALTERADOS (adoção progressiva).
# Limites: M <= 7 (bloqueia M >= 8; ideal M < 5).
#
# Fonte da verdade (ordem de prioridade):
#   1. oxlint (Rust AST, complexity <= 7)
#   2. ESLint (AST real) se oxlint não estiver disponível
#   3. Heurística embutida (apenas fora do modo --strict)

MAX_COMPLEXITY="${MAX_COMPLEXITY:-8}"
WARN_COMPLEXITY="${WARN_COMPLEXITY:-5}"
STRICT="${OMNI_STRICT:-0}"
for arg in "$@"; do
  case "$arg" in
    --strict) STRICT=1 ;;
  esac
done
FAILED=0

echo "🧠 [COMPLEXITY GUARD] Auditando complexidade ciclomática em arquivos alterados (strict=$STRICT)..."

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if [ "$STRICT" -eq 1 ]; then
    echo "❌ [COMPLEXITY GUARD] Diretório atual não é um repositório git válido (fail-closed)."
    exit 1
  fi
  echo "⏭️ Repositório git não detectado. Pulando."
  exit 0
fi

HAS_HEAD=0
if git rev-parse --verify HEAD >/dev/null 2>&1; then
  HAS_HEAD=1
fi

CHANGED_FILES="$(
  {
    git diff --name-only --cached
    [ "$HAS_HEAD" -eq 1 ] && git diff --name-only HEAD
    git ls-files --others --exclude-standard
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

MAX_ALLOWED=$((MAX_COMPLEXITY - 1))

if command -v oxlint >/dev/null 2>&1; then
  echo "ℹ️ oxlint detectado (prioridade 1, Rust AST). Limite: complexity <= $MAX_ALLOWED."
  OXLINT_TMP_CFG="$(mktemp /tmp/omni-oxlint-complexity-XXXXXX.json)"
  trap 'rm -f "$OXLINT_TMP_CFG"' EXIT
  printf '{"plugins":["eslint"],"rules":{"eslint/complexity":["error",{"max":%d}]}}\n' "$MAX_ALLOWED" > "$OXLINT_TMP_CFG"
  # shellcheck disable=SC2086
  if ! oxlint -c "$OXLINT_TMP_CFG" $EXISTING_FILES; then
    echo "❌ [ERRO COMPLEXIDADE] oxlint encontrou funções com complexity > $MAX_ALLOWED (M >= $MAX_COMPLEXITY)."
    FAILED=1
  fi
elif [ -f "package.json" ] && grep -q '"eslint"' package.json 2>/dev/null && command -v npx >/dev/null 2>&1; then
  echo "ℹ️ ESLint detectado (fallback). Limite bloqueante: M >= $MAX_COMPLEXITY."
  # shellcheck disable=SC2086
  if ! npx --no-install eslint --rule "complexity: [\"error\", $MAX_ALLOWED]" $EXISTING_FILES; then
    echo "❌ [ERRO COMPLEXIDADE] ESLint encontrou funções com M >= $MAX_COMPLEXITY."
    FAILED=1
  fi
else
  if [ "$STRICT" -eq 1 ]; then
    echo "❌ [COMPLEXITY GUARD] Nem oxlint nem ESLint disponíveis em modo strict (fail-closed)."
    exit 1
  fi
  echo "ℹ️ oxlint e ESLint ausentes. Usando heurística de bifurcações (aproximação, não AST)."
  CHANGED_FILES="$EXISTING_FILES" MAX_COMPLEXITY="$MAX_COMPLEXITY" WARN_COMPLEXITY="$WARN_COMPLEXITY" node -e '
    const fs = require("fs");
    const files = (process.env.CHANGED_FILES || "").split(/\s+/).filter(Boolean);
    const MAX = Number(process.env.MAX_COMPLEXITY);
    const WARN = Number(process.env.WARN_COMPLEXITY);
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

if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [COMPLEXITY GUARD] FALHOU. Decomponha em funções menores (early returns, lookup tables, Strategy)."
  exit 1
fi

echo "✅ [COMPLEXITY GUARD] Complexidade dentro dos limites."
exit 0
