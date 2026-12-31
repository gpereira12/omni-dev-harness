---
id: ADR-002
title: Deterministic Shift-Left, Architectural Ratchet, Elemental Judgment Skills & Portable Overlays
status: Accepted
date: 2026-12-30
---

# ADR-002: Deterministic Shift-Left, Architectural Ratchet, Elemental Judgment Skills & Portable Overlays

## Contexto & Evidências Empíricas

Ao auditar o `omni-dev-harness` atual em comparação com padrões de alta confiabilidade para engenharia com agentes (e os requisitos multi-projeto do ecossistema), identificamos quatro gargalos concretos:

1. **Portões *Fail-Open* e *Silent Skips*:**
   - `harness-template/.harness/hooks/test-matrix.sh` engolia falhas de regressão com `npx vitest related --run $CHANGED_FILES 2>/dev/null || true` e encerrava com `exit 0` mesmo quando nenhum runner de testes era executado.
   - `harness-template/.harness/hooks/hardening-sensor.sh` usava `grep -qE "(selectFrom|updateTable|deleteFrom|insertInto)" "$file" && ! grep -q "tenant_id" "$file"` em nível de arquivo inteiro — permitindo que um arquivo com 1 query filtrada e 1 query sem `tenant_id` passasse sem erro.
2. **Imposto de Prosa Duplicada:**
   - `harness-template/AGENTS.md.template` possuía ~10,7 KB de texto repetindo regras mecânicas (ex.: proibição de Base64, mocks em produção, `any`) que podem ser bloqueadas deterministicamente a custo zero de tokens via `ast-grep` e `oxlint`.
3. **Bloqueio Injusto de Legado em Times Multi-Dev:**
   - Rodar `<= 250 LOC` sobre o repositório inteiro trava correções cirúrgicas em arquivos legados, gerando atrito e uso de `--no-verify`.
4. **Portabilidade Entre Máquinas:**
   - Projetos locais em `overlay` (como Qompyl e TeclaT em outra estação) precisam exportar/importar regras e skills com integridade verificada sem sujar o repositório alvo.

## Alternativas Avaliadas

### Alternativa A — Manter `AGENTS.md` verboso e validações *advisory*
- **Prós:** Zero esforço de migração.
- **Contras:** Alto consumo de janela de contexto, regressões silenciosas em CI/hooks e falsa sensação de segurança.

### Alternativa B — Bloqueio estrito monolítico em 100% do repositório
- **Prós:** Rigor máximo imediato.
- **Contras:** Inviável em repositórios ativos com múltiplos devs e dívida técnica pré-existente; paralisa entregas urgentes.

### Alternativa C — *Deterministic Shift-Left* + Catraca Progressiva (`--changed`) + 3 Skills Elementares + *Blinded Eval* + *Portable Overlays* (Escolhida)
- **Prós:** Move regras mecânicas para `ast-grep`/`oxlint` (0 tokens), fecha *silent skips* e `tenant_id` por call-site AST, aplica catraca progressiva em arquivos modificados (`--changed`), reduz o `AGENTS.md` para julgamento durável em 3 skills elementares (`/design-principles`, `/project-goals`, `/empirical-research`), exige *live repro* na revisão cega, avalia edições de skills via A/B eval (`omni eval-skill`) e permite portar overlays via `export`/`import` com SHA-256.
- **Contras:** Exige disciplina de toolchain local (`oxlint`, `ast-grep`, `gitleaks`, `jq`), já verificada por `omni doctor`.

## Roadmap de Rollout por Trilhas Separadas

| Trilha | Escopo | Estratégia | Status |
| :--- | :--- | :--- | :--- |
| **Track 1** | `omni-dev-harness` | Motor central v1.1 (validadores, hooks, skills, `eval-skill`, `overlay export/import`) | **Ativa (esta ADR/SPEC)** |
| **Track 2** | Universo Concórdia (`api`, `app`, `storefront`, `agent-concordia`, `mcp/*`) | Alinhamento multi-dev com Murilo; catraca in-repo + `theo-concordia[bot]` | Planejada (separada) |
| **Track 3** | Universo Acutis | Aplicação da esteira determinística e catraca progressiva | Planejada (separada) |
| **Track 4** | Qompyl | Shadow overlay local (`omni init --mode overlay`) | Planejada (separada) |
| **Track 5** | TeclaT | Bundle portável (`omni overlay export/import`) para segunda máquina/worktree | Planejada (separada) |
