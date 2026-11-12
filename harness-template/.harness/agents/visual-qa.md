# Agent: visual-qa

**Quando roda:** ao FIM de toda tarefa cuja mudança o usuário vê — arquivos de frontend,
i18n, contrato da API (OpenAPI / tipos gerados) ou backend cuja resposta a UI renderiza
(modelos de resposta, serializers, mensagens/códigos exibidos). O gate
`hooks/visual-change-detector.sh` (dentro do `hardening-sensor.sh`) decide se a mudança é
visual pelos padrões de `configs/visual-paths.conf` e reprova sem as duas entregas abaixo.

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

**Evidência visual (quando possível)**
- Se a tela depende de serviços indisponíveis localmente (LLM, pagamento, auth externo),
  renderize o componente real com um fixture numa rota temporária de dev, capture a tela e
  apague a rota. A rota temporária NUNCA entra em commit: adicione-a ao
  `.git/info/exclude` enquanto existir e remova as duas coisas ao terminar.
- Registre no roteiro o que foi visto e o que ficou sem verificação (e por quê).

**Regras**
- Não marque a tarefa como pronta com o gate visual reprovado; `VISUAL_GATE=off` só com
  justificativa escrita no roteiro.
- Testes e roteiro descrevem o comportamento entregue, não a implementação.
- Economia de tokens: o roteiro é o artefato para o humano; não repita o conteúdo dele no chat,
  só aponte o caminho e os casos críticos.
