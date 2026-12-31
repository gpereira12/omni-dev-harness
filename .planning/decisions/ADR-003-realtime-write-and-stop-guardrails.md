# ADR-003: Real-Time Global `PreToolUse` Write-Guard & `PostToolUse`/`Stop` Turn Verifier

- **Status:** Accepted
- **Date:** 2026-12-31
- **Context:** Antigravity (AGY) coding sessions bypassed LOC budgets (generating >1,000-LOC files in `app-concordia`) and Design System / CSS variable rules despite existing Git hooks and `concordia-check` tooling.

## Empirical Evidence

1. `<RULE[user_global]>` forbids agents from running `git commit`, `git push`, or `git pull` unless explicitly requested, so `.husky/pre-commit` (`npm run check:diff`) almost never fires during normal coding turns.
2. `/Users/gabrielpereira/.gemini/config/hooks.json` only configured `omni-context-budget` (`PreToolUse` on `read_file|view_file`) and `omni-token-ledger` (`Stop` token telemetry). There was zero `PreToolUse` write/edit interceptor and zero `Stop` quality gate.
3. `app-concordia/src` accumulated oversized modules (e.g., `AgendaCalendar.css`, `documentRules.ts`, `useCollabChatMutations.ts`, `ThreadDetailPane.tsx`, `MessageBubble.tsx`, `BlogPostEditor.tsx`) and occasional Design System drift (`style={{}}`, `sx={{}}`, hardcoded `#hex`/`rgb()`, `!important`, raw MUI `<TextField>`/`<Select>`/`<Popover>`/`<Menu>`, legacy `<TableCard>`/`<SelectPicker>`, unknown tokens `--color-on-surface*`/`--color-danger`).
4. `/opt/homebrew/lib/node_modules/@omni/dev-harness` is symlinked directly to `/Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness`, making global hooks immediately addressable without modifying tracked files inside shared multi-dev repositories.

## Alternatives Considered

### Option A: Rely on Git `pre-commit` Hooks Only
- **Pros:** Zero AGY hook latency; already configured in some repos.
- **Cons:** Never fires during normal AGY turns because agents do not commit. Oversized files and DS violations reach the user review unchallenged.

### Option B: `PreToolUse` Regex/LOC Interceptor Only
- **Pros:** Extremely fast (`< 20ms`), blocks bad writes before disk mutation.
- **Cons:** Cannot run cross-file AST (`sg`) rules or Concórdia's native Rust `concordia-check` standards binary, and never emits `verification-receipt.json` for `omni overlay show <slug>`.

### Option C: 2-Layer `PreToolUse` Write-Guard + `PostToolUse`/`Stop` Scoped Turn Verifier (Chosen)
- **Pros:**
  - Layer 1 (`write-guard.mjs`) blocks >`maxLoc` files, legacy LOC growth (progressive ratchet), hardcoded colors, invalid tokens, inline `style`/`sx`, `!important`, raw UI primitives, and monolithic multi-component `.tsx` dumps *before* touching disk (`< 20ms`, 0 LLM tokens).
  - Layer 2 (`stop-verify.mjs`) tracks files edited during the turn via `--post-tool`, then on `Stop` runs `write-guard`, `ast-grep` (`sg`) core + overlay rules, and native Rust `concordia-check standards --json` strictly scoped to the turn's edited files. Writes `verification-receipt.json`, logs `guardrail-events.jsonl`, and emits `{"decision": "continue", "reason": "..."}` once (`!continuationActive`) for zero-human auto-healing without infinite loops.
  - Zero pollution in shared multi-dev git sub-repos (Concórdia, Acutis, Qompyl, TeclaT).
- **Cons:** Small synchronous overhead per write/edit (`< 20ms`) and per turn stop (`< 250ms`–`8s` max if `concordia-check` runs). Mitigated via strict timeouts and scoped file sets.

## Decision

Adopt **Option C**, implementing `project-profile.mjs`, `write-guard-rules.mjs`, `write-guard.mjs`, and `stop-verify.mjs` inside `harness-template/.harness/hooks/`, wiring them into global `/Users/gabrielpereira/.gemini/config/hooks.json` alongside existing hooks, and surfacing blocked writes & receipt statuses in `token-ledger.mjs`, `omni insights`, and `omni overlay list`.
