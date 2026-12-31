# SPEC-003: Real-Time Write-Guard & Scoped Turn-Stop Verifier

- **Status:** Approved
- **ADR:** [ADR-003](../decisions/ADR-003-realtime-write-and-stop-guardrails.md)
- **Date:** 2026-12-31

## 1. Objective

Enforce LOC budgets (progressive ratchet + hard ceilings), Design System rules, CSS token usage, and componentization deterministically across Concórdia, Acutis, Qompyl, TeclaT, and default projects directly inside Antigravity (AGY) and Claude Code lifecycle hooks — without waiting for `git commit` and without modifying tracked files in shared sub-repos.

## 2. Affected Files

### Created
- `harness-template/.harness/hooks/project-profile-specs.mjs` (`<= 140` LOC)
- `harness-template/.harness/hooks/project-profile.mjs` (`<= 180` LOC)
- `harness-template/.harness/hooks/write-guard-loc.mjs` (`<= 100` LOC)
- `harness-template/.harness/hooks/write-guard-rules.mjs` (`<= 230` LOC)
- `harness-template/.harness/hooks/write-guard.mjs` (`<= 250` LOC)
- `harness-template/.harness/hooks/stop-verify-gates.mjs` (`<= 140` LOC)
- `harness-template/.harness/hooks/stop-verify.mjs` (`<= 235` LOC)
- `tests/write-guard-and-stop-verify.test.mjs` (`<= 250` LOC)
- `.planning/decisions/ADR-003-realtime-write-and-stop-guardrails.md`
- `.planning/specs/SPEC-003-realtime-write-and-stop-guardrails.md`

### Modified
- `validators/ratchet-files.mjs` (add `.css`, `.scss`, `.njk`, `.cs` to `VALID_EXTS`)
- `harness-template/.harness/hooks/token-ledger.mjs` (count `blockedWrites` & `autoHeals`)
- `bin/commands/insights.mjs` (report `blockedWrites` & `autoHeals`, zero `console.*`)
- `bin/commands/overlay.mjs` (show latest receipt status in `listOverlays`, zero `console.*`)
- `bin/commands/hooks-config.mjs` (wire `omni-write-guard` and `omni-turn-verifier`)
- `tests/init-hooks.test.mjs` (assert new hooks are merged idempotently)

### External Configs (Non-Repo-Polluting)
- `/Users/gabrielpereira/.gemini/config/hooks.json`
- `/Users/gabrielpereira/.argus/overlays/concordia/overlay.json`

## 3. Hook Contracts (Protojson-Strict)

1. **`PreToolUse` (`write-guard.mjs`):**
   - Intercepts AGY `write_file | edit_file | replace_file_content | multi_replace_file_content` and Claude `Write | Edit | MultiEdit`.
   - Simulates `nextContent` in memory before disk write.
   - Outputs `{"decision": "deny", "reason": "[omni write-guard] ..."}` (AGY) or `hookSpecificOutput` (Claude) with exit code `0`, or `"{}"` on allow/fail-open.
   - Logs blocks to `<ledgerDir>/blocked-writes.jsonl`.
   - Bypass flag: `OMNI_WRITE_GUARD_DISABLED=1`.
2. **`PostToolUse` (`stop-verify.mjs --post-tool`):**
   - Tracks successfully written/edited auditable files in `<ledgerDir>/session-edits/<safeConvId>.json`.
   - Always outputs `"{}"` with exit code `0`.
3. **`Stop` (`stop-verify.mjs`):**
   - Runs only on normal turn completion (`terminationReason === "NO_TOOL_CALL"` or omitted).
   - Evaluates tracked edited files grouped by project profile:
     1. `omni-write-guard` disk check (`HEAD` baseline via `git show` when in Git).
     2. `ast-grep` (`sg`) scan using core + overlay rules (if `sg` is on PATH).
     3. Native Rust `concordia-check standards --json` for Concórdia repos (`app`, `api`, `storefront`, `agent`), scoped to edited files with `8000ms` timeout.
   - Writes `<overlayDir>/reports/verification-receipt.json` when overlay dir exists.
   - Logs to `<ledgerDir>/guardrail-events.jsonl` and deletes session-edits file.
   - Emits `{"decision": "continue", "reason": "..."}` (AGY) or `{"decision": "block", "reason": "..."}` (Claude) only when violations exist and `!continuationActive && !stop_hook_active && OMNI_STOP_VERIFY_DISABLED !== "1"`.

## 4. Test Matrix

| Case | Expected |
| :--- | :--- |
| New 1,050-LOC `.tsx` in `app-concordia` | Denied (`loc-budget-exceeded`) + logged in `blocked-writes.jsonl` |
| Legacy 900-LOC file grown to 905 | Denied (`loc-ratchet-regression`) |
| Legacy 900-LOC file shrunk to 880 | Allowed (`{}`) |
| Concórdia DS violations (`#ff0000`, `sx={{}}`, `style={{}}`, `!important`, `--mui-palette-*`, `--color-danger`, raw `<TextField>`, `<Select>`, `<TableCard>`) | Denied with actionable `@/core/ui` / OKLCH token guidance |
| Clean Concórdia `@/core/ui` + `var(--color-primary)` + `style={{ '--progress': '50%' }}` + `href="#details"` | Allowed (`{}`) |
| Acutis `components/ui/`, direct `sonner`, `session.user.role ===`, `"FINANCEIRO"` | Denied with Atomic Design / `DEC-rbac-banco` / `DEC-asaas` message |
| TeclaT `obt-app` importing `@mui/material` `<TextField>` | Denied with `@obt/ui` message |
| `stop-verify.mjs` lifecycle (`--post-tool` -> `Stop` fail -> fix -> `Stop` continuation pass) | Receipt transitions `fail` -> `pass`; `continue` emitted once, never loops |
| `hooks-config.mjs` `mergeAntigravityHooks` & `mergeClaudeHooks` | Includes `omni-write-guard` & `omni-turn-verifier` idempotently |
