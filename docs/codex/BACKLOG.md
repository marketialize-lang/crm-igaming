# Backlog — coisas a implementar

Registro do que foi identificado e ainda não foi feito. Claude e Codex escrevem aqui; Claude prioriza e transforma em tarefa em `TAREFAS.md`.

Formato: `- [ ] (gravidade) o que é · onde · por que importa · origem`

## Aberto

- [ ] (baixa) Integrar imagens da biblioteca ao cabeçalho de mídia dos modelos WhatsApp/BM · `apps/api/src/automation/bm-campaigns.service.ts` · o canal exige mídia aprovada pelo provedor e a seleção direta já funciona para e-mail e pop-up · T17

- [ ] (baixa) Traduzir o guia de canais gratuitos para espanhol · `docs/CANAIS-GRATIS.md` · o assistente responde em espanhol e cita o guia em português até existir tradução versionada · T16

- [ ] (média) Ampliar a detecção de dados pessoais em texto livre antes da análise de conversas · `apps/api/src/ai/rg-guard.ts` · endereços e nomes de terceiros digitados na conversa podem escapar dos filtros atuais · T15

- [ ] (baixa) Conferir a entrega do PDF do extrato de influenciadores · `StatementModal` em `apps/web/src/components/influencers.tsx` · a tarefa T12 cita PDF, e o painel atual oferece CSV · T13

- [ ] (baixa) Reavaliar referências de primeiro e segundo depósito quando houver coortes públicas com amostra e janela explícitas · `docs/pesquisa/REFERENCIAS-DIAGNOSTICO.md` · permite contextualizar as taxas por mercado · T21

- [ ] (média) Medir o custo da prévia pública de comissão em casas grandes · `apps/api/src/influencers/commission.service.ts` · períodos em aberto reutilizam o cálculo por casa por causa dos acordos em árvore, a cada consulta do extrato compartilhado · T12

- [ ] (decisão) Validar contrato de saldo, autenticação, unidade, medição e códigos de erro do provedor de tokens do vendedor · `apps/api/src/ai/ai-http.ts` · habilita saldo real e reconciliação de consumo externo · T14

- [ ] (média) Recalcular o alerta "baleia esfriando" quando só o ranking muda, sem evento do jogador · `apps/api/src/money/money.service.ts` · hoje pode ficar sem alerta até outra mudança · REVISAO-2026-11-30
- [ ] (média) Evitar consultas simultâneas do ranking de uma casa grande logo após o cache vencer · `apps/api/src/money/common.ts` · pico de conexões no banco · REVISAO-2026-11-30
- [ ] (baixa) Confirmar com produto se a fila aceitar ouro/diamante e o alerta exigir o ranking é intencional · `daily-queue.service.ts` × `money.service.ts` · REVISAO-2026-11-30
- [ ] (decisão) Contraste do laranja da marca (#ff6a00) com texto branco/fundo claro abaixo do WCAG · `site/index.html` · aguarda decisão do Rafael
- [ ] (média) Validar os fluxos de exceções de pagamento e fechamento de parceiros com operadores · `docs/pesquisa/CONCORRENTES-2026-11.md` · medir tempo de triagem e divergências rastreáveis para confirmar a prioridade de produto · T19
- [ ] (decisão) `hreflang` com URL absoluta · `site/` · falta o domínio definitivo da página

- [ ] (baixa) Adicionar um marco semântico de conteúdo principal à página de vendas · `site/index.html` e versões geradas · o Lighthouse sinaliza a ausência de um landmark `main` na base e na T7 · T7

- [ ] (média) Definir como a integração identifica afiliados sem misturá-los com influenciadores · `apps/api/src/influencers/linking.ts` e contrato v1 · o painel separa as origens armazenadas, mas o vínculo atual por `ref_id` classifica a indicação como influenciador · T11

## Feito

- [x] Redirecionamento de idioma: só a página em português redireciona; testado em 16 combinações · Claude

- [x] Tutorial de instalação regravado com teste de dois dias · Claude

- [x] Tutoriais: WAV em FLOAT, pontuação chinesa ？！, arredondamento do WebVTT · Claude
- [x] VSL v2 anuncia teste de 2 dias; roteiro atualizado em docs/venda/VSL-ROTEIRO.md · Claude
- [x] Ticker de legenda da VSL desligado no modo incorporado (o player já atualiza via seek) · Claude

- [x] Cache de baleias limitado e fila consultando só as casas dos candidatos · PR #2
