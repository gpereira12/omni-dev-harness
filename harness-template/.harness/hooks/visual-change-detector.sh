#!/usr/bin/env bash
# Visual change detector — gate do hardening-sensor.
#
# Quando a mudança é VISUAL (frontend, i18n, contrato da API, ou backend que a UI renderiza),
# exige três evidências antes de dar a tarefa como pronta:
#   1. testes de UI criados ou alterados (render/component/e2e);
#   2. um roteiro de teste visual em .harness/reports/visual-test-<branch>.md
#      (gerado pelo agente visual-qa a partir de .harness/configs/visual-test-plan.template.md);
#   3. capturas reais Desktop (1280x800) e Mobile (390x844) em .planning/evidence/<SPEC_ID ou BRANCH>/.
#
# Padrões por projeto em .harness/configs/visual-paths.conf (uma regra por linha):
#   visual:<regex>   arquivo que muda o que o usuário vê
#   test:<regex>     arquivo que conta como teste visual
#   ignore:<regex>   nunca conta (ex.: arquivos gerados que não são UI)
# Sem o arquivo, valem os padrões genéricos abaixo.
#
# Variáveis: HARNESS_BASE (ref base; padrão origin/develop, depois origin/main, depois main),
#            VISUAL_TEST_PLAN (caminho explícito do roteiro), SPEC_ID (ID explícito da spec),
#            VISUAL_SCREENSHOTS=skip (dispensa capturas somente se documentado no roteiro),
#            VISUAL_GATE=off (desliga com aviso).
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
CONF=".harness/configs/visual-paths.conf"

if [ "${VISUAL_GATE:-on}" = "off" ]; then
  echo "⚠️  VISUAL_GATE=off — gate visual desligado manualmente."
  exit 0
fi

base_ref() {
  for ref in "${HARNESS_BASE:-}" origin/develop origin/main main master; do
    [ -n "$ref" ] && git rev-parse --verify --quiet "$ref" >/dev/null && { echo "$ref"; return; }
  done
  echo "HEAD"
}
BASE="$(git merge-base "$(base_ref)" HEAD 2>/dev/null || echo HEAD)"

CHANGED="$( { git diff --name-only "$BASE"; git ls-files --others --exclude-standard; } | sort -u )"
[ -z "$CHANGED" ] && { echo "Nenhuma mudança — nada a verificar."; exit 0; }

VISUAL_RE=() ; TEST_RE=() ; IGNORE_RE=()
if [ -f "$CONF" ]; then
  while IFS= read -r line; do
    case "$line" in
      visual:*) VISUAL_RE+=("${line#visual:}") ;;
      test:*)   TEST_RE+=("${line#test:}") ;;
      ignore:*) IGNORE_RE+=("${line#ignore:}") ;;
    esac
  done < "$CONF"
fi
[ ${#VISUAL_RE[@]} -eq 0 ] && VISUAL_RE=(
  '\.(tsx|jsx|vue|svelte|astro|css|scss|html)$'
  '(^|/)(i18n|locales|translations)/'
  '(^|/)(components|screens|pages|app|views)/'
  'openapi.*\.(json|ya?ml)$'
)
[ ${#TEST_RE[@]} -eq 0 ] && TEST_RE=(
  '(^|/)__tests__/'
  '\.(test|spec)\.(t|j)sx?$'
  '(^|/)e2e/'
)

matches_any() { local f="$1"; shift; local re; for re in "$@"; do [[ "$f" =~ $re ]] && return 0; done; return 1; }

VISUAL_FILES=() ; TEST_FILES=()
while IFS= read -r f; do
  [ -z "$f" ] && continue
  [ ${#IGNORE_RE[@]} -gt 0 ] && matches_any "$f" "${IGNORE_RE[@]}" && continue
  if matches_any "$f" "${TEST_RE[@]}"; then TEST_FILES+=("$f"); continue; fi
  matches_any "$f" "${VISUAL_RE[@]}" && VISUAL_FILES+=("$f")
done <<< "$CHANGED"

if [ ${#VISUAL_FILES[@]} -eq 0 ]; then
  echo "Nenhuma mudança visual detectada."
  exit 0
fi

echo "Mudança VISUAL detectada em ${#VISUAL_FILES[@]} arquivo(s):"
printf '  - %s\n' "${VISUAL_FILES[@]}"

BRANCH="$(git rev-parse --abbrev-ref HEAD | tr '/' '-')"
PLAN="${VISUAL_TEST_PLAN:-.harness/reports/visual-test-${BRANCH}.md}"
FAIL=0

if [ ${#TEST_FILES[@]} -eq 0 ]; then
  echo "❌ Nenhum teste visual criado/alterado (render, component ou e2e) para a mudança acima."
  FAIL=1
else
  echo "✅ Testes visuais no diff:"; printf '  - %s\n' "${TEST_FILES[@]}"
fi

if [ ! -s "$PLAN" ]; then
  echo "❌ Falta o roteiro de teste visual: $PLAN"
  echo "   Gere com o agente visual-qa a partir de .harness/configs/visual-test-plan.template.md."
  FAIL=1
elif grep -q '<!-- TODO' "$PLAN"; then
  echo "❌ O roteiro $PLAN ainda tem seções <!-- TODO --> sem preencher."
  FAIL=1
else
  echo "✅ Roteiro de teste visual: $PLAN"
fi

EVIDENCE_ID="${SPEC_ID:-}"
[ -z "$EVIDENCE_ID" ] && EVIDENCE_ID="$(printf '%s\n%s\n' "$BRANCH" "$CHANGED" | grep -Eo 'SPEC-[0-9]+' | head -n1 || true)"
EVIDENCE_ID="${EVIDENCE_ID:-$BRANCH}"
EVIDENCE_DIR=".planning/evidence/${EVIDENCE_ID}"
if [ ! -s "${EVIDENCE_DIR}/desktop.png" ] && [ -s ".planning/evidence/${BRANCH}/desktop.png" ]; then
  EVIDENCE_DIR=".planning/evidence/${BRANCH}"
fi

if [ "${VISUAL_SCREENSHOTS:-on}" = "skip" ]; then
  if [ -s "$PLAN" ] && grep -qi 'VISUAL_SCREENSHOTS=skip' "$PLAN"; then
    echo "⚠️  VISUAL_SCREENSHOTS=skip documentado em $PLAN — capturas dispensadas."
  else
    echo "❌ VISUAL_SCREENSHOTS=skip exige justificativa explícita em $PLAN (cite VISUAL_SCREENSHOTS=skip)."
    FAIL=1
  fi
elif [ -s "${EVIDENCE_DIR}/desktop.png" ] && [ -s "${EVIDENCE_DIR}/mobile.png" ]; then
  echo "✅ Capturas visuais (Desktop + Mobile): ${EVIDENCE_DIR}/{desktop,mobile}.png"
else
  echo "❌ Faltam capturas reais Desktop (1280x800) e Mobile (390x844) em ${EVIDENCE_DIR}/"
  echo "   Execute: node .harness/scripts/capture-ui-evidence.mjs --spec ${EVIDENCE_ID} --url <APP_URL>"
  FAIL=1
fi

exit "$FAIL"
