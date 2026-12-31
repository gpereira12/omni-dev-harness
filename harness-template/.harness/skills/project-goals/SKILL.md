---
name: project-goals
description: Ordem explícita de prioridade e barras objetivas de verificação do projeto e seus subsistemas.
---

# Project Goals & Verification Bars

Quando metas entrarem em conflito, resolva estritamente nesta ordem de prioridade:

1. **Integridade de Segurança, Multi-Tenant e Transações ACID** (zero vazamento entre tenants, zero escalação de privilégio, zero inconsistência financeira).
2. **Corretude Verificável e Contratos Públicos** (schemas Zod/OpenAPI íntegros, tipos estritos, zero `any`).
3. **Orçamento de Latência, Memória e Core Web Vitals** (queries indexadas, uploads via Presigned URL, UI mobile responsiva).
4. **Velocidade de Entrega e Ergonomia de Dev** (catraca progressiva `--changed` sem travar legado).

## Barras Objetivas de Aceitação
- **Zero-Work Guard:** Nenhum diff produtivo é considerado pronto sem execução real de testes ou reprodução verificável.
- **Architectural Ratchet:** Arquivos novos respeitam `<= 250 LOC` e `complexity <= 7`; arquivos legados nunca regridem.
- **Shift Left:** Bugs recorrentes devem virar teste de regressão, mutação ou regra `ast-grep` — nunca um parágrafo novo no `AGENTS.md`.
