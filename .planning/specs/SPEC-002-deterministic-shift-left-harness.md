---
id: SPEC-002
title: Deterministic Shift-Left Harness, Progressive Ratchet, 3 Elemental Skills, Blinded Review & Portable Overlays
status: In Progress
adr_ref: ADR-002
date: 2026-12-30
---

# SPEC-002: Deterministic Shift-Left Harness & Portable Overlays

## 1. Objetivo Direto
Implementar a evolução v1.1 do `omni-dev-harness` (Track 1 isolada):
1. Expandir bloqueios mecânicos (`ast-grep`) para Base64 de mídia, identificadores de mock em produção e `catch`/`except` vazio silencioso.
2. Introduzir o **Architectural Ratchet** (`omni validate --changed --strict`) e fechar brechas *fail-open* em `test-matrix.sh` (Zero-Work Guard + regressão sem `|| true`) e `hardening-sensor.sh` (`tenant_id` via AST).
3. Enxugar `AGENTS.md.template`, criar as 3 skills elementares (`design-principles`, `project-goals`, `empirical-research`), instituir revisão cega com *live repro* (`code-reviewer.md`, `guardian.md`, `blinded-pack.json`) e o comando `omni eval-skill`.
4. Adicionar portabilidade de shadow overlays (`omni overlay export` / `omni overlay import` com checksum SHA-256).

## 2. Arquitetura & Fluxo de Decisão

```mermaid
flowchart LR
    Diff["git diff / untracked"] --> Ratchet["ratchet-files.mjs"]
    Ratchet -->|"Novo > 250 ou Legado piorou"| Fail1["FAIL: module-budget"]
    Ratchet -->|"Limpo / Legado <= baseLoc"| Gates["oxlint + oxfmt + ruff + ast-grep"]
    Gates -->|"AST / Lint violation"| Fail2["FAIL: deterministic gate"]
    Gates -->|"Pass"| Matrix["test-matrix.sh --strict (Zero-Work Guard)"]
    Matrix -->|"Pass"| Review["Blinded Review (Live Repro, <= 2 rounds)"]
```

## 3. Fronteira de Escopo (Arquivos Afetados)

- `[NEW]` `.planning/decisions/ADR-002-deterministic-shift-left-judgment-skills.md`
- `[NEW]` `.planning/specs/SPEC-002-deterministic-shift-left-harness.md`
- `[NEW]` `validators/ast-grep-rules/no-base64-media-payload.yml`
- `[NEW]` `validators/ast-grep-rules/no-prod-mock-data.yml`
- `[NEW]` `validators/ast-grep-rules/no-silent-empty-catch.yml`
- `[MODIFY]` `tests/fixtures/ast-grep/bad/violations.ts`
- `[MODIFY]` `tests/fixtures/ast-grep/bad/violations.py`
- `[MODIFY]` `tests/ast-grep.test.mjs`
- `[NEW]` `validators/ratchet-files.mjs`
- `[MODIFY]` `validators/omni-validate.sh`
- `[MODIFY]` `harness-template/.harness/hooks/test-matrix.sh`
- `[MODIFY]` `harness-template/.harness/hooks/hardening-sensor.sh`
- `[NEW]` `harness-template/.harness/skills/design-principles/SKILL.md`
- `[NEW]` `harness-template/.harness/skills/project-goals/SKILL.md`
- `[NEW]` `harness-template/.harness/skills/empirical-research/SKILL.md`
- `[MODIFY]` `harness-template/AGENTS.md.template`
- `[MODIFY]` `harness-template/.harness/agents/code-reviewer.md`
- `[MODIFY]` `harness-template/.harness/agents/guardian.md`
- `[NEW]` `harness-template/.harness/packs/blinded-pack.json`
- `[NEW]` `bin/commands/eval-skill.mjs`
- `[NEW]` `bin/commands/overlay-bundle.mjs`
- `[MODIFY]` `bin/commands/overlay.mjs`
- `[MODIFY]` `bin/omni.js`
- `[MODIFY]` `README.md`
- `[NEW]` `tests/ratchet-and-gates.test.mjs`
- `[NEW]` `tests/eval-skill-and-bundle.test.mjs`

## 4. Contratos Principais

- **Ratchet (`--changed`):** arquivo novo `> maxLoc` (`added_exceeds_budget`), arquivo que cruzou teto (`crossed_budget_ceiling`), arquivo legado que cresceu (`legacy_loc_regressed`). Arquivo legado `<= baseLoc` passa.
- **`omni eval-skill`:** `--suite <suite.json> --baseline <base.json> --candidate <cand.json> [--skill <path>] [--receipt <out.json>] [--json]`. Veredictos: `SHIP` (exit 0, `lift > 0 && regressions === 0`), `DROP_ZERO_LIFT` (exit 1, `lift === 0`), `DROP_REGRESSION` (exit 1, `regressions > 0 || lift < 0`).
- **`omni overlay export/import`:** bundle JSON v1.0.0 com `sha256` sobre `{ slug, files }`; `import` valida integridade e rejeita path traversal (`..`), mantendo `targetDir` intocado.

## 5. Matriz de Verificação
- [ ] `npm test` (todos os 37 testes existentes + novos testes de ratchet, gates, `eval-skill` e `overlay export/import`) com `0` falhas.
- [ ] `node ./bin/omni.js validate . --changed --strict` com `exitCode=0`.
- [ ] `harness-template/AGENTS.md.template` `< 6000` bytes.
