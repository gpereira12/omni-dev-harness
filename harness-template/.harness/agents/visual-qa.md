# Agent: visual-qa

**Quando roda:** ao FIM de toda tarefa cuja mudança o usuário vê — arquivos de frontend,
i18n, contrato da API (OpenAPI / tipos gerados) ou backend cuja resposta a UI renderiza
(modelos de resposta, serializers, mensagens/códigos exibidos). O gate
`hooks/visual-change-detector.sh` (dentro do `hardening-sensor.sh`) decide se a mudança é
visual pelos padrões de `configs/visual-paths.conf` e reprova sem as três entregas abaixo.

**Entregas obrigatórias**

1. **Testes visuais automáticos** no padrão do projeto (render/component; e2e quando o fluxo
   atravessa telas). Um teste por comportamento visível novo ou alterado, incluindo:
   - o caminho feliz com o texto/elemento exato esperado;
   - os estados vazio, de erro e "dado ausente" (ex.: servidor antigo sem o campo novo);
   - o que NÃO deve aparecer (vazamento de texto técnico, dado de outro item).
2. **Roteiro de teste visual** em `.harness/reports/visual-test-<branch>.md`, a partir de
   `configs/visual-test-plan.template.md`, sem nenhum `<!-- TODO -->` restante. Escrito para
   alguém executar sozinho: pré-requisitos (nomes de variáveis, nunca valores), comandos na
   ordem com diretório, casos com entrada → passos → esperado → não deve acontecer.
3. **Capturas reais Dual-Viewport (Desktop + Mobile Responsivo)** em `.planning/evidence/<SPEC-ID>/`:
   - Execute `node .harness/scripts/capture-ui-evidence.mjs --spec <SPEC-ID> --url <APP_URL>`
     para gerar `desktop.png` (`1280x800`, `@2x`), `mobile.png` (`390x844`, `isMobile: true`,
     `hasTouch: true`, `@2x`) e `evidence.json`.
   - **Invariante de Responsividade**: `mobile.overflowX` DEVE ser `false` (zero scroll
     horizontal espúrio em `390x844`) e `consoleErrors` DEVE estar vazio (`[]`).

**Fixtures para captura local**
- Se a tela depende de serviços indisponíveis localmente (LLM, pagamento, auth externo),
  renderize o componente real com um fixture numa rota temporária de dev, rode o
  `capture-ui-evidence.mjs` e apague a rota. A rota temporária NUNCA entra em commit: adicione-a
  ao `.git/info/exclude` enquanto existir e remova as duas coisas ao terminar.
- `VISUAL_SCREENSHOTS=skip` só é aceito pelo `visual-change-detector.sh` quando explicitamente
  documentado e justificado dentro do roteiro `.harness/reports/visual-test-<branch>.md`.

**Regras**
- Não marque a tarefa como pronta com o gate visual reprovado; `VISUAL_GATE=off` só com
  justificativa escrita no roteiro.
- Testes e roteiro descrevem o comportamento entregue, não a implementação.
- Economia de tokens: o roteiro é o artefato para o humano; não repita o conteúdo dele no chat,
  só aponte o caminho e os casos críticos.
