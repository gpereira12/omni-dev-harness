---
id: ADR-001
title: Token Economy — Hard Context-Budget Interceptor, Verified Bulk Reader & Cost Insights
status: Accepted
author: omni-hooks (Antigravity Swarm)
date: 2026-12-29
---

# ADR-001: Token Economy — Hard Context-Budget Interceptor, Verified Bulk Reader & Cost Insights

## 1. Contexto & Problema
Sessões de agentes de IA no ecossistema Omni (`Painel Familiar`, `acutis`, `Qompyl`, `immaculata/Concordia`, `TeclaT`, `editora`, `drydock`, `Livros`) consomem dezenas de milhares de tokens de entrada por turno ao ler arquivos inteiros (>350 LOC) com modelos frontier. Embora o harness já possua a regra textual *"Contexto é Orçamento"* e mencione `jev_grep`, a conformidade depende apenas de prompt/instrução escrita — o que modelos frontier ignoram sob pressão de contexto. Além disso, não há visibilidade de consumo por projeto/sessão nem uma ferramenta de leitura em massa com modelo barato e verificação determinística (padrão Spotify `shunt`).

## 2. Evidências Empíricas na Codebase
- [ai-agent-governance.md](file:///Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/.agent/rules/ai-agent-governance.md#L12-L19): Regra "Contexto é Orçamento" é puramente textual (nenhum hook determinístico a aplica) e tabela de modelos está desatualizada (Gemini 2.0 Flash / Claude 3.7).
- [AGENTS.md.template](file:///Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/harness-template/AGENTS.md.template#L23): Cita `jev_grep`, ferramenta inexistente no servidor MCP (cujo nome real é `surgical_grep`), e o servidor MCP `omni-dev` não está registrado globalmente.
- [decision-tools.ts](file:///Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/mcp-template/src/tools/decision-tools.ts#L163-L211): `surgical_grep` usa `lines.findIndex(...)` retornando apenas a 1ª ocorrência por arquivo, sem `ripgrep` e sem ranking por densidade.
- [hooks.json](file:///Users/gabrielpereira/.gemini/config/hooks.json): Hooks globais atuais cobrem apenas `argus-runtime-sync` e `gabriel-voice-curator`; não existe interceptor `PreToolUse` de leitura nem hook `Stop` de telemetria de tokens.
- [acutis/.claude/settings.json](file:///Users/gabrielpereira/Desktop/Projetos/Nexus/acutis/.claude/settings.json): Apenas `guard-db-operations.sh` em `PreToolUse`; projetos Claude Code não recebem interceptação de leitura nem ledger via `omni init`.

## 3. Alternativas Consideradas

### Alternativa A: Interceptação Determinística (`PreToolUse`) + Bulk Reader Verificado + Ledger Local (Recomendada)
- **Como funciona:**
  1. **P0 — Interceptor `context-budget.mjs`**: Hook `PreToolUse` zero-deps em Node (suportando protocolos Antigravity e Claude Code) bloqueia leituras completas de arquivos `>350 LOC` (configurável via `OMNI_CONTEXT_BUDGET_LINES`, allowlist `.planning/**` e `*.md <= 800 LOC`, fail-open para arquivos ausentes/binários) e orienta o uso de `surgical_grep`/`jev_grep`, `bulk_read` ou range explícito (`StartLine/EndLine` ou `offset/limit`).
  2. **P0 — MCP `bulk_read` + `surgical_grep`/`jev_grep`**: Ferramenta MCP `bulk_read` roteia leitura multi-arquivo para o modelo mais barato disponível (Ollama local `qwen3.5:4b` a R$ 0 → Cloudflare Workers AI → Gemini Flash-Lite, com circuit breaker e fallback determinístico via ripgrep), emitindo XML com **citações verificadas contra o disco** (descartando alucinações). `surgical_grep` reescrito com `rg --json` + alias `jev_grep`.
  3. **P1 — Cost Insights (`token-ledger.mjs` + `omni insights`)**: Hook `Stop` (fail-open) estima tokens (`chars/4`) do `transcriptPath` e contabiliza `blockedReads` em `~/.argus/token-ledger.jsonl`, consultável via `omni insights [--week] [--json]`.
  4. **P1 — Distribuição Segura**: `omni init` faz merge idempotente em `.agents/hooks.json` e `.claude/settings.json` sem sobrescrever hooks existentes; instalação global em `~/.gemini/config/hooks.json` e `~/.gemini/config/mcp_config.json`.
  5. **P2 — Distillation (Backlog)**: Geração de dataset *gold* com frontier + avaliação local em `qwen` para triagens recorrentes do Argus (documentado apenas como backlog nesta fase).
- **Prós:**
  - Aplicação determinística (impossível de ser ignorada pelo LLM).
  - Custo zero no caminho primário de `bulk_read` (Ollama local) e anti-alucinação determinística na verificação em disco.
  - Zero dependências externas nos hooks (`<15ms` de latência) e fail-open garantindo resiliência.
  - Telemetria local permite provar redução de tokens antes/depois.
- **Contras & Trade-offs:**
  - Agentes precisam de 1 chamada extra quando tentam leitura completa sem range (mitigado por mensagem `reason` clara e instrução atualizada no `AGENTS.md`).
  - Estimativa `chars/4` é aproximada (não usa tokenizador exato de cada modelo), mas suficiente para tendências relativas e rankings por projeto/sessão.

### Alternativa B: Apenas Reforço de Prompt (`AGENTS.md` / `CLAUDE.md`) sem Hook de Bloqueio
- **Como funciona:** Reescrever regras em `AGENTS.md` e `ai-agent-governance.md` instruindo explicitamente o agente a nunca ler arquivos `>350` linhas sem range.
- **Prós:** Zero código novo de hook; sem risco de falso bloqueio.
- **Contras & Trade-offs:** Evidência empírica (inclusive do Spotify `shunt`) mostra que instruções textuais são ignoradas frequentemente em sessões longas; não produz métricas de bloqueios evitados.

### Alternativa C: Proxy HTTP Centralizado Interceptando Payloads de LLM
- **Como funciona:** Colocar um proxy reverso entre IDE/CLI e APIs dos provedores para truncar ou resumir arquivos no tráfego HTTP.
- **Prós:** Independe de hooks do host.
- **Contras & Trade-offs:** Alta complexidade operacional, quebra TLS/auth gerenciados por Antigravity/Claude Code, risco de corromper cache de prompt e violar fronteiras de segurança.

## 4. Decisão Final & Justificativa
Escolhemos a **Alternativa A** por combinar bloqueio determinístico leve (`PreToolUse`, zero-deps, fail-open), alternativa produtiva imediata (`surgical_grep`/`jev_grep` + `bulk_read` com citações verificadas a custo zero local) e observabilidade local (`token-ledger.mjs` + `omni insights`), preservando hooks existentes em todos os projetos.

## 5. Consequências & Invariantes
- **O que melhora:** Redução alvo de >=50% nos tokens de contexto em tarefas reading-heavy; zero leituras completas não justificadas de arquivos >350 LOC; 0% de trechos inventados no `bulk_read`; visibilidade de custo por projeto.
- **O que precisa ser monitorado / Dívidas aceitas:**
  - Acompanhar falsos positivos no allowlist de `context-budget.mjs` (ex.: arquivos de configuração grandes) usando `OMNI_CONTEXT_BUDGET_LINES` ou `OMNI_CONTEXT_BUDGET_DISABLED=1`.
  - P2 (Distillation para triagens do Argus) permanece no backlog para fase futura.
  - Credenciais em `~/.gemini/antigravity/mcp_config.json` (PAT em texto puro) fora de escopo desta ADR, mantidas sem leitura/exposição.
