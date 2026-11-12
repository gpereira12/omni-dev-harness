#!/usr/bin/env bash
set -euo pipefail

# 📐 Omni Module Budget Guard
# Sensor de integridade e tamanho de módulos:
# 1. Limite de Linhas por Arquivo (LOC Budget: aviso em > 180, bloqueio em > 250)
# 2. Prevenção de Arquivos Monolíticos (God Files / God Classes)

MAX_LINES="${MAX_LINES:-250}"
WARN_LINES="${WARN_LINES:-180}"
MODE="${1:---changed}"
FAILED=0

echo "📐 [MODULE BUDGET] Verificando limites de tamanho de arquivos (Teto: ${MAX_LINES} LOC)..."

get_files() {
  if [ "$MODE" = "--all" ]; then
    find src/ -type f 2>/dev/null | grep -E '\.(ts|js|tsx|jsx|go|py|rs)$' || true
  else
    # Apenas arquivos novos ou modificados
    {
      git diff --name-only --cached 2>/dev/null || true
      git diff --name-only HEAD 2>/dev/null || true
      git status -s 2>/dev/null | awk '{print $2}' || true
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
  LOC=$(grep -cve '^\s*$' "$file" || true)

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
