---
id: SPEC-{{NUMBER}}
title: {{TITLE}}
status: Draft # Draft | Approved | In Progress | Completed
sub_project: {{SUB_PROJECT}}
date: {{DATE}}
---

# SPEC-{{NUMBER}}: {{TITLE}}

## 1. Intent & Scope (1 Paragraph)
Concise statement of the problem, the intended system outcome, and what is explicitly out of scope.

## 2. EARS Behavioral Obligations
Each requirement MUST be testable, unambiguous, and written in **EARS** syntax (`WHEN <trigger>, THE SYSTEM SHALL <behavior>` or `IF <precondition>, THEN THE SYSTEM SHALL <behavior>`).

- **REQ-01 (Happy Path):** WHEN `<trigger>`, THE SYSTEM SHALL `<observable behavior>`.
- **REQ-02 (Validation / Guardrail):** IF `<invalid input or precondition>`, THEN THE SYSTEM SHALL `<reject / fail-safe behavior>`.
- **REQ-03 (Resilience / Idempotency):** WHEN `<retry, timeout, or partial failure>`, THE SYSTEM SHALL `<deterministic recovery>`.

## 3. One-Way Doors (Irreversible Decisions)
Document any schema, API contract, storage format, or security boundary change that is costly or impossible to reverse after release. Write `None` if all changes are reversible.

- **OWD-01:** `<Decision>` — *Rationale & migration/rollback constraint.*

## 4. Interface Boundaries & Arquivos Afetados
### Arquivos Afetados (Strict Scope — ONLY these files may be modified)
- `[MODIFY]` `path/to/existing_file`
- `[NEW]` `path/to/new_file`
- `[DELETE]` `path/to/obsolete_file`

> [!WARNING]
> Changes outside `Arquivos Afetados` are forbidden. Out-of-scope discoveries MUST be logged in `.planning/BACKLOG.md`.

### Interface Contracts
```text
// Public types, ports, endpoints, or CLI flags introduced/changed
```

## 5. Independent QA Verification Checklist
*(To be verified by an independent verifier, not the author.)*

- [ ] **EARS Traceability:** Every `REQ-*` obligation has at least one automated test or deterministic check.
- [ ] **One-Way Doors:** All `OWD-*` constraints are reviewed, backward-compatible, or have an explicit migration path.
- [ ] **Scope Boundary:** `git diff --name-only` contains ONLY files listed in `Arquivos Afetados`.
- [ ] **Static & Quality Gates:** Typecheck, linter, module LOC budget ($\le 250$ LOC), and complexity limits pass.
- [ ] **UI Dual-Viewport Evidence (mandatory when spec/diff touches UI):** `.planning/evidence/SPEC-{{NUMBER}}/desktop.png` (`1280x800`), `mobile.png` (`390x844`), and `evidence.json` generated via `node .harness/scripts/capture-ui-evidence.mjs --spec SPEC-{{NUMBER}} --url <APP_URL>`, confirming zero mobile horizontal overflow (`mobile.overflowX === false`) and zero console errors.
- [ ] **Regression & Runtime:** Existing test suite passes with zero skipped assertions; no secrets or debug artifacts left behind.
