#!/usr/bin/env bash
set -euo pipefail

# 🔬 Omni Hardening Sensor — Self-Verification Gateway
# Roda os portões determinísticos e grava um relatório legível por máquina em
# .harness/reports/last-verification.json, para que o agente leia, corrija e
# rode de novo (loop de auto-verificação) sem depender de um humano.
#
# Portões: tenant · tests · deps · module-budget · complexity

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPORT_DIR=".harness/reports"
REPORT_FILE="$REPORT_DIR/last-verification.json"
mkdir -p "$REPORT_DIR"

FAILED=0
GATE_RESULTS=""

# Executa um portão, captura o log e registra pass/fail.
run_gate() {
  local id="$1"; shift
  local log="$REPORT_DIR/$id.log"
  echo ""
  echo "▶ [$id]"
  if "$@" >"$log" 2>&1; then
    echo "  ✅ pass"
    GATE_RESULTS="$GATE_RESULTS{\"gate\":\"$id\",\"status\":\"pass\",\"log\":\"$log\"},"
  else
    echo "  ❌ fail — detalhes em $log"
    tail -n 15 "$log" | sed 's/^/     /'
    GATE_RESULTS="$GATE_RESULTS{\"gate\":\"$id\",\"status\":\"fail\",\"log\":\"$log\"},"
    FAILED=1
  fi
}

tenant_check() {
  local files rc=0
  files="$(git diff --name-only HEAD 2>/dev/null; git ls-files --others --exclude-standard 2>/dev/null)"
  for file in $(echo "$files" | sort -u | grep -E '\.(ts|js)$' || true); do
    [ -f "$file" ] || continue
    if grep -qE "(selectFrom|updateTable|deleteFrom|insertInto)" "$file" && ! grep -q "tenant_id" "$file"; then
      echo "Consulta sem filtro 'tenant_id': $file"
      rc=1
    fi
  done
  return "$rc"
}

echo "🔬 [HARDENING SENSOR] Iniciando auto-verificação..."

run_gate tenant        tenant_check
run_gate tests         "$SCRIPT_DIR/test-matrix.sh"
run_gate deps          "$SCRIPT_DIR/dependency-guard.sh"
run_gate module-budget "$SCRIPT_DIR/module-budget-guard.sh"
run_gate complexity    "$SCRIPT_DIR/complexity-guard.sh"
run_gate visual        "$SCRIPT_DIR/visual-change-detector.sh"

STATUS="pass"
[ "$FAILED" -ne 0 ] && STATUS="fail"

cat >"$REPORT_FILE" <<EOF
{
  "status": "$STATUS",
  "commit": "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)",
  "ranAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "gates": [${GATE_RESULTS%,}]
}
EOF

echo ""
echo "📄 Relatório: $REPORT_FILE"
if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [HARDENING SENSOR] FALHOU. Leia os logs dos portões reprovados, corrija e rode de novo."
  exit 1
fi
echo "🎉 [HARDENING SENSOR] Todos os portões aprovados."
exit 0
