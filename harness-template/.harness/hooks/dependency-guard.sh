#!/usr/bin/env bash
set -euo pipefail

# 📦 Omni Dependency Guard
# Sensor determinístico de higiene de dependências:
# 1. Dependências Circulares (Madge)
# 2. Dependências Não Utilizadas & Dead Code (Knip / Depcheck)
# 3. Auditoria de Vulnerabilidades & Segurança (npm audit)

echo "📦 [DEPENDENCY GUARD] Iniciando auditoria de higiene de dependências..."

FAILED=0

# 1. Checagem de Dependências Circulares
echo "🔄 [1/3] Verificando dependências e imports circulares..."
if command -v npx >/dev/null 2>&1 && [ -f "package.json" ]; then
  if [ -d "src" ]; then
    CIRCULAR_OUTPUT=$(npx --yes madge --circular --extensions ts,tsx,js,jsx src/ 2>/dev/null || true)
    if echo "$CIRCULAR_OUTPUT" | grep -qi "Found.*circular"; then
      echo "❌ [ERRO DEPENDÊNCIAS] Detectadas dependências circulares em 'src/':"
      echo "$CIRCULAR_OUTPUT"
      FAILED=1
    else
      echo "✅ Nenhuma dependência circular encontrada."
    fi
  else
    echo "ℹ️ Diretório 'src/' não encontrado. Pulando verificação do Madge."
  fi
else
  echo "ℹ️ npx não disponível ou package.json ausente. Pulando análise de ciclos."
fi

# 2. Checagem de Dependências Mortas ou Não Utilizadas
echo "🧹 [2/3] Verificando dependências órfãs e código morto..."
if command -v npx >/dev/null 2>&1 && [ -f "package.json" ]; then
  if [ -f "knip.json" ] || [ -f "knip.jsonc" ] || [ -f ".harness/configs/knip.json.sample" ]; then
    KNIP_CONFIG_FLAG=""
    [ -f "knip.json" ] || KNIP_CONFIG_FLAG="--config .harness/configs/knip.json.sample"
    
    echo "ℹ️ Executando Knip para detecção de dependências e exports não utilizados..."
    KNIP_REPORT=$(npx --yes knip $KNIP_CONFIG_FLAG --reporter compact 2>/dev/null || true)
    if [ -n "$KNIP_REPORT" ]; then
      echo "⚠️ [ALERTA KNIP] Dependências ou exports não utilizados encontrados:"
      echo "$KNIP_REPORT" | head -n 15
      echo "💡 Dica: remova pacotes não utilizados de package.json ou limpe exports obsoletos."
    else
      echo "✅ Nenhuma dependência morta detectada pelo Knip."
    fi
  elif command -v depcheck >/dev/null 2>&1; then
    depcheck || true
  else
    echo "ℹ️ Knip/Depcheck não configurado. Use .harness/configs/knip.json.sample para ativar."
  fi
fi

# 3. Auditoria de Vulnerabilidades
echo "🛡️ [3/3] Auditando vulnerabilidades conhecidas em pacotes..."
if [ -f "package.json" ]; then
  if command -v npm >/dev/null 2>&1 && [ -f "package-lock.json" ]; then
    AUDIT_OUTPUT=$(npm audit --audit-level=high 2>&1 || true)
    if echo "$AUDIT_OUTPUT" | grep -qiE "(critical|high)"; then
      echo "⚠️ [ALERTA SEGURANÇA] Vulnerabilidades de alta severidade encontradas no npm audit:"
      echo "$AUDIT_OUTPUT" | head -n 15
      # Dependendo da política corporativa, pode bloquear ou alertar
      echo "💡 Execute 'npm audit fix' para remediar as vulnerabilidades detectadas."
    else
      echo "✅ Nenhuma vulnerabilidade de alta criticidade encontrada."
    fi
  elif command -v pnpm >/dev/null 2>&1 && [ -f "pnpm-lock.yaml" ]; then
    pnpm audit --audit-level high || true
  elif command -v yarn >/dev/null 2>&1 && [ -f "yarn.lock" ]; then
    yarn audit --level high || true
  fi
fi

if [ "$FAILED" -ne 0 ]; then
  echo "🚫 [DEPENDENCY GUARD] Auditoria de dependências FALHOU. Elimine os ciclos identificados."
  exit 1
fi

echo "🎉 [DEPENDENCY GUARD] Higiene de dependências validada com sucesso!"
exit 0
