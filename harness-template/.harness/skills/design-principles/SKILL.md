---
name: design-principles
description: Princípios duráveis de arquitetura e desempate de tradeoffs (Pirâmide Invertida de Confiança, Policy vs Detail, Zero-Trust e KISS).
---

# Design Principles (Durable Judgment)

Use este guia apenas para decisões de arquitetura e tradeoffs que não são triviais. Regras mecânicas vivem em código, tipos, `oxlint` e `ast-grep`.

1. **Pirâmide Invertida de Confiança:** Empurre restrições para a camada mais determinística possível:
   - *Design do Codebase & Tipos* > *Análise Estática (AST/Linter)* > *Testes & Mutação* > *Prosa/Skills* > *Revisão Humana*.
2. **Policy vs. Detail:** Mantenha o domínio central (regras de negócio, invariantes transacionais) agnóstico de framework, banco, HTTP ou UI.
3. **Zero-Trust & Fail-Closed:** Nunca confie em preços, permissões, saldos ou `tenant_id` vindos do cliente; em caso de dúvida ou ausência de guarda, falhe fechado.
4. **KISS Anti-Overengineering:** Prefira composição simples e código direto a hierarquias especulativas, caches prematuros ou abstrações para um único caso de uso.
5. **Fronteiras Explícitas:** Operações sensíveis (impersonação, financeiro, fiscal) exigem autorização nominal e idempotência — nunca permissões genéricas.
