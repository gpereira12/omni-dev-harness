#!/usr/bin/env bash
set -euo pipefail

# 📦 Omni Dependency Guard
# Sensor determinístico de higiene de dependências:
# 1. Dependências Circulares (Madge)
# 2. Dependências Não Utilizadas & Dead Code (Knip / Depcheck)
# 3. Auditoria de Vulnerabilidades & Segurança (npm/pnpm/yarn audit)

STRICT="${OMNI_STRICT:-0}"
for arg in "$@"; do
  case "$arg" in
    --strict) STRICT=1 ;;
  esac
done

echo "📦 [DEPENDENCY GUARD] Iniciando auditoria de higiene de dependências (strict=$STRICT)..."

FAILED=0

run_local_bin() {
  local bin="$1"
  shift
  if command -v "$bin" >/dev/null 2>&1; then
    "$bin" "$@"
    return $?
  elif [ -x "./node_modules/.bin/$bin" ]; then
    "./node_modules/.bin/$bin" "$@"
    return $?
  elif command -v npx >/dev/null 2>&1; then
    npx --no-install "$bin" "$@"
    return $?
  fi
  return 127
}

# 1. Checagem de Dependências Circulares
echo "🔄 [1/3] Verificando dependências e imports circulares..."
if [ -f "package.json" ] && [ -d "src" ]; then
  set +e
  CIRCULAR_OUTPUT="$(run_local_bin madge --circular --extensions ts,tsx,js,jsx src/ 2>&1)"
  MADGE_RC=$?
  set -e
  if [ "$MADGE_RC" -eq 127 ]; then
    echo "ℹ️ madge não instalado localmente. Pulando análise de ciclos."
    if [ "$STRICT" -eq 1 ]; then
      echo "❌ [STRICT] madge ausente em modo strict."
      FAILED=1
    fi
  elif echo "$CIRCULAR_OUTPUT" | grep -qi "Found.*circular" || [ "$MADGE_RC" -ne 0 ]; then
    echo "❌ [ERRO DEPENDÊNCIAS] Detectadas dependências circulares em 'src/':"
    echo "$CIRCULAR_OUTPUT"
    FAILED=1
  else
    echo "✅ Nenhuma dependência circular encontrada."
  fi
else
  echo "ℹ️ package.json ou diretório 'src/' ausente. Pulando verificação do Madge."
fi

# 2. Checagem de Dependências Mortas ou Não Utilizadas
echo "🧹 [2/3] Verificando dependências órfãs e código morto..."
if [ -f "package.json" ]; then
  if [ -f "knip.json" ] || [ -f "knip.jsonc" ] || [ -f ".harness/configs/knip.json.sample" ]; then
    KNIP_CONFIG_FLAG=""
    [ -f "knip.json" ] || [ -f "knip.jsonc" ] || KNIP_CONFIG_FLAG="--config .harness/configs/knip.json.sample"

    echo "ℹ️ Executando Knip para detecção de dependências e exports não utilizados..."
    set +e
    # shellcheck disable=SC2086
    KNIP_REPORT="$(run_local_bin knip $KNIP_CONFIG_FLAG --reporter compact 2>&1)"
    KNIP_RC=$?
    set -e
    if [ "$KNIP_RC" -eq 127 ]; then
      echo "ℹ️ knip não instalado localmente."
      [ "$STRICT" -eq 1 ] && FAILED=1
    elif [ "$KNIP_RC" -ne 0 ] || [ -n "$KNIP_REPORT" ]; then
      echo "⚠️ [ALERTA KNIP] Dependências ou exports não utilizados encontrados:"
      echo "$KNIP_REPORT" | head -n 15
      echo "💡 Dica: remova pacotes não utilizados de package.json ou limpe exports obsoletos."
      [ "$STRICT" -eq 1 ] && FAILED=1
    else
      echo "✅ Nenhuma dependência morta detectada pelo Knip."
    fi
  elif command -v depcheck >/dev/null 2>&1; then
    if ! depcheck; then
      [ "$STRICT" -eq 1 ] && FAILED=1
    fi
  else
    echo "ℹ️ Knip/Depcheck não configurado. Use .harness/configs/knip.json.sample para ativar."
  fi
fi

# 3. Auditoria de Vulnerabilidades
echo "🛡️ [3/3] Auditando vulnerabilidades conhecidas em pacotes..."
if [ -f "package.json" ]; then
  if command -v npm >/dev/null 2>&1 && [ -f "package-lock.json" ]; then
    set +e
    AUDIT_OUTPUT="$(npm audit --audit-level=high 2>&1)"
    AUDIT_RC=$?
    set -e
    if [ "$AUDIT_RC" -ne 0 ] || echo "$AUDIT_OUTPUT" | grep -qiE "(critical|high)"; then
      echo "⚠️ [ALERTA SEGURANÇA] Vulnerabilidades de alta severidade encontradas no npm audit:"
      echo "$AUDIT_OUTPUT" | head -n 15
      echo "💡 Execute 'npm audit fix' para remediar as vulnerabilidades detectadas."
      [ "$STRICT" -eq 1 ] && FAILED=1
    else
      echo "✅ Nenhuma vulnerabilidade de alta criticidade encontrada."
    fi
  elif command -v pnpm >/dev/null 2>&1 && [ -f "pnpm-lock.yaml" ]; then
    if ! pnpm audit --audit-level high; then
      [ "$STRICT" -eq 1 ] && FAILED=1
    fi
  elif command -v yarn >/dev/null 2>&1 && [ -f "yarn.lock" ]; then
    if ! yarn audit --level high; then
      [ "$STRICT" -eq 1 ] && FAILED=1
    fi
  fi
fi

if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [DEPENDENCY GUARD] Auditoria de dependências FALHOU."
  exit 1
fi

echo "🎉 [DEPENDENCY GUARD] Higiene de dependências validada com sucesso!"
exit 0
