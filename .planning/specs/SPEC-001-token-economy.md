---
id: SPEC-001
title: Token Economy — Context-Budget Interceptor, Verified Bulk Reader, Surgical Grep & Cost Insights
status: In Progress
adr_ref: ADR-001
date: 2026-12-29
---

# SPEC-001: Token Economy — Context-Budget Interceptor, Verified Bulk Reader, Surgical Grep & Cost Insights

## 1. Objetivo Direto
Implementar no `omni-dev-harness` o método Spotify (`shunt`) adaptado ao ecossistema Omni: (P0) interceptor `PreToolUse` determinístico (`context-budget.mjs`), ferramenta MCP `bulk_read` com citações verificadas em disco (custo zero local primeiro) e reescrita de `surgical_grep` com `rg --json` + alias `jev_grep` registrados globalmente; (P1) telemetria `Stop` (`token-ledger.mjs`) + comando `omni insights`, atualização de tiers de modelos e merge idempotente de hooks no `omni init` e na configuração global do Antigravity; (P2) Distillation registrada exclusivamente em backlog.

## 2. Fronteira de Escopo (Strict Boundary)

### Arquivos Afetados
**Escopo `omni-hooks` (Governança, Hooks, Insights & Init):**
- `[NEW]` `.planning/decisions/ADR-001-token-economy-interceptor-bulk-reader.md`
- `[NEW]` `.planning/specs/SPEC-001-token-economy.md`
- `[NEW]` `harness-template/.harness/hooks/context-budget.mjs`
- `[NEW]` `harness-template/.harness/hooks/token-ledger.mjs`
- `[NEW]` `bin/commands/insights.mjs`
- `[NEW]` `bin/commands/hooks-config.mjs`
- `[MODIFY]` `bin/omni.js`
- `[MODIFY]` `bin/commands/init.mjs`
- `[NEW]` `tests/context-budget.test.mjs`
- `[NEW]` `tests/token-ledger-insights.test.mjs`
- `[NEW]` `tests/init-hooks.test.mjs`
- `[MODIFY (global, pós-aprovação)]` `/Users/gabrielpereira/.gemini/config/hooks.json`

**Escopo `omni-mcp` (MCP Bulk Reader, Surgical Grep, Governança de Tiers & MCP Global):**
- `[NEW]` `mcp-template/src/tools/bulk-read-tools.ts`
- `[MODIFY]` `mcp-template/src/tools/decision-tools.ts`
- `[MODIFY]` `mcp-template/src/index.ts` (registro de `bulk_read` e alias `jev_grep`)
- `[MODIFY]` `.agent/rules/ai-agent-governance.md`
- `[MODIFY]` `harness-template/AGENTS.md.template`
- `[NEW]` `tests/bulk-read.test.mjs` (ou suíte de testes MCP equivalente)
- `[MODIFY (global)]` `/Users/gabrielpereira/.gemini/config/mcp_config.json`

> [!NOTE]
> **P2 — Distillation (Backlog Only):** Geração de dataset *gold* com modelos frontier e avaliação em `qwen` local para triagens recorrentes do Argus (e-mail, collab-chat) NÃO faz parte da implementação desta Spec; fica documentada como item de backlog para sprint futuro.

## 3. Contratos de Tipagem & Interfaces

### 3.1. Interceptor `context-budget.mjs` (PreToolUse)
- **Entrada (stdin JSON):**
  - Antigravity: `{ toolCall: { id, name: "read_file" | "view_file", args: { Path?, AbsolutePath?, StartLine?, EndLine? } }, conversationId?, cwd?, workspacePaths? }`
  - Claude Code: `{ tool_name: "Read", tool_use_id?, session_id?, cwd?, tool_input: { file_path, offset?, limit? } }`
- **Regras:**
  - Limite padrão: `350` linhas (`OMNI_CONTEXT_BUDGET_LINES` configurável; desabilitável via `OMNI_CONTEXT_BUDGET_DISABLED=1`).
  - Allowlist: arquivos em `/.planning/`, arquivos `*.md` com `<= 800` linhas, leituras com intervalo explícito (`StartLine`/`EndLine` ou `offset`/`limit`), arquivos inexistentes/ilegíveis/binários (fail-open).
- **Saída (stdout JSON):**
  - Antigravity deny: `{"decision":"deny","reason":"[omni context-budget] ..."}`; allow: `"{}"`.
  - Claude Code deny: `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"..."}}`; allow: `""`.
- **Telemetria:** Em caso de bloqueio, anexa `{ ts, conversationId, toolCallId, host, path, lines }` em `$OMNI_LEDGER_DIR/blocked-reads.jsonl` (padrão `~/.argus/blocked-reads.jsonl`).

### 3.2. Telemetria `token-ledger.mjs` (Stop) & `omni insights`
- **Entrada (stdin JSON):** `{ conversationId?, session_id?, workspacePaths?, cwd?, transcriptPath?, transcript_path? }`.
- **Registro appended em `~/.argus/token-ledger.jsonl`:**
  ```typescript
  export interface TokenLedgerEntry {
    ts: string; // ISO-8601 UTC
    conversationId: string;
    workspace: string;
    project: string; // slug derivado do basename do workspace
    estTokens: number; // Math.ceil(chars / 4)
    blockedReads: number; // contagem correlacionada em blocked-reads.jsonl
  }
  ```
- **CLI:** `omni insights [--week] [--days N] [--json] [--ledger <path>]` — agrega por `conversationId` (evitando dupla contagem em múltiplos eventos `Stop` da mesma sessão), produz totais por projeto, top sessões e total de leituras bloqueadas.

### 3.3. MCP `bulk_read` & `surgical_grep` / `jev_grep` (Owned by `omni-mcp`)
```typescript
export interface BulkReadInput {
  question: string;
  paths?: string[];
  glob?: string;
  maxTokens?: number;
}
// Roteamento: Ollama local (qwen3.5:4b, R$0) -> Workers AI -> Gemini Flash-Lite -> fallback ripgrep determinístico.
// Saída XML verificada contra disco: <file path="..." lines="Lx-Ly">trecho literal</file> + <answer>...</answer>.
```
- `surgical_grep` (e alias `jev_grep`): busca via `rg --json` com fallback JS puro, retornando todas as ocorrências ranqueadas por densidade de hits, com linhas de contexto e teto de bytes.

### 3.4. Merge de Hooks em `omni init` & Global
- Projeto (`.agents/hooks.json`): merge preservando chaves existentes, adicionando `"omni-context-budget"` (`PreToolUse`, matcher `"read_file|view_file"`) e `"omni-token-ledger"` (`Stop`).
- Projeto (`.claude/settings.json`): merge preservando `hooks.PreToolUse` / `hooks.Stop` existentes (ex.: `guard-db-operations.sh`), adicionando `Read` → `context-budget.mjs` e `Stop` → `token-ledger.mjs` sem duplicação.
- Global (`/Users/gabrielpereira/.gemini/config/hooks.json`): merge preservando `argus-runtime-sync` e `gabriel-voice-curator`, apontando para `/opt/homebrew/lib/node_modules/@omni/dev-harness/harness-template/.harness/hooks/{context-budget,token-ledger}.mjs`.

## 4. Matriz de Verificação, Cenários de Teste & Critérios de Aceitação

### 4.1. Testes Unitários & Integração (`node --test`)
- [ ] **Interceptor — Antigravity**: arquivo `<=350` LOC → allow (`{}`); arquivo `600` LOC sem range → deny com `decision:"deny"` e `reason` citando `surgical_grep`/`bulk_read`/`StartLine/EndLine`; arquivo `600` LOC com `StartLine`/`EndLine` → allow; `view_file` com `AbsolutePath` → suportado.
- [ ] **Interceptor — Claude Code**: `Read` em arquivo `600` LOC sem `offset`/`limit` → `hookSpecificOutput.permissionDecision === "deny"`; com `offset` ou `limit` → allow; ferramenta não-Read (ex.: `Bash`) → allow.
- [ ] **Interceptor — Allowlist & Fail-Open**: `.planning/big.md` (>800 LOC) → allow; `README.md` (500 LOC <= 800) → allow; `huge.md` (900 LOC fora de `.planning/`) → deny; arquivo inexistente, binário ou stdin JSON inválido → allow (fail-open); `OMNI_CONTEXT_BUDGET_LINES` customizado respeitado.
- [ ] **Token Ledger**: Stop hook com `transcriptPath` real grava `{ ts, conversationId, workspace, project, estTokens, blockedReads }` em JSONL; `transcriptPath` ausente ou JSON corrompido → fail-open retornando `{}` e exit 0.
- [ ] **CLI `omni insights`**: agrega sessões deduplicando múltiplos `Stop` da mesma `conversationId`, filtra por `--week`, emite JSON válido com `--json` e funciona em ledger vazio/ausente.
- [ ] **Merge `omni init`**: preserva hooks pré-existentes em `.agents/hooks.json` e `.claude/settings.json` (como `guard-db-operations.sh`), é idempotente em execuções repetidas.
- [ ] **MCP `bulk_read` & `surgical_grep`/`jev_grep` (`omni-mcp`)**: citações verificadas literalmente contra disco (citações inventadas descartadas); fallback determinístico quando modelos indisponíveis; `rg --json` retorna todas as ocorrências ranqueadas.

### 4.2. Regressão & Segurança
- [ ] Suíte existente (`npm test`) 100% verde sem quebras.
- [ ] Zero segredos em diffs; configs globais (`hooks.json`, `mcp_config.json`) permanecem JSON válido preservando entradas existentes.

### 4.3. Orçamento de Módulo & Complexidade
- `context-budget.mjs`: `<= 150` LOC, zero dependências externas.
- Todos os demais arquivos criados/editados: `<= 250` LOC, zero `any`, complexidade ciclomática baixa (`M < 8`).

## 5. Definition of Done
1. `npm test` (incluindo novas suítes) passando 100%.
2. Revisão e aprovação por `@omni-verifier` com payloads reais Antigravity e Claude Code.
3. Instalação global validada em `~/.gemini/config/hooks.json` e `~/.gemini/config/mcp_config.json`.
4. Entrega atômica em blocos via `@git-steward`.
