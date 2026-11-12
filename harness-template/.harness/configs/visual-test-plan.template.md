# Roteiro de teste visual — <TICKET>: <título>

> Gerado pelo agente `visual-qa` ao fim de toda mudança visual. Escrito para uma pessoa
> executar sozinha, sem contexto da conversa: cada passo diz onde clicar e o que deve
> aparecer. Remova os marcadores `<!-- TODO -->` ao preencher; o gate visual reprova enquanto
> houver algum.

## 1. O que mudou para o usuário
<!-- TODO: 2-4 frases. O que a pessoa vai ver de diferente, em que tela. -->

## 2. Pré-requisitos
<!-- TODO: branch/commit, serviços que precisam estar de pé, variáveis de ambiente
     (nomes, nunca valores), usuário de teste, dados de exemplo, plataforma (web/iOS/Android). -->

## 3. Subir o ambiente
<!-- TODO: comandos exatos, na ordem, com o diretório de cada um. -->

## 4. Casos de teste
<!-- TODO: um bloco por caso, cobrindo o caminho feliz, os estados vazio/erro e cada regra
     visível que a mudança introduz. -->

### Caso 1 — <nome>
- **Entrada:** <!-- TODO: o que digitar/selecionar -->
- **Passos:**
  1. <!-- TODO -->
- **Esperado:** <!-- TODO: o texto/elemento exato que deve aparecer -->
- **Não deve acontecer:** <!-- TODO: regressão a vigiar -->

## 5. Evidências automáticas
<!-- TODO: testes de render/component/e2e que cobrem os casos acima (arquivo::teste) e
     screenshots anexados, se houver. -->

## 6. Fora do escopo / limitações conhecidas
<!-- TODO: o que este roteiro não cobre e por quê. -->
