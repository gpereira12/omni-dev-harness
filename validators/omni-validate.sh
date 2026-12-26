#!/usr/bin/env bash
set -euo pipefail

# omni-validate.sh — Polyglot code-quality validator (<=250 LOC budget + native/Rust linters)
# Emits verification-receipt.json Schema 1.0.0 when --receipt <path> is provided.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MAX_LOC="${OMNI_MAX_LOC:-250}"
STRICT=0
TARGET="."
RECEIPT_PATH=""
MODE="in-repo"
OVERLAY_DIR=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --strict)
      STRICT=1
      shift
      ;;
    --receipt)
      if [ "$#" -lt 2 ]; then
        echo "[error] --receipt requires a file path" >&2
        exit 1
      fi
      RECEIPT_PATH="$2"
      shift 2
      ;;
    --receipt=*)
      RECEIPT_PATH="${1#--receipt=}"
      shift
      ;;
    --mode)
      MODE="${2:-in-repo}"
      shift 2
      ;;
    --overlay-dir)
      OVERLAY_DIR="${2:-}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $(basename "$0") [target_dir] [--strict] [--receipt <path>]"
      exit 0
      ;;
    *)
      TARGET="$1"
      shift
      ;;
  esac
done

if [ ! -d "$TARGET" ]; then
  echo "[error] Target directory not found: $TARGET" >&2
  exit 1
fi

TARGET="$(cd "$TARGET" && pwd)"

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

if [ -n "$RECEIPT_PATH" ]; then
  RECEIPT_DIR="$(dirname "$RECEIPT_PATH")"
  mkdir -p "$RECEIPT_DIR"
  LOG_DIR="$RECEIPT_DIR/omni-validate-logs"
else
  LOG_DIR="/tmp/omni-validate-$$"
fi
mkdir -p "$LOG_DIR"

echo "==> omni-validate: $TARGET (max_loc=$MAX_LOC, strict=$STRICT)"

FAILURES=0
GATES_JSON="[]"

append_gate() {
  local id="$1"
  local tool="$2"
  local status="$3"
  local exit_code="$4"
  local duration_ms="$5"
  local findings_count="$6"
  local log_path="$7"

  if command -v jq >/dev/null 2>&1; then
    GATES_JSON="$(jq -c \
      --arg id "$id" \
      --arg tool "$tool" \
      --arg status "$status" \
      --argjson exitCode "$exit_code" \
      --argjson durationMs "$duration_ms" \
      --argjson findingsCount "$findings_count" \
      --arg logPath "$log_path" \
      '. + [{id:$id, tool:$tool, status:$status, exitCode:$exitCode, durationMs:$durationMs, findingsCount:$findingsCount, logPath:$logPath}]' \
      <<< "$GATES_JSON")"
  fi
}

has_ext() {
  find "$TARGET" -type f \( "$@" \) \
    -not -path "*/node_modules/*" -not -path "*/dist/*" -not -path "*/build/*" \
    -not -path "*/vendor/*" -not -path "*/.git/*" -not -path "*/.next/*" \
    -not -path "*/coverage/*" -not -path "*/mcp_dev/*" -not -path "*/.harness/*" 2>/dev/null | head -n 1 | grep -q .
}

# 1. Module Budget Check (<= 250 LOC)
echo "--- [1/7] Module Budget (<= ${MAX_LOC} LOC) ---"
t0="$(now_ms)"
BUDGET_LOG="$LOG_DIR/module-budget.log"
: > "$BUDGET_LOG"
LOC_VIOLATIONS=0
while IFS= read -r -d '' file; do
  lines=$(wc -l < "$file" | tr -d ' ')
  if [ "$lines" -gt "$MAX_LOC" ]; then
    echo "  [budget] $lines LOC > $MAX_LOC: ${file#"$TARGET"/}" | tee -a "$BUDGET_LOG"
    LOC_VIOLATIONS=$((LOC_VIOLATIONS + 1))
  fi
done < <(find "$TARGET" -type f \
  \( -name "*.ts" -o -name "*.tsx" -o -name "*.js" -o -name "*.jsx" \
     -o -name "*.vue" -o -name "*.php" -o -name "*.py" -o -name "*.go" \) \
  -not -path "*/node_modules/*" -not -path "*/dist/*" -not -path "*/build/*" \
  -not -path "*/vendor/*" -not -path "*/.git/*" -not -path "*/.next/*" \
  -not -path "*/coverage/*" -not -path "*/mcp_dev/*" -not -path "*/.harness/*" -print0 2>/dev/null)

t1="$(now_ms)"
if [ "$LOC_VIOLATIONS" -eq 0 ]; then
  echo "  [ok] All source modules within <= ${MAX_LOC} LOC." | tee -a "$BUDGET_LOG"
  append_gate "module-budget" "omni-budget" "pass" 0 $((t1 - t0)) 0 "$BUDGET_LOG"
else
  echo "  [warn] $LOC_VIOLATIONS file(s) exceed ${MAX_LOC} LOC." | tee -a "$BUDGET_LOG"
  if [ "$STRICT" -eq 1 ]; then
    FAILURES=$((FAILURES + 1))
    append_gate "module-budget" "omni-budget" "fail" 1 $((t1 - t0)) "$LOC_VIOLATIONS" "$BUDGET_LOG"
  else
    append_gate "module-budget" "omni-budget" "pass" 0 $((t1 - t0)) "$LOC_VIOLATIONS" "$BUDGET_LOG"
  fi
fi

# 2. JS/TS/React/Vue: oxlint & oxfmt
echo "--- [2/7] JS/TS/Vue (oxlint / oxfmt) ---"
if has_ext -name "*.ts" -o -name "*.tsx" -o -name "*.js" -o -name "*.jsx" -o -name "*.vue"; then
  # oxlint
  t0="$(now_ms)"
  OXLINT_LOG="$LOG_DIR/oxlint.log"
  if command -v oxlint >/dev/null 2>&1; then
    if oxlint -c "$SCRIPT_DIR/oxlint.json" --ignore-pattern "mcp_dev/**" --ignore-pattern ".harness/**" "$TARGET" >"$OXLINT_LOG" 2>&1; then
      t1="$(now_ms)"
      cat "$OXLINT_LOG"
      append_gate "oxlint" "oxlint" "pass" 0 $((t1 - t0)) 0 "$OXLINT_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$OXLINT_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(grep -cE '×|error|warning' "$OXLINT_LOG" 2>/dev/null || true)"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "oxlint" "oxlint" "fail" "$rc" $((t1 - t0)) "$fc" "$OXLINT_LOG"
    fi
  else
    t1="$(now_ms)"
    echo "  [missing_tool] oxlint not installed (install: brew install oxlint)" | tee "$OXLINT_LOG"
    if [ "$STRICT" -eq 1 ]; then
      FAILURES=$((FAILURES + 1))
    fi
    append_gate "oxlint" "oxlint" "missing_tool" 1 $((t1 - t0)) 0 "$OXLINT_LOG"
  fi

  # oxfmt
  t0="$(now_ms)"
  OXFMT_LOG="$LOG_DIR/oxfmt.log"
  if command -v oxfmt >/dev/null 2>&1; then
    OXFMT_IGNORE="$LOG_DIR/.oxfmt-ignore"
    printf "mcp_dev/\n.harness/\nnode_modules/\ndist/\nbuild/\n" > "$OXFMT_IGNORE"
    if [ -f "$TARGET/.gitignore" ]; then
      cat "$TARGET/.gitignore" >> "$OXFMT_IGNORE"
    fi
    if oxfmt --ignore-path "$OXFMT_IGNORE" --check "$TARGET" >"$OXFMT_LOG" 2>&1; then
      t1="$(now_ms)"
      cat "$OXFMT_LOG"
      append_gate "oxfmt" "oxfmt" "pass" 0 $((t1 - t0)) 0 "$OXFMT_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$OXFMT_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(wc -l < "$OXFMT_LOG" | tr -d ' ')"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "oxfmt" "oxfmt" "fail" "$rc" $((t1 - t0)) "$fc" "$OXFMT_LOG"
    fi
  else
    t1="$(now_ms)"
    echo "  [missing_tool] oxfmt not installed (install: npm i -g oxfmt)" | tee "$OXFMT_LOG"
    if [ "$STRICT" -eq 1 ]; then
      FAILURES=$((FAILURES + 1))
    fi
    append_gate "oxfmt" "oxfmt" "missing_tool" 1 $((t1 - t0)) 0 "$OXFMT_LOG"
  fi
else
  echo "  [skip] No JS/TS/Vue files detected."
  append_gate "oxlint" "oxlint" "skip" 0 0 0 "$LOG_DIR/oxlint.log"
  append_gate "oxfmt" "oxfmt" "skip" 0 0 0 "$LOG_DIR/oxfmt.log"
fi

# 3. Python: ruff
echo "--- [3/7] Python (ruff) ---"
t0="$(now_ms)"
RUFF_LOG="$LOG_DIR/ruff.log"
if has_ext -name "*.py"; then
  if command -v ruff >/dev/null 2>&1; then
    if ruff check "$TARGET" >"$RUFF_LOG" 2>&1; then
      t1="$(now_ms)"
      cat "$RUFF_LOG"
      append_gate "ruff" "ruff" "pass" 0 $((t1 - t0)) 0 "$RUFF_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$RUFF_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(wc -l < "$RUFF_LOG" | tr -d ' ')"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "ruff" "ruff" "fail" "$rc" $((t1 - t0)) "$fc" "$RUFF_LOG"
    fi
  else
    t1="$(now_ms)"
    echo "  [missing_tool] ruff not installed (install: brew install ruff)" | tee "$RUFF_LOG"
    if [ "$STRICT" -eq 1 ]; then
      FAILURES=$((FAILURES + 1))
    fi
    append_gate "ruff" "ruff" "missing_tool" 1 $((t1 - t0)) 0 "$RUFF_LOG"
  fi
else
  echo "  [skip] No Python files detected."
  append_gate "ruff" "ruff" "skip" 0 0 0 "$RUFF_LOG"
fi

# 4. Go: golangci-lint or go vet
echo "--- [4/7] Go (golangci-lint / go vet) ---"
t0="$(now_ms)"
GO_LOG="$LOG_DIR/golangci-lint.log"
if has_ext -name "*.go"; then
  if command -v golangci-lint >/dev/null 2>&1; then
    if (cd "$TARGET" && golangci-lint run ./...) >"$GO_LOG" 2>&1; then
      t1="$(now_ms)"
      cat "$GO_LOG"
      append_gate "golangci-lint" "golangci-lint" "pass" 0 $((t1 - t0)) 0 "$GO_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$GO_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(wc -l < "$GO_LOG" | tr -d ' ')"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "golangci-lint" "golangci-lint" "fail" "$rc" $((t1 - t0)) "$fc" "$GO_LOG"
    fi
  elif command -v go >/dev/null 2>&1 && [ -f "$TARGET/go.mod" ]; then
    if (cd "$TARGET" && go vet ./...) >"$GO_LOG" 2>&1; then
      t1="$(now_ms)"
      cat "$GO_LOG"
      append_gate "golangci-lint" "go-vet" "pass" 0 $((t1 - t0)) 0 "$GO_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$GO_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(wc -l < "$GO_LOG" | tr -d ' ')"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "golangci-lint" "go-vet" "fail" "$rc" $((t1 - t0)) "$fc" "$GO_LOG"
    fi
  else
    t1="$(now_ms)"
    echo "  [missing_tool] golangci-lint not installed (install: brew install golangci-lint)" | tee "$GO_LOG"
    if [ "$STRICT" -eq 1 ]; then
      FAILURES=$((FAILURES + 1))
    fi
    append_gate "golangci-lint" "golangci-lint" "missing_tool" 1 $((t1 - t0)) 0 "$GO_LOG"
  fi
else
  echo "  [skip] No Go files detected."
  append_gate "golangci-lint" "golangci-lint" "skip" 0 0 0 "$GO_LOG"
fi

# 5. PHP: php -l syntax check
echo "--- [5/7] PHP (php -l) ---"
t0="$(now_ms)"
PHP_LOG="$LOG_DIR/php-lint.log"
if has_ext -name "*.php"; then
  if command -v php >/dev/null 2>&1; then
    if find "$TARGET" -type f -name "*.php" -not -path "*/vendor/*" -exec php -l {} + >"$PHP_LOG" 2>&1; then
      t1="$(now_ms)"
      append_gate "php-lint" "php" "pass" 0 $((t1 - t0)) 0 "$PHP_LOG"
    else
      rc=$?
      t1="$(now_ms)"
      cat "$PHP_LOG"
      FAILURES=$((FAILURES + 1))
      fc="$(wc -l < "$PHP_LOG" | tr -d ' ')"
      [ "${fc:-0}" -eq 0 ] && fc=1
      append_gate "php-lint" "php" "fail" "$rc" $((t1 - t0)) "$fc" "$PHP_LOG"
    fi
  else
    t1="$(now_ms)"
    echo "  [missing_tool] php CLI not installed (install: brew install php)" | tee "$PHP_LOG"
    if [ "$STRICT" -eq 1 ]; then
      FAILURES=$((FAILURES + 1))
    fi
    append_gate "php-lint" "php" "missing_tool" 1 $((t1 - t0)) 0 "$PHP_LOG"
  fi
else
  echo "  [skip] No PHP files detected."
  append_gate "php-lint" "php" "skip" 0 0 0 "$PHP_LOG"
fi

# 6. Polyglot AST Rules: ast-grep
echo "--- [6/7] Polyglot AST Rules (ast-grep) ---"
t0="$(now_ms)"
SG_LOG="$LOG_DIR/ast-grep.log"
: > "$SG_LOG"
SG_BIN="$(command -v ast-grep || command -v sg || true)"
if [ -n "$SG_BIN" ]; then
  sg_failed=0
  sg_rc=0
  for rule in "$SCRIPT_DIR"/ast-grep-rules/*.yml; do
    [ -f "$rule" ] || continue
    if ! "$SG_BIN" scan --rule "$rule" --globs '!**/mcp_dev/**' --globs '!**/.harness/**' "$TARGET" >>"$SG_LOG" 2>&1; then
      sg_rc=$?
      sg_failed=1
    fi
  done
  if [ -n "$OVERLAY_DIR" ] && [ -d "$OVERLAY_DIR/ast-grep-rules" ]; then
    for rule in "$OVERLAY_DIR"/ast-grep-rules/*.yml "$OVERLAY_DIR"/ast-grep-rules/*.yaml; do
      [ -f "$rule" ] || continue
      if ! "$SG_BIN" scan --rule "$rule" --globs '!**/mcp_dev/**' --globs '!**/.harness/**' "$TARGET" >>"$SG_LOG" 2>&1; then
        sg_rc=$?
        sg_failed=1
      fi
    done
  fi
  t1="$(now_ms)"
  cat "$SG_LOG"
  if [ "$sg_failed" -ne 0 ]; then
    FAILURES=$((FAILURES + 1))
    fc="$(grep -cE 'error\[|warning\[' "$SG_LOG" 2>/dev/null || true)"
    [ "${fc:-0}" -eq 0 ] && fc=1
    append_gate "ast-grep" "ast-grep" "fail" "$sg_rc" $((t1 - t0)) "$fc" "$SG_LOG"
  else
    append_gate "ast-grep" "ast-grep" "pass" 0 $((t1 - t0)) 0 "$SG_LOG"
  fi
else
  t1="$(now_ms)"
  echo "  [missing_tool] ast-grep (sg) not installed (install: brew install ast-grep)" | tee "$SG_LOG"
  if [ "$STRICT" -eq 1 ]; then
    FAILURES=$((FAILURES + 1))
  fi
  append_gate "ast-grep" "ast-grep" "missing_tool" 1 $((t1 - t0)) 0 "$SG_LOG"
fi

# 7. Modern 2026 PWA Standards Audit (Manifest, WCAG Viewport, SW Cache-Trap & Update Lifecycle)
echo "--- [7/7] Modern PWA Standards (pwa-audit) ---"
t0="$(now_ms)"
PWA_LOG="$LOG_DIR/pwa-audit.log"
if command -v node >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/pwa-audit.mjs" ]; then
  if node "$SCRIPT_DIR/pwa-audit.mjs" "$TARGET" >"$PWA_LOG" 2>&1; then
    t1="$(now_ms)"
    cat "$PWA_LOG"
    if grep -q '\[skip\]' "$PWA_LOG" 2>/dev/null; then
      append_gate "pwa-audit" "omni-pwa-audit" "skip" 0 $((t1 - t0)) 0 "$PWA_LOG"
    else
      append_gate "pwa-audit" "omni-pwa-audit" "pass" 0 $((t1 - t0)) 0 "$PWA_LOG"
    fi
  else
    rc=$?
    t1="$(now_ms)"
    cat "$PWA_LOG"
    FAILURES=$((FAILURES + 1))
    fc="$(grep -c '×' "$PWA_LOG" 2>/dev/null || true)"
    [ "${fc:-0}" -eq 0 ] && fc=1
    append_gate "pwa-audit" "omni-pwa-audit" "fail" "$rc" $((t1 - t0)) "$fc" "$PWA_LOG"
  fi
else
  t1="$(now_ms)"
  echo "  [skip] node or pwa-audit.mjs unavailable." | tee "$PWA_LOG"
  append_gate "pwa-audit" "omni-pwa-audit" "skip" 0 $((t1 - t0)) 0 "$PWA_LOG"
fi

EXIT_CODE=0
if [ "$FAILURES" -gt 0 ] && [ "$STRICT" -eq 1 ]; then
  EXIT_CODE=1
fi

STATUS="pass"
[ "$EXIT_CODE" -ne 0 ] && STATUS="fail"

RUN_END_MS="$(now_ms)"
DURATION_MS=$((RUN_END_MS - RUN_START_MS))

if [ -n "$RECEIPT_PATH" ]; then
  GIT_HEAD_SHA="$(git -C "$TARGET" rev-parse HEAD 2>/dev/null || true)"
  if ! printf '%s' "$GIT_HEAD_SHA" | grep -qE '^[0-9a-f]{40}$'; then
    GIT_HEAD_SHA="0000000000000000000000000000000000000000"
  fi

  GIT_DIRTY=false
  if git -C "$TARGET" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if [ -n "$(git -C "$TARGET" status --porcelain 2>/dev/null || true)" ]; then
      GIT_DIRTY=true
    fi
  fi

  PROJECT_ID="$(basename "$TARGET")"
  GENERATED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  STRICT_BOOL=false
  [ "$STRICT" -eq 1 ] && STRICT_BOOL=true

  jq -n \
    --arg schemaVersion "1.0.0" \
    --arg projectId "$PROJECT_ID" \
    --arg targetDir "$TARGET" \
    --arg mode "$MODE" \
    --arg overlayDir "$OVERLAY_DIR" \
    --arg gitHeadSha "$GIT_HEAD_SHA" \
    --argjson gitDirty "$GIT_DIRTY" \
    --argjson strict "$STRICT_BOOL" \
    --arg status "$STATUS" \
    --argjson exitCode "$EXIT_CODE" \
    --arg generatedAt "$GENERATED_AT" \
    --argjson durationMs "$DURATION_MS" \
    --argjson gates "$GATES_JSON" \
    '{
      schemaVersion: $schemaVersion,
      projectId: $projectId,
      targetDir: $targetDir,
      mode: $mode,
      overlayDir: (if $overlayDir == "" then null else $overlayDir end),
      gitHeadSha: $gitHeadSha,
      gitDirty: $gitDirty,
      strict: $strict,
      status: $status,
      exitCode: $exitCode,
      generatedAt: $generatedAt,
      durationMs: $durationMs,
      gates: $gates
    }' > "$RECEIPT_PATH"
  echo "==> Receipt written to: $RECEIPT_PATH"
  if [ "$MODE" = "overlay" ] && [ -n "$OVERLAY_DIR" ]; then
    OVERLAY_REPORTS_DIR="$OVERLAY_DIR/reports"
    mkdir -p "$OVERLAY_REPORTS_DIR"
    OVERLAY_LATEST_RECEIPT="$OVERLAY_REPORTS_DIR/verification-receipt.json"
    if [ "$RECEIPT_PATH" != "$OVERLAY_LATEST_RECEIPT" ]; then
      cp "$RECEIPT_PATH" "$OVERLAY_LATEST_RECEIPT"
    fi
    cp "$RECEIPT_PATH" "$OVERLAY_REPORTS_DIR/${GIT_HEAD_SHA}.json"
  fi
else
  rm -rf "/tmp/omni-validate-$$"
fi

echo "==> Done. failures=$FAILURES exitCode=$EXIT_CODE"
exit "$EXIT_CODE"
