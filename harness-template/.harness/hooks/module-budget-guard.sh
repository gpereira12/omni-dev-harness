#!/usr/bin/env bash
set -euo pipefail

# 📐 Omni Module Budget Guard
# Sensor de integridade e tamanho de módulos:
# 1. Limite de Linhas por Arquivo (LOC Budget: aviso em > 180, bloqueio em > 250)
# 2. Prevenção de Arquivos Monolíticos (God Files / God Classes)

MAX_LINES="${MAX_LINES:-250}"
WARN_LINES="${WARN_LINES:-180}"
MODE="--changed"
STRICT="${OMNI_STRICT:-0}"
FAILED=0

for arg in "$@"; do
  case "$arg" in
    --all) MODE="--all" ;;
    --changed) MODE="--changed" ;;
    --strict) STRICT=1 ;;
  esac
done

echo "📐 [MODULE BUDGET] Verificando limites de tamanho de arquivos (Teto: ${MAX_LINES} LOC, strict=$STRICT)..."

get_files() {
  if [ "$MODE" = "--all" ]; then
    [ -d "src" ] || return 0
    find src/ -type f | grep -E '\.(ts|js|tsx|jsx|go|py|rs)$' || true
  else
    if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
      if [ "$STRICT" -eq 1 ]; then
        echo "❌ [MODULE BUDGET] Diretório atual não é um repositório git válido (fail-closed)." >&2
        return 1
      fi
      return 0
    fi
    local has_head=0
    if git rev-parse --verify HEAD >/dev/null 2>&1; then
      has_head=1
    fi
    {
      git diff --name-only --cached
      [ "$has_head" -eq 1 ] && git diff --name-only HEAD
      git ls-files --others --exclude-standard
    } | sort -u | grep -E '\.(ts|js|tsx|jsx|go|py|rs)$' || true
  fi
}

FILES=$(get_files)

if [ -z "$FILES" ]; then
  echo "✅ Nenhum arquivo relevante para auditoria de tamanho de módulo."
  exit 0
fi

echo "📋 Analisando arquivos..."
OVERSIZED_FILES=()
WARNING_FILES=()

for file in $FILES; do
  [ -f "$file" ] || continue
  # Ignora testes, tipos gerados e fixtures
  if echo "$file" | grep -qE "(\.test\.|\.spec\.|__tests__|fixtures|\.d\.ts|\.gen\.|\.generated\.)"; then
    continue
  fi

  # Conta apenas linhas de código não vazias
  LOC=$(awk 'NF{c++} END{print c+0}' "$file")

  if [ "$LOC" -gt "$MAX_LINES" ]; then
    OVERSIZED_FILES+=("$file ($LOC linhas)")
    FAILED=1
  elif [ "$LOC" -gt "$WARN_LINES" ]; then
    WARNING_FILES+=("$file ($LOC linhas)")
  fi
done

if [ ${#WARNING_FILES[@]} -gt 0 ]; then
  echo "⚠️ [AVISO BUDGET] Os seguintes arquivos estão próximos do limite de tamanho recomendado (> ${WARN_LINES} LOC):"
  for item in "${WARNING_FILES[@]}"; do
    echo "   🔸 $item"
  done
  echo "💡 Considere decompor em sub-handlers, use-cases ou helpers isolados."
fi

if [ "$FAILED" -ne 0 ]; then
  echo "❌ [ERRO BUDGET] Os seguintes arquivos violaram o teto estrito de tamanho (> ${MAX_LINES} LOC):"
  for item in "${OVERSIZED_FILES[@]}"; do
    echo "   🚫 $item"
  done
  echo ""
  echo "🚫 [MODULE BUDGET] Arquivos monolíticos detectados. É proibido criar arquivos com mais de ${MAX_LINES} linhas."
  echo "💡 Divida as responsabilidades respeitando SRP e Clean Architecture antes do handoff."
  exit 1
fi

echo "✅ [MODULE BUDGET] Todos os módulos respeitam o orçamento de tamanho!"
exit 0
