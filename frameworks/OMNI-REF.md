# ⚡ OMNI-REF: Reliability & Full Cycle Engineering Framework

O **OMNI-REF** combina o modelo **Full Cycle Developer da Netflix** com as práticas de **Site Reliability Engineering (SRE) do Google** e o **Spec-Designed Verification Quadrant**.

---

## 1. O Modelo Full Cycle Developer (*"You Build It, You Run It"*)

No ecossistema OMNI, o ciclo de vida não termina no `git push`. Ele abrange 6 fases contínuas:

```
[ 1. Design & Plan ] ➔ [ 2. Code & Verify ] ➔ [ 3. Build & Release ] ➔ 
[ 4. Deploy & Split ] ➔ [ 5. Monitor & Telemetry ] ➔ [ 6. Operate & Support ]
```

---

## 2. Quadrante de Testes OMNI & Spec-Designed Verification

Em vez de ciclos dogmáticos de TDD (Red-Green-Refactor), o ecossistema OMNI adota **Spec-Designed Verification**:
- Todos os testes e cenários de aceitação são pensados, arquitetados e registrados diretamente na **Spec Técnica** (`.planning/specs/`) durante o processo de design.
- O código de produção e as asserções de teste são implementados para satisfazer a matriz pré-definida, passando por 4 camadas de validação determinística:

```
                  ┌──────────────────────────────────────────────┐
                  │          SPEC-DESIGNED TEST QUADRANT         │
                  └──────────────────────┬───────────────────────┘
                                         │
                 ┌───────────────────────┼───────────────────────┐
                 │                       │                       │
                 ▼                       ▼                       ▼
      ┌─────────────────────┐ ┌─────────────────────┐ ┌─────────────────────┐
      │ 1. COVERAGE GATE    │ │ 2. MUTATION TESTING │ │ 3. REGRESSION SUITE │
      │ - Statements >= 80% │ │ - Stryker / Polyglot│ │ - Delta Impact run  │
      │ - Lines >= 80%      │ │ - Mutation Score    │ │ - Snapshot checks   │
      │ - Branches >= 75%   │ │   mínimo >= 80%     │ │ - Zero quebras      │
      └─────────────────────┘ └─────────────────────┘ └─────────────────────┘
                                         │
                                         ▼
                              ┌─────────────────────┐
                              │ 4. PLAYWRIGHT E2E   │
                              │ - Headless browser  │
                              │ - Page Object Model │
                              │ - Zero console errs │
                              └─────────────────────┘
```

### 2.1. Cobertura Determinística (Coverage)
- **Statements e Lines**: $\ge 80\%$ (mínimo global e em novos arquivos). Em módulos críticos de domínio (financeiro, authz): $\ge 90\%$.
- **Branches**: $\ge 75\%$.

### 2.2. Testes de Mutação (Mutation Testing)
- Testes convencionais podem ser "verdes por conveniência" (sem asserções suficientes). O teste de mutação introduz mutantes sintéticos no código (alteração de operadores `>`, `<`, `===`, retornos nulos).
- Se os mutantes sobrevivem, os testes são frágeis.
- **Threshold OMNI**: *Mutation Score* $\ge 80\%$.

### 2.3. Prevenção de Regressão & Testes de Impacto Delta
- Identificação e execução automática de testes impactados pelas alterações da branch (`git diff` / test runner `--changed`).
- Preservação estrita de contratos de API e snapshots de dados.

### 2.4. End-to-End (E2E) Headless com Playwright
- Automação headless simulando a jornada crítica do usuário real.
- Uso obrigatório do **Page Object Model (POM)** e seletores semânticos de acessibilidade (`getByRole`, `getByLabel`).
- Zero mensagens de console não tratadas e proibição estrita de diálogos nativos do navegador (`window.alert`, `window.confirm`).

---

## 3. A Tríade SRE: SLI, SLO e Error Budgets

1. **SLI (Service Level Indicator)**: A métrica real medida em produção.
   - *Exemplo*: % de requisições HTTP retornando status `< 500` com latência `< 400ms`.
2. **SLO (Service Level Objective)**: A meta interna de confiabilidade que o time se compromete a manter.
   - *Padrão OMNI*: **99.9% de disponibilidade** (máximo de 43 minutos de downtime/mês).
3. **Error Budget (Orçamento de Erro)**: A margem de erro aceitável ($100\% - \text{SLO} = 0.1\%$).
   - **Regra de Ouro**: Se o Error Budget do mês estourar (devido a falhas no Sentry/CloudRun), **novos deploys de features são congelados** até que os bugs e gargalos de infraestrutura sejam resolvidos.

---

## 4. Blameless Post-Mortems (Cultura de Não-Culpa)

Quando um incidente grave ocorre em produção:
1. O foco é identificar a **causa raiz sistêmica** (ex: falta de timeout, migração sem lock_timeout, teste ausente), nunca apontar culpados.
2. É gerado um documento de Post-Mortem com a linha do tempo exata e **ações preventivas automatizadas** adicionadas ao `pre-commit` ou testes de regressão.

---

## 5. Cloud FinOps & Cost Engineering

O custo de infraestrutura e tokens de IA é tratado como um **requisito não-funcional de engenharia**:

1. **FinOps de Inteligência Artificial (Token Budgeting & System 1 First)**:
   - **Tier 0 (Jev / System 1)**: Modelo ultrarrápido (70–300ms) de $0.042/1M tokens para decisões estruturadas (Choice, Score, Noul) e roteamento de agentes, poupando chamadas de LLMs generativos.
   - **Surgical Retrieval (`jev_grep`)**: Redução de até 90% dos tokens de contexto ao extrair apenas trechos e funções relevantes em vez de arquivos inteiros.
   - **Model Tiering Generativo**: 80-90% das tarefas generativas usam modelos ultraleves (Gemini Flash / Flash-Lite / Haiku). Modelos de raciocínio profundo (Pro/Sonnet) são restritos a 10-20% de alta complexidade.
   - **Semantic Caching**: Respostas para consultas frequentes são cacheadas em Redis com custo zero de tokens em hits.
   - **Context Budgeting**: Subagentes rodam em contextos isolados e efêmeros, sem carregar arquivos desnecessários na memória.

2. **FinOps de Computação (Google Cloud Run)**:
   - **Multi-Concurrency**: Configurar obrigatoriamente `concurrency = 80` por container (1 container atende até 80 requisições simultâneas, dividindo o custo de CPU).
   - **Scale-to-Zero**: Ambientes de desenvolvimento, staging e workers de fila rodam com `min-instances = 0` (custo R$ 0,00 quando ociosos).

3. **FinOps de Armazenamento (Object Lifecycle Management)**:
   - Arquivos estáticos e PDFs (contratos, relatórios) no Cloud Storage/S3 transitam automaticamente:
     - 0 a 30 dias: Classe *Standard* (acesso quente).
     - 31 a 90 dias: Classe *Nearline* (50% de desconto).
     - > 90 dias: Classe *Coldline / Archive* (85% de desconto).

4. **FinOps de Banco de Dados (Cloud SQL)**:
   - **Anti-N+1 Queries**: Queries com `JOIN` e `includes` estruturados para evitar picos de CPU no banco.
   - **Connection Pooling**: Uso obrigatório de PgBouncer / Cloud SQL Auth Proxy para multiplexar conexões.
