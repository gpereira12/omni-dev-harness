#!/usr/bin/env bash
set -euo pipefail

# 🔬 Omni Hardening Sensor — Self-Verification Gateway
# Roda os portões determinísticos e grava verification-receipt.json (Schema 1.0.0)
# em .harness/reports/verification-receipt.json (e last-verification.json para compatibilidade).
#
# Portões: tenant · decision · tests · deps · module-budget · complexity · visual

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_DIR="$(pwd)"
REPORT_DIR=".harness/reports"
REPORT_FILE="$REPORT_DIR/last-verification.json"
RECEIPT_FILE="$REPORT_DIR/verification-receipt.json"
CUSTOM_RECEIPT=""
STRICT=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --strict)
      STRICT=1
      shift
      ;;
    --receipt)
      CUSTOM_RECEIPT="${2:-}"
      shift 2
      ;;
    --receipt=*)
      CUSTOM_RECEIPT="${1#--receipt=}"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

mkdir -p "$REPORT_DIR"
export OMNI_STRICT="$STRICT"

now_ms() {
  if command -v perl >/dev/null 2>&1; then
    perl -MTime::HiRes=time -e 'printf "%d\n", time*1000'
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import time; print(int(time.time()*1000))'
  else
    echo "$(( $(date +%s) * 1000 ))"
  fi
}

RUN_START_MS="$(now_ms)"
FAILED=0
GATE_RESULTS=""
GATES_V1="[]"

append_gate_v1() {
  local id="$1"
  local tool="$2"
  local status="$3"
  local exit_code="$4"
  local duration_ms="$5"
  local findings_count="$6"
  local log_path="$7"

  if command -v jq >/dev/null 2>&1; then
    GATES_V1="$(jq -c \
      --arg id "$id" \
      --arg tool "$tool" \
      --arg status "$status" \
      --argjson exitCode "$exit_code" \
      --argjson durationMs "$duration_ms" \
      --argjson findingsCount "$findings_count" \
      --arg logPath "$log_path" \
      '. + [{id:$id, tool:$tool, status:$status, exitCode:$exitCode, durationMs:$durationMs, findingsCount:$findingsCount, logPath:$logPath}]' \
      <<< "$GATES_V1")"
  fi
}

# Executa um portão, captura o log e registra pass/fail/missing_tool.
run_gate() {
  local id="$1"; shift
  local tool="$1"; shift
  local log="$REPORT_DIR/$id.log"
  local t0 t1 rc
  echo ""
  echo "▶ [$id]"
  t0="$(now_ms)"

  if [ "${1:-}" != "tenant_check" ] && [ "${1:-}" != "node" ] && [ ! -x "${1:-}" ] && ! command -v "${1:-}" >/dev/null 2>&1; then
    t1="$(now_ms)"
    echo "  ⚠️ missing_tool: $1" | tee "$log"
    GATE_RESULTS="$GATE_RESULTS{\"gate\":\"$id\",\"status\":\"missing_tool\",\"log\":\"$log\"},"
    append_gate_v1 "$id" "$tool" "missing_tool" 1 $((t1 - t0)) 0 "$log"
    if [ "$STRICT" -eq 1 ]; then
      FAILED=1
    fi
    return 0
  fi

  if "$@" >"$log" 2>&1; then
    t1="$(now_ms)"
    echo "  ✅ pass"
    GATE_RESULTS="$GATE_RESULTS{\"gate\":\"$id\",\"status\":\"pass\",\"log\":\"$log\"},"
    append_gate_v1 "$id" "$tool" "pass" 0 $((t1 - t0)) 0 "$log"
  else
    rc=$?
    t1="$(now_ms)"
    echo "  ❌ fail — detalhes em $log"
    tail -n 15 "$log" | sed 's/^/     /'
    GATE_RESULTS="$GATE_RESULTS{\"gate\":\"$id\",\"status\":\"fail\",\"log\":\"$log\"},"
    append_gate_v1 "$id" "$tool" "fail" "$rc" $((t1 - t0)) 1 "$log"
    FAILED=1
  fi
}

tenant_check() {
  local files sg_bin rule_path=""
  files="$( (git diff --name-only HEAD 2>/dev/null || true; git ls-files --others --exclude-standard 2>/dev/null || true) | sort -u | grep -E '\.(ts|js)$' | grep -vE '(\.test\.|\.spec\.|/__tests__/)' || true )"
  if [ -z "$files" ]; then
    return 0
  fi

  for candidate in \
    ".harness/ast-grep-rules/no-unfiltered-tenant-query.yml" \
    "validators/ast-grep-rules/no-unfiltered-tenant-query.yml" \
    "$SCRIPT_DIR/../../../validators/ast-grep-rules/no-unfiltered-tenant-query.yml"; do
    if [ -f "$candidate" ]; then
      rule_path="$candidate"
      break
    fi
  done

  sg_bin="$(command -v ast-grep || command -v sg || true)"
  if [ -z "$sg_bin" ] || [ -z "$rule_path" ]; then
    if [ "$STRICT" -eq 1 ]; then
      echo "[fail-closed] ast-grep e regra no-unfiltered-tenant-query.yml obrigatórios para tenant_check."
      return 1
    fi
    return 0
  fi

  "$sg_bin" scan --rule "$rule_path" $files
}

echo "🔬 [HARDENING SENSOR] Iniciando auto-verificação..."

run_gate tenant        tenant-check           tenant_check
run_gate decision      decision-guard         node "$SCRIPT_DIR/decision-guard.mjs"
run_gate tests         test-matrix            "$SCRIPT_DIR/test-matrix.sh"
run_gate deps          dependency-guard       "$SCRIPT_DIR/dependency-guard.sh"
run_gate module-budget module-budget-guard    "$SCRIPT_DIR/module-budget-guard.sh"
run_gate complexity    complexity-guard       "$SCRIPT_DIR/complexity-guard.sh"
run_gate visual        visual-change-detector "$SCRIPT_DIR/visual-change-detector.sh"

STATUS="pass"
EXIT_CODE=0
if [ "$FAILED" -ne 0 ]; then
  STATUS="fail"
  EXIT_CODE=1
fi

RUN_END_MS="$(now_ms)"
DURATION_MS=$((RUN_END_MS - RUN_START_MS))
GENERATED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

GIT_HEAD_SHA="$(git rev-parse HEAD 2>/dev/null || true)"
if ! printf '%s' "$GIT_HEAD_SHA" | grep -qE '^[0-9a-f]{40}$'; then
  GIT_HEAD_SHA="0000000000000000000000000000000000000000"
fi

GIT_DIRTY=false
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if [ -n "$(git status --porcelain 2>/dev/null || true)" ]; then
    GIT_DIRTY=true
  fi
fi

STRICT_BOOL=false
[ "$STRICT" -eq 1 ] && STRICT_BOOL=true

cat >"$REPORT_FILE" <<EOF
{
  "status": "$STATUS",
  "commit": "$(git rev-parse --short HEAD 2>/dev/null || echo unknown)",
  "ranAt": "$GENERATED_AT",
  "gates": [${GATE_RESULTS%,}]
}
EOF

if command -v jq >/dev/null 2>&1; then
  jq -n \
    --arg schemaVersion "1.0.0" \
    --arg projectId "$(basename "$TARGET_DIR")" \
    --arg targetDir "$TARGET_DIR" \
    --arg mode "in-repo" \
    --arg gitHeadSha "$GIT_HEAD_SHA" \
    --argjson gitDirty "$GIT_DIRTY" \
    --argjson strict "$STRICT_BOOL" \
    --arg status "$STATUS" \
    --argjson exitCode "$EXIT_CODE" \
    --arg generatedAt "$GENERATED_AT" \
    --argjson durationMs "$DURATION_MS" \
    --argjson gates "$GATES_V1" \
    '{
      schemaVersion: $schemaVersion,
      projectId: $projectId,
      targetDir: $targetDir,
      mode: $mode,
      overlayDir: null,
      gitHeadSha: $gitHeadSha,
      gitDirty: $gitDirty,
      strict: $strict,
      status: $status,
      exitCode: $exitCode,
      generatedAt: $generatedAt,
      durationMs: $durationMs,
      gates: $gates
    }' > "$RECEIPT_FILE"

  if [ -n "$CUSTOM_RECEIPT" ]; then
    mkdir -p "$(dirname "$CUSTOM_RECEIPT")"
    cp "$RECEIPT_FILE" "$CUSTOM_RECEIPT"
  fi
fi

echo ""
echo "📄 Relatório: $RECEIPT_FILE"
if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [HARDENING SENSOR] FALHOU. Leia os logs dos portões reprovados, corrija e rode de novo."
  exit 1
fi
echo "🎉 [HARDENING SENSOR] Todos os portões aprovados."
exit 0
