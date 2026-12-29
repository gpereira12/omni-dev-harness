---
trigger: always_on
---

# 🤖 AI Agent Governance & Model Tiering

## 1. Model Tiering Strategy: System 1 First
To optimize cost and latency, agents must adhere to the four-tier execution model:
- **Tier 0 (System 1 / Fast Decision & Lexical Lookup)**: `decision_evaluate`, `decision_check` (`gemini-decision-1`) e busca cirúrgica local (`surgical_grep` / alias `jev_grep` via `rg --json`).
  - *Uses*: Structured decisions (Choice, Score, Noul/Boolean), fast routing, subagent assignment, intent triage, and exact symbol/pattern lookup without reading whole files.
  - *Latency & Cost*: 50–300ms, ~$0.042/1M input tokens (decisions) / R$0 (local grep).
- **Tier 0.5 (Local Bulk Reader — R$0)**: `bulk_read` via local Ollama (`qwen3.5:4b`, default) → Cloudflare Workers AI → Gemini Flash-Lite, with deterministic ripgrep fallback and server-side citation verification.
  - *Uses*: Multi-file codebase understanding, cross-file tracing, and extracting verbatim verified XML snippets (`<file path="..." lines="Lx-Ly">`) before escalating to frontier models.
  - *Cost*: R$0 local (Ollama), bounded output token budget.
- **Tier 1 (Lightweight / ~80% of generative tasks)**: `gemini-3.5-flash-lite`, `gemini-helium`, Claude Haiku-class.
  - *Uses*: Code generation, CRUD, refactoring small modules, contract testing, schema mapping, and boilerplate scaffolding.
- **Tier 2 (Frontier Reasoning / 10–20% of tasks)**: Gemini 4, Claude Opus-class.
  - *Uses*: Complex architectural decisions, multi-step solvers, cross-service refactorings, and security audits.

## 2. Context Management: "Context is a Budget" & Selective Retrieval
- **Selective Retrieval Enforced**: Use `surgical_grep` / `jev_grep` for targeted lookup and `bulk_read` for multi-file understanding. Full reads of files larger than **350 lines** without an explicit line range are **blocked by the `context-budget` hook**.
- Subagents run in isolated, ephemeral contexts.
- Subagents must return only structured summaries to the parent orchestrator to prevent context pollution and hallucinations.
- Use Semantic Caching (Redis + Embeddings) for repeated user inquiries.

## 3. Cognitive Patterns
- **ReAct Loop**: Use for exploratory research, debugging, and dynamic investigation.
- **Plan-and-Execute**: Use for deterministic workflows, migrations, scaffolding, and CI/CD pipelines.

## 4. Guardrails & Human-in-the-Loop (HITL)
- Destructive actions (dropping database tables, mass refunds, account deletions) MUST NOT execute autonomously. They require explicit human approval via a pending state.
- Validate all agent outputs against Zod/JSON Schemas before invoking downstream APIs or tools.
