#!/usr/bin/env bash
set -euo pipefail

# 🚦 Sensor de Código Determinístico (Definition of Done)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_OMNI_BIN="$(cd "$SCRIPT_DIR/../../.." && pwd)/bin/omni.js"
STRICT="${OMNI_STRICT:-1}"

echo "🔍 [PRE-COMMIT] Iniciando verificação determinística de integridade (strict=$STRICT)..."

# 1. Validação de .env.example
if [ -f ".env.example" ] && [ -f ".env" ]; then
  echo "🔍 [1/9] Validando variáveis de ambiente..."
  while IFS='=' read -r key _; do
    [[ "$key" =~ ^#.*$ ]] && continue
    [[ -z "$key" ]] && continue
    if ! grep -q "^${key}=" .env; then
      echo "⚠️ Variável obrigatória '$key' do .env.example não encontrada no .env"
    fi
  done < .env.example
fi

# 2. Bloqueio de vazamento de bypasses DEV (Zero Dev-Leaks)
if git diff --cached 2>/dev/null | grep -E 'VITE_AUTH_DEV=true|VITE_APP_BRAND=' > /dev/null 2>&1; then
  echo "❌ [BLOCK] Detectado bypass de desenvolvimento (AUTH_DEV / APP_BRAND) preparado para commit!"
  echo "Reverta essas alterações de ambiente local antes de comitar."
  exit 1
fi

# 3. Bloqueio de dados mockados em arquivos de produção (Zero Mock-Leaks)
echo "🔍 [3/9] Validando ausência de dados mockados em arquivos de produção..."
STAGED_PROD_CODE_FILES=$(git diff --cached --name-only --diff-filter=ACM 2>/dev/null | grep -E '\.(ts|tsx|js|jsx|cs|py|java|go)$' | grep -vE '(\.test\.|\.spec\.|\/__tests__\/|\/mocks?\/|\.stories\.|\.mock\.|fixtures|seed|Tests\/|Test\/)' || true)

if [ -n "$STAGED_PROD_CODE_FILES" ]; then
  MOCK_MATCHES=$(git diff --cached -U0 -- $STAGED_PROD_CODE_FILES 2>/dev/null | grep '^\+[^+]' | grep -iE "(id:[[:space:]]*['\"]mock-|['\"]mock-[a-zA-Z0-9_-]+['\"]|mockOrder|mockUser|mockData|mockResponse|mockList|fakeOrder|fakeUser|MOCK_DATA|useMock|isMock|\/\/[[:space:]]*mock|\/\*[[:space:]]*mock)" || true)
  if [ -n "$MOCK_MATCHES" ]; then
    echo "❌ [BLOCK] Detectado dado estático/mockado em arquivo de produção preparado para commit!"
    echo "Linhas detectadas:"
    echo "$MOCK_MATCHES"
    echo "⚠️ Mocks e fixtures são permitidos exclusivamente em arquivos de teste (*.test.*, __tests__/, mocks/)."
    exit 1
  fi
fi

# 4. Execução de Lint / Validação Poliglota Estrita (omni validate --strict)
echo "🛡️ [4/9] Executando omni validate --strict..."
if command -v omni >/dev/null 2>&1; then
  omni validate --strict
elif [ -f "$ROOT_OMNI_BIN" ]; then
  node "$ROOT_OMNI_BIN" validate --strict
else
  echo "❌ [BLOCK] CLI 'omni' não encontrado para executar 'omni validate --strict' (fail-closed)."
  exit 1
fi

# 5. Sensor Offline de Decisão (ast-grep + gitleaks)
if [ -f "$SCRIPT_DIR/decision-guard.mjs" ]; then
  echo "🔒 [5/9] Executando Decision Guard offline (ast-grep + gitleaks)..."
  node "$SCRIPT_DIR/decision-guard.mjs"
else
  echo "❌ [BLOCK] decision-guard.mjs não encontrado (fail-closed)."
  exit 1
fi

# 6. Verificação de Orçamento de Módulo (LOC)
if [ -f "$SCRIPT_DIR/module-budget-guard.sh" ]; then
  echo "📐 [6/9] Verificando limites de tamanho de módulos..."
  OMNI_STRICT="$STRICT" "$SCRIPT_DIR/module-budget-guard.sh" --strict
else
  echo "⏭️ [6/9] Sensor de módulo não encontrado. Pulando."
fi

# 7. Verificação de Complexidade Ciclomática
if [ -f "$SCRIPT_DIR/complexity-guard.sh" ]; then
  echo "🧠 [7/9] Verificando complexidade ciclomática..."
  OMNI_STRICT="$STRICT" "$SCRIPT_DIR/complexity-guard.sh" --strict
else
  echo "⏭️ [7/9] Sensor de complexidade não encontrado. Pulando."
fi

# 8. Execução de Typecheck / Build
if ls *.sln 1> /dev/null 2>&1; then
  echo "🏗️ [8/9] Validando compilação .NET Solution (dotnet build)..."
  dotnet build --nologo -v q
elif ls *.csproj 1> /dev/null 2>&1; then
  echo "🏗️ [8/9] Validando compilação .NET Project (dotnet build)..."
  dotnet build --nologo -v q
elif npm run 2>/dev/null | grep -q "build"; then
  echo "🏗️ [8/9] Validando compilação e tipagem (Build)..."
  npm run build
elif npm run 2>/dev/null | grep -q "typecheck"; then
  echo "🏗️ [8/9] Validando tipagem TypeScript..."
  npm run typecheck
else
  echo "⏭️ [8/9] Script de build/typecheck não configurado. Pulando."
fi

# 9. Execução de Testes Automatizados
if ls *.sln 1> /dev/null 2>&1; then
  echo "🧪 [9/9] Executando testes automatizados .NET..."
  dotnet test --no-build --nologo -v q
elif npm run 2>/dev/null | grep -q "test"; then
  echo "🧪 [9/9] Executando testes automatizados..."
  npm test
else
  echo "⏭️ [9/9] Script de testes não configurado. Pulando."
fi

echo "✅ [PRE-COMMIT] Todas as verificações passaram com sucesso!"
exit 0
