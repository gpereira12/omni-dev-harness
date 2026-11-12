---
id: SPEC-{{NUMBER}}
title: {{TITLE}}
status: Draft # Draft | Approved | In Progress | Completed
adr_ref: ADR-{{ADR_NUMBER}}
date: {{DATE}}
---

# SPEC-{{NUMBER}}: {{TITLE}}

## 1. Objetivo Direto (1 Parágrafo)
O que esta alteração faz e qual o resultado esperado.

## 2. Fronteira de Escopo (Strict Boundary)

### Arquivos Afetados (APENAS estes arquivos podem ser alterados):
- `[MODIFY]` `caminho/do/arquivo.ts`
- `[NEW]` `caminho/do/novo_arquivo.ts`
- `[DELETE]` `caminho/do/arquivo_obsoleto.ts`

> [!WARNING]
> É estritamente proibido alterar arquivos não listados acima. Descobertas fora do escopo devem ser anotadas em `.planning/BACKLOG.md`.

## 3. Contratos de Tipagem & Interfaces (Signatures)
```typescript
// Assinaturas das novas funções, classes ou rotas
export interface NovaFuncionalidadeInput {
  id: string;
  // ...
}
```

## 4. Matriz de Verificação, Cenários de Teste & Critérios de Aceitação
*Nota: Os testes e cenários de aceitação (DoD) são concebidos e formalizados aqui na elaboração da Spec, sem a necessidade de dogma TDD ciclo-a-ciclo.*

### 4.1. Testes Unitários & Integração
- [ ] **Caso de Sucesso**: Deve processar com dados válidos e retornar 200/201.
- [ ] **Validação & Erro**: Deve retornar 400 Bad Request se parâmetros obrigatórios faltarem.
- [ ] **Isolamento de Tenant**: Deve garantir filtro explícito por `tenant_id` impedindo vazamento de dados.

### 4.2. Testes de Mutação (Mutation Testing)
- [ ] **Operadores Críticos**: Validar condicionais e cálculos para assegurar Mutation Score $\ge 80\%$.

### 4.3. Testes de Regressão & Contratos
- [ ] **Regressão**: Garantir que endpoints existentes dependentes não sofram quebras de contrato.

### 4.4. Testes End-to-End (E2E Playwright)
- [ ] **Fluxo do Usuário**: Spec E2E cobrindo a jornada crítica no navegador headless.

## 5. Governança de Dependências
- **Novas Bibliotecas**: Nenhuma (ou justificar o impacto no bundle/segurança se necessária).
- **Imports Circulares**: Zero dependências circulares introduzidas.

## 6. Orçamento de Módulo & Complexidade Ciclomática
- **LOC Budget**: Cada arquivo criado/alterado deve permanecer $\le 250$ linhas.
- **Complexidade Máxima**: Nenhuma função com complexidade ciclomática $M \ge 5$ (limite bloqueante 8).

## 7. Definition of Done
1. `.harness/hooks/hardening-sensor.sh` passando com 100% de sucesso.
2. Zero `any` e tipagem estrita respeitada.
3. Decisão sincronizada em `.planning/STATE.md`.
