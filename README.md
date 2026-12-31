# 🌐 Omni Dev Harness

**The Universal AI Engineering Harness, Architecture Standards & Spec-Driven Development (SDD) Engine.**

> **Ambiente de Execução:** O `omni-dev-harness` foi projetado para operar nativamente dentro de assistentes de agentes de IA (**Google Antigravity, Claude Code, OpenAI Codex, OpenCode, Cursor**), garantindo governança, rastreabilidade e máxima eficiência de tokens.

---

## 🏛️ Estrutura do Repositório

```text
omni-dev-harness/
├── .agent/                            <-- Inteligência e Regras para Agentes
│   ├── rules/
│   │   ├── senior-architect.md        <-- Postura, Clean Architecture, SOLID e Autoridade
│   │   ├── skill-router.md            <-- Roteador dinâmico de contexto (Zero Bloat)
│   │   ├── rest-api-18-rules.md       <-- As 18 regras de ouro REST + ISO 8601 UTC
│   │   └── ai-agent-governance.md     <-- Governança de LLMs, Model Tiering e Guardrails
│   │
│   └── skills/
│       ├── master-protocol/           <-- O MIP (Fluxo de Discovery em 7 Fases)
│       ├── software-architecture/     <-- Hexagonal, Outbox, Saga, CQRS, ACL, Sidecar, Bulkhead
│       ├── frontend-design-system/    <-- Next, Vite, Astro, Mobile (Expo/Native), Shadcn, 21st.dev
│       ├── pwa-mobile-architecture/   <-- PWA, Capacitor, Service Workers, Cache Storage & Mobile UX
│       ├── ux-behavioral-psychology/  <-- Leis de UX (Hick, Fitts, Doherty), Carga Cognitiva & Apple Standards
│       ├── distributed-resilience/    <-- Cache-Aside, Consistent Hashing, DLQ, Failover, SKIP LOCKED
│       ├── gcp-devops-infra/          <-- Cloud Run, Cloud SQL, Secret Manager, Pub/Sub, IaC & Migrations
│       └── data-security-rbac/        <-- AuthN (GCIP, Passkeys), AuthZ (Concordia, RBAC/ABAC/ReBAC), LGPD
│
├── frameworks/                        <-- Suíte de Frameworks Metodológicos OMNI
│   ├── OMNI-SAF.md                    <-- Software Architecture Framework (C4, DDD, PACELC, ADRs)
│   ├── OMNI-DAF.md                    <-- Data Architecture Framework (Data Mesh, Contracts, CDC)
│   ├── OMNI-POF.md                    <-- Product & UX Framework (Atomic Design, Discovery)
│   ├── OMNI-REF.md                    <-- Reliability & Full Cycle Framework (Netflix & Google SRE)
│   ├── OMNI-SEC.md                    <-- Security Framework (STRIDE Threat Modeling, Zero Trust)
│   └── OMNI-AIF.md                    <-- Agentic AI Engineering Framework (Cognitive Loops, MCP, Evals)
│
├── harness-template/                  <-- Template Clonável para QUALQUER Projeto
│   ├── AGENTS.md.template             <-- Governança por projeto (Invariantes, SDD, Design System e DoD)
│   ├── .planning/                     <-- Motor SDD (Spec-Driven Development)
│   │   └── templates/
│   │       ├── epic-template.md       <-- Template de Épico Orquestrador (Decomposição e Portões)
│   │       ├── spec-template.md       <-- Template de Spec Técnica com Fronteira de Escopo Rígida
│   │       ├── adr-template.md        <-- Template de ADR com Evidências de Código Obrigatórias
│   │       └── prd-*.md               <-- Templates de PRD por Domínio (Feature, Refactor, Security, etc.)
│   │
│   ├── .harness/
│   │   ├── hooks/
│   │   │   ├── guard-destructive-db.sh<-- Bloqueia drop/reset de banco
│   │   │   ├── pre-commit-check.sh    <-- Sensor de código (Build + Lint + Tests + .env + LOC + M)
│   │   │   ├── hardening-sensor.sh    <-- Orquestrador mestre dos 5 portões de qualidade
│   │   │   ├── test-matrix.sh         <-- Matriz de Testes (Coverage >= 80%, Mutação, Regressão, E2E)
│   │   │   ├── dependency-guard.sh    <-- Higiene de Dependências (Madge circular, Knip dead deps, Audit)
│   │   │   ├── module-budget-guard.sh <-- Orçamento de Módulos (LOC <= 250, Anti-God Files)
│   │   │   └── complexity-guard.sh    <-- Complexidade Ciclomática (M < 5/8) & Métrica CRAP (<= 15)
│   │   ├── configs/                   <-- Configurações Canônicas de Tooling
│   │   │   ├── stryker.config.json.sample   <-- Testes de Mutação (Stryker Mutator)
│   │   │   ├── playwright.config.ts.sample  <-- E2E Headless com Page Object Model
│   │   │   └── knip.json.sample             <-- Detecção de código morto e pacotes órfãos
│   │   ├── agents/
│   │   │   ├── code-reviewer.md       <-- Subagente de revisão estrita
│   │   │   ├── architecture-advisor.md<-- Subagente de diagnóstico e stack
│   │   │   ├── schema-reviewer.md     <-- Subagente de auditoria de schemas de banco
│   │   │   ├── specifier.md           <-- Subagente de contratos e Matriz de Testes na Spec
│   │   │   ├── coder.md               <-- Subagente de implementação cirúrgica
│   │   │   ├── refactorer.md          <-- Subagente de Clean Code e redução de complexidade (M < 5)
│   │   │   ├── guardian.md            <-- Subagente de auditoria de arquitetura, deps e boundaries
│   │   │   ├── hardening.md           <-- Subagente de testes de mutação e índice CRAP
│   │   │   └── qa.md                  <-- Subagente de E2E Playwright e regressão
│   │   └── skills/
│   │       ├── git-worktree-workflow/ <-- Isolamento de sessões paralelas
│   │       └── gsd-architecture-guide/<-- Gestão de estado em .planning/
│
├── mcp-template/                      <-- Servidor MCP Canônico de Desenvolvimento & Memória
│   ├── package.json                   <-- @modelcontextprotocol/sdk + Zod
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts                   <-- Servidor Stdio
│       └── tools/
│           ├── dev-tools.ts           <-- Schemas de banco DDL e contexto de arquitetura
│           ├── knowledge-tools.ts     <-- Busca instantânea de ADRs e Specs (Baixo custo de tokens)
│           ├── jev-tools.ts           <-- Jev System 1 (Choice, Score, Noul) & Jevgrep (Surgical Retrieval)
│           └── gcp-tools.ts           <-- Leitura de logs Cloud Run e Error Reporting
│
└── scripts/
    └── init-harness.sh                <-- Script de instalação em 1 linha para novos repositórios
```

---

## 🧭 O Agente Omni como Consultor de Memória (Advisor Flow)

Durante a fase de setup ou discovery de qualquer projeto, o agente de IA avalia a complexidade arquitetural e sugere a melhor estratégia de memória:

```
                  ┌──────────────────────────────────────────────┐
                  │ 1. DIAGNÓSTICO DO PROJETO PELO AGENTE OMNI   │
                  │ (Volume de código, módulos, complexidade)    │
                  └──────────────────────┬───────────────────────┘
                                         │
                 ┌───────────────────────┴───────────────────────┐
                 │                                               │
                 ▼ Projeto Médio / Grande                        ▼ Projeto Pequeno / Simples
       (Múltiplos módulos, regras de negócio,          (Scripts utilitários, CLIs,
        SaaS, integrações ou múltiplos agentes)         landing pages de 1 repositório)
                 │                                               │
                 ▼                                               ▼
┌─────────────────────────────────────────────────┐ ┌─────────────────────────────────────────┐
│ 💡 SUGESTÃO ATIVA DA IA:                        │ │ 💡 SUGESTÃO ATIVA DA IA:                │
│ "Detectei que este projeto possui alta           │ │ "Este projeto é enxuto. Recomendo       │
│  complexidade de domínio. Sugiro instalarmos    │ │  usar Memória em Arquivos Markdown      │
│  o servidor MCP com Jevgrep Surgical Retrieval  │ │  (knowledge/lessons-learned/), sem      │
│  (mcp-template/ Markdown-Native) para buscas    │ │  necessidade de servidor MCP extra."    │
│  em 0ms e economia massiva de tokens."          │ │                                         │
└─────────────────────────────────────────────────┘ └─────────────────────────────────────────┘
```

---

## 🎯 Pilares do Spec-Driven Development (SDD)

O `omni-dev-harness` implementa um motor de especificação determinística para eliminar o *Scope Creep* e a alucinação de agentes:

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                OMNI-SDD LIFECYCLE                                       │
├─────────────────┬──────────────────┬──────────────────────┬─────────────────────────────┤
│ 1. DISCOVERY    │ 2. PROPOSAL (ADR)│ 3. SPEC TÉCNICA (SDD)│ 4. EXECUÇÃO & VERIFICAÇÃO   │
│ Coleta de fatos │ 2 Alternativas + │ Contrato de código,  │ Implementação cirúrgica,    │
│ e evidências    │ Trade-offs       │ Arquivos afetados e  │ Matriz de Testes & Sensores │
│ na codebase     │ e Decisão Final  │ Matriz de Testes     │ (pre-commit / hardening)    │
└─────────────────┴──────────────────┴──────────────────────┴─────────────────────────────┘
```

1. **Memória Primeiro**: Antes de diagnosticar qualquer problema ou iniciar um épico, o agente consulta a memória persistente (via MCP ou `knowledge/lessons-learned/`).
2. **Evidência Empírica Obrigatória**: O agente comprova a necessidade de qualquer alteração citando linhas de código (`file://...`) e métricas.
3. **Fronteira Rígida de Escopo (Anti-Scope Creep)**: O agente é estritamente proibido de editar arquivos fora da lista `Arquivos Afetados` da Spec aprovada.
4. **Matriz de Testes Concebida na Spec (Spec-Designed Verification)**: Sem o dogma de ciclos TDD repetitivos, os cenários de teste (Unit, Integração, Mutação, Regressão e E2E) são desenhados diretamente na Spec técnica. O código implementado deve satisfazer a matriz planejada.
5. **Regra de Capacidade de Subagentes (3x6)**:
   - Tarefas $\le 6$: Agente principal.
   - Tarefas de 7 a 18: Máximo de 3 subagentes balanceados em paralelo (máx 6 tarefas cada).
   - Tarefas $> 18$: Decomposição em Épicos e Sprints sequenciais.
6. **Design System & UI Catalog-First**: Em projetos frontend com Design System interno ou tema dinâmico, é proibido usar componentes crus de terceiros ou hexadecimais fixos.
7. **Git Worktree & Commits em Blocos Atômicos**: Proibidos commits monolíticos gigantes. Alterações são organizadas por camadas lógicas (Tipos $\rightarrow$ Services $\rightarrow$ UI $\rightarrow$ Testes).
8. **Deploy 100% Human-in-the-Loop**: A IA nunca executa deploys em produção de forma autônoma.

---

## 🔬 Os 4 Pilares de Confiabilidade & Hardening Determinístico

O harness incorpora quatro salvaguardas industriais orquestradas por hooks nativos:

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                                OMNI QUALITY QUADRANT                                    │
├──────────────────────┬──────────────────────────┬───────────────────┬───────────────────┤
│ 1. TEST MATRIX       │ 2. DEPENDENCY HYGIENE    │ 3. MODULE BUDGET  │ 4. COMPLEXITY     │
│ Coverage >= 80%      │ Zero Ciclos (Madge)      │ Max 250 LOC/file  │ McCabe M < 5      │
│ Mutação >= 80%       │ Zero Dead Code (Knip)    │ Anti-God Files    │ Bloqueio em M >= 8│
│ Regressão & E2E POM  │ Auditoria de Vulnerab.   │ Arquivos Enxutos  │ CRAP Score <= 15  │
└──────────────────────┴──────────────────────────┴───────────────────┴───────────────────┘
```

1. **Test Matrix (`test-matrix.sh`)**:
   - **Coverage Determinístico**: $\ge 80\%$ global e em arquivos alterados ($\ge 90\%$ em domínio crítico).
   - **Testes de Mutação (Stryker)**: Eliminação de mutantes sintéticos para garantir asserções reais (Mutation Score $\ge 80\%$).
   - **Suíte de Regressão**: Validação de regressão delta e preservação de contratos.
   - **E2E Headless (Playwright)**: Testes de ponta a ponta com Page Object Model (POM) e zero console errors.

2. **Dependency Hygiene (`dependency-guard.sh`)**:
   - Bloqueio estrito de dependências circulares com `madge`.
   - Remoção de dependências órfãs e exports mortos com `knip`.
   - Auditoria contínua de vulnerabilidades de pacotes via `npm audit`.

3. **Module Budget (`module-budget-guard.sh`)**:
   - Limite de 250 linhas de código por arquivo (alerta a partir de 180 linhas).
   - Decomposição obrigatória de controladores ou serviços monolíticos (*God Files*).

4. **Complexidade Ciclomática & Métrica CRAP (`complexity-guard.sh`)**:
   - McCabe $M < 5$ (padrão ideal), com bloqueio automático se $M \ge 8$.
   - Auditoria do índice de risco:
     $$CRAP(m) = comp(m)^2 \times (1 - cov(m)/100)^3 + comp(m) \le 15$$

---

## ⚡ Como Rodar e Equipar Seus Projetos

### Opção 1: Inicialização em 1 Linha (Local)
Para equipar qualquer projeto existente na sua máquina com governança, SDD e servidor MCP:

```bash
# Execute o script apontando para a pasta do projeto alvo
/Users/gabrielpereira/Desktop/Projetos/Nexus/omni-dev-harness/scripts/init-harness.sh /caminho/do/projeto
```

O script provisionará automaticamente:
1. `AGENTS.md` customizado com as invariantes universais ativas.
2. `.planning/` com subpastas `epics/`, `decisions/`, `specs/`, `templates/` e `BACKLOG.md`.
3. `.harness/` com os hooks (`pre-commit-check.sh`, `guard-destructive-db.sh`, `hardening-sensor.sh`), subagentes, packs (`two-pack`, `four-pack`, `six-pack`) e esteira de handoffs.
4. `mcp_dev/` configurado com ferramentas de desenvolvimento e consulta rápida de conhecimento.
5. `.claude/agents/` com os subagentes de `.harness/agents/` que possuem frontmatter (`code-reviewer`, `architecture-advisor`, `schema-reviewer`), registrados como subagentes nativos do Claude Code — que só descobre agentes nessa pasta.

---

## 🌐 Omni-Forge: Mission Control & Swarm Esteiras

O `omni-forge` é a **Torre de Controle Visual (Dashboard)** e CLI para orquestrar múltiplos agentes em esteiras industriais de código (Two-Pack, Four-Pack e Six-Pack) com portões de aprovação humana (*Attention Gates*).

```bash
# 1. Iniciar o Mission Control Dashboard em http://localhost:4200
./omni-forge

# 2. Registrar um projeto no Forge
./omni-forge add /caminho/do/projeto --name "Meu App" --pack four-pack

# 3. Listar projetos monitorados
./omni-forge list

# 4. Remover um projeto do Forge
./omni-forge remove meu-app
```

---

## 🛡️ Deterministic Shift-Left, Architectural Ratchet & Portable Overlays (v1.1)

- **Catraca Progressiva (`--changed`):** `omni validate [dir] --changed --strict` valida apenas arquivos modificados/novos, bloqueando arquivos novos `> 250 LOC` ou regressões em legados sem travar correções cirúrgicas.
- **3 Skills Elementares de Julgamento:** `.harness/skills/{design-principles,project-goals,empirical-research}/SKILL.md` substituem prosa mecânica duplicada (a mecânica roda via `ast-grep` + `oxlint`).
- **Blinded Review & A/B Skill Eval:** `harness-template/.harness/packs/blinded-pack.json` + `omni eval-skill --suite <suite.json> --baseline <base.json> --candidate <cand.json>` (`SHIP` / `DROP_ZERO_LIFT` / `DROP_REGRESSION`).
- **Overlays Portáveis Entre Máquinas:** `omni overlay export <slug> --out <bundle.json>` e `omni overlay import <bundle.json> --target <worktree>` com validação SHA-256.
- **Pre-Flight Cold-File Scanner (`omni scout`):** `omni scout [dir] [--cold-hours 72] [--max-loc 250] [--limit 5] [--json]` identifica arquivos frios acima do orçamento sem colidir com arquivos sujos, commits recentes ou branches `origin/feat*`/`origin/fix*`.

### Funcionalidades do Dashboard:
- **Portão de ATTENTION**: Interrompe a esteira e solicita aprovação/rejeição humana antes de avançar fases críticas.
- **Kanban da Linha de Montagem**: Exibe cards se movendo entre `SPECIFIER` (SDD / Contrato) $\rightarrow$ `CODER` (Implementação Cirúrgica) $\rightarrow$ `REFACTORER` ($M < 5$) $\rightarrow$ `GUARDIAN` (Multi-tenant/Lint) $\rightarrow$ `DONE`.
- **Work Queue & Telemetria**: Monitoramento em tempo real da esteira ativa, Git Worktrees e integridade do portão de atenção.
- **Raio-X Técnico dos Cards**: Inspeção profunda de manifests JSON, worktrees físicos, hashes de commit e avanço de fase, operando em perfeita simbiose com o Antigravity IDE como arquiteto estratégico.

