---
name: empirical-research
description: Pesquisa empírica em fontes primárias e protótipo/reprodução falsificadora antes de ADRs ou novas abstrações.
---

# Empirical Research Protocol

Antes de propor qualquer ADR, refatoração estrutural ou nova dependência:

1. **Recupere Evidência Primária (Baixo Custo de Tokens):**
   - Use `surgical_grep` / `jev_grep` para localizar símbolos exatos e `bulk_read` para compreensão multi-arquivo com citações verificadas.
   - Consulte schemas reais (`dev_get_table_schema`), logs de erro (`gcp_get_cloud_run_logs`) e histórico em `knowledge/lessons-learned/` e `.planning/decisions/`.
2. **Construa uma Hipótese Falsificadora:**
   - Formule a suposição de forma testável contra `design-principles` e `project-goals`.
   - Execute um **reprodutor vivo ou micro-protótipo falsificador** tentando *refutar* sua própria hipótese antes de editar código produtivo.
3. **Proibido Adivinhar:** Nunca cite arquivo, assinatura de função ou comportamento de runtime sem observação direta nesta sessão.
