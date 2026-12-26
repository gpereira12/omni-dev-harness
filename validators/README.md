# Omni-Dev-Harness Polyglot Validators

Single-source-of-truth code-quality, complexity, and module-budget validators shared across all non-Immaculata projects.

## Contents

- `oxlint.json` — Shared Rust `oxlint` ruleset enforcing:
  - `no-explicit-any` (`error`)
  - `no-nested-ternary` (`error`)
  - `complexity <= 7` (`error`)
  - `max-depth <= 3`, `no-unused-vars`, `eqeqeq`, `no-duplicate-imports`, React hooks rules
- `ast-grep-rules/no-nested-ternary.yml` — Polyglot `ast-grep` rules for TS, TSX, JS, PHP, and Python.
- `ast-grep-rules/no-any-or-weak-types.yml` — Polyglot `ast-grep` rules forbidding `any` (TS/TSX/Python), `mixed` (PHP), `@type {any}` (JS), and legacy `interface{}` (Go).
- `pwa-audit.mjs` — 2026 Modern PWA Standards gate checking Web App Manifest (`id`, separated `any`/`maskable` PNG icons), WCAG 2.2 AA viewport (`viewport-fit=cover`, zero `user-scalable=no`), controlled Service Worker `SKIP_WAITING` lifecycle, and `/sw.js` `Cache-Control: no-store` protection against CDN Cache Traps.
- `omni-validate.sh` — Portable CLI runner checking the `<=250 LOC` module budget and invoking installed native/Rust linters + `pwa-audit.mjs` with graceful skip messages when not applicable.

## Usage

```bash
# Advisory run (reports budget warnings and skips missing linters)
/Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/validators/omni-validate.sh /path/to/project

# Strict CI mode (exits non-zero on budget or linter failures)
/Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/validators/omni-validate.sh /path/to/project --strict
```

Override the module LOC budget if needed via `OMNI_MAX_LOC=250`.

## Project Integration

| Project | Stack | How It Plugs In |
| --- | --- | --- |
| **Acutis** | PHP / TypeScript / Python | Runs `omni-validate.sh` across backend (`php -l`, `ruff`), frontend (`oxlint -c validators/oxlint.json`), and `ast-grep` rules for `mixed`/`any`/nested ternaries. |
| **Qompyl** | TypeScript / React | Extends or passes `validators/oxlint.json` to `oxlint`, enforces `<=250 LOC` across `.ts`/`.tsx`, and runs `no-nested-ternary.yml` + `no-any-or-weak-types.yml`. |
| **Argus / DryDock** | TypeScript / Vue / Go | Checks `frontend/` with `oxlint` + `<=250 LOC` budget, `internal/` with `golangci-lint` or `go vet`, and Go `interface{}` via `ast-grep`. |
| **Livros** | TypeScript / Web | Plugs `omni-validate.sh` into pre-commit / Taskfile to enforce `<=250 LOC` modules, `complexity <= 7`, and zero `any`. |

## Recommended Local Tooling

```bash
brew install oxlint ast-grep ruff golangci-lint
```
