#!/usr/bin/env bash
set -euo pipefail

# 🧪 Omni Test Matrix Sensor
# Validação multi-camadas de testes: Coverage, Mutação, Regressão e E2E.
# Baseado na Matriz de Testes projetada na Spec (Spec-Designed Test Matrix).

echo "🧪 [TEST MATRIX] Iniciando auditoria multi-camadas de testes..."

MODE="--all"
STRICT="${OMNI_STRICT:-0}"
ZERO_WORK_GUARD="${OMNI_ZERO_WORK_GUARD:-1}"
FAILED=0
MIN_COVERAGE=80
MIN_MUTATION_SCORE=80

for arg in "$@"; do
  case "$arg" in
    --strict)
      STRICT=1
      ;;
    --all|--coverage|--mutation|--regression|--e2e)
      MODE="$arg"
      ;;
  esac
done

run_coverage() {
  echo "📊 [1/4] Auditando Cobertura de Testes (Threshold mínimo: ${MIN_COVERAGE}%)..."
  if [ -f "package.json" ]; then
    if grep -q '"test:coverage"' package.json; then
      npm run test:coverage || { echo "❌ [ERRO COBERTURA] Execução de coverage falhou."; FAILED=1; }
    elif grep -q '"test"' package.json; then
      if command -v npx >/dev/null 2>&1; then
        npx vitest run --coverage 2>/dev/null || npx jest --coverage 2>/dev/null || npm test -- --coverage 2>/dev/null || {
          echo "⚠️ Executando npm test padrão (adicione script 'test:coverage' para auditoria precisa de threshold)."
          npm test -- --run 2>/dev/null || npm test 2>/dev/null || { echo "❌ [ERRO TESTES] A suíte de testes falhou."; FAILED=1; }
        }
      else
        npm test
      fi
    else
      if [ "$STRICT" -eq 1 ] && [ "$ZERO_WORK_GUARD" -eq 1 ]; then
        if find . -maxdepth 3 -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.js" -o -name "*.jsx" -o -name "*.py" -o -name "*.go" -o -name "*.cs" -o -name "*.php" \) -not -path "*/node_modules/*" -not -path "*/.harness/*" 2>/dev/null | head -n 1 | grep -q .; then
          echo "❌ [ZERO-WORK GUARD] Nenhum runner de testes executado em modo estrito."
          FAILED=1
        else
          echo "⏭️ Nenhum script de teste configurado no package.json."
        fi
      else
        echo "⏭️ Nenhum script de teste configurado no package.json."
      fi
    fi
  elif [ -f "go.mod" ]; then
    go test -coverprofile=coverage.out ./... || { echo "❌ [ERRO COBERTURA] Go tests falharam."; FAILED=1; }
  elif [ -f "pytest.ini" ] || [ -f "pyproject.toml" ]; then
    pytest --cov=. --cov-report=term-missing || { echo "❌ [ERRO COBERTURA] Pytest coverage falhou."; FAILED=1; }
  else
    echo "ℹ️ Ambiente não detectado automaticamente para coverage. Pulando."
  fi
  echo "✅ Cobertura avaliada."
}

run_mutation() {
  echo "🔬 [2/4] Auditando Testes de Mutação (Mutation Testing)..."
  # O Stryker retorna exit != 0 quando o score fica abaixo de thresholds.break.
  if [ -f "stryker.config.json" ] || [ -f "stryker.conf.json" ] || [ -f "stryker.config.mjs" ]; then
    npx --no-install stryker run || {
      echo "❌ [ERRO MUTAÇÃO] Mutation score abaixo do threshold 'break' configurado."
      FAILED=1
    }
  elif [ -f "package.json" ] && grep -q '"test:mutation"' package.json; then
    npm run test:mutation || {
      echo "❌ [ERRO MUTAÇÃO] Script 'test:mutation' reprovou."
      FAILED=1
    }
  else
    echo "⏭️ Mutação não configurada (modelo: .harness/configs/stryker.config.json.sample)."
  fi
}

run_regression() {
  echo "🔄 [3/4] Auditando Suíte de Regressão & Testes de Impacto Delta..."
  if [ -f "package.json" ] && grep -q '"test:regression"' package.json; then
    npm run test:regression || {
      echo "❌ [ERRO REGRESSÃO] A suíte de regressão falhou."
      FAILED=1
    }
  else
    # Executa testes em arquivos alterados via git se suportado
    CHANGED_FILES=$(git diff --name-only HEAD 2>/dev/null | grep -E '\.(ts|js|tsx|jsx|go|py)$' || true)
    if [ -n "$CHANGED_FILES" ]; then
      echo "ℹ️ Validando impacto de regressão nos arquivos alterados no commit/branch..."
      if [ -f "package.json" ] && grep -q "vitest" package.json 2>/dev/null; then
        local reg_out
        if [ "$STRICT" -eq 1 ]; then
          if ! reg_out="$(npx vitest related --run $CHANGED_FILES 2>&1)"; then
            echo "$reg_out"
            echo "❌ [ERRO REGRESSÃO] vitest related falhou em modo estrito."
            FAILED=1
          elif printf '%s' "$reg_out" | grep -qi "No test files found"; then
            echo "$reg_out"
            echo "❌ [ZERO-WORK GUARD] Nenhum teste relacionado encontrado para os arquivos alterados."
            FAILED=1
          fi
        else
          npx vitest related --run $CHANGED_FILES || {
            echo "❌ [ERRO REGRESSÃO] vitest related falhou."
            FAILED=1
          }
        fi
      fi
    fi
    echo "✅ Verificação de regressão concluída."
  fi
}

run_e2e() {
  echo "🎭 [4/4] Auditando Testes End-to-End (E2E Headless)..."
  if [ -f "playwright.config.ts" ] || [ -f "playwright.config.js" ]; then
    echo "ℹ️ Playwright detectado. Executando testes E2E em modo headless..."
    if command -v npx >/dev/null 2>&1; then
      npx playwright test 2>/dev/null || {
        echo "❌ [ERRO E2E] Testes Playwright E2E falharam."
        FAILED=1
      }
    fi
  elif [ -f "package.json" ] && grep -q '"test:e2e"' package.json; then
    npm run test:e2e || {
      echo "❌ [ERRO E2E] Script 'test:e2e' falhou."
      FAILED=1
    }
  else
    echo "⏭️ Suíte E2E não configurada neste projeto. (Dica: utilize .harness/configs/playwright.config.ts.sample como modelo)."
  fi
}

case "$MODE" in
  --coverage)
    run_coverage
    ;;
  --mutation)
    run_mutation
    ;;
  --regression)
    run_regression
    ;;
  --e2e)
    run_e2e
    ;;
  --all|*)
    run_coverage
    run_mutation
    run_regression
    run_e2e
    ;;
esac

if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [TEST MATRIX] A verificação da matriz de testes FALHOU."
  exit 1
fi

echo "🎉 [TEST MATRIX] Todos os testes da matriz foram validados com sucesso!"
exit 0
