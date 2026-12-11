# Diagnóstico gratuito (`pnpm diagnostico`)

## Diagnóstico visual no painel

Em **Relatórios → Diagnóstico da operação**, importe um ZIP com CSVs, vários CSVs ou um JSON com as tabelas do modelo. O processamento acontece no navegador: os arquivos não são enviados para a API nem armazenados no CAIYUAN. O limite é 150 MB por importação e 250 MB descompactados por ZIP.

O arquivo obrigatório é `deposits.csv`. `players.csv`, `withdrawals.csv`, `bonuses.csv`, `bets.csv` e `costs.csv` ampliam a análise. Os nomes comuns de campos são reconhecidos automaticamente; quando um export não puder ser identificado, baixe o modelo exibido na tela e adapte as colunas. Se o arquivo de depósitos não informar a moeda, informe seu código ISO de três letras antes de importar. Se não houver coluna de status, marque explicitamente que o export contém apenas depósitos confirmados. Sem essa confirmação, a importação é recusada; status vazios ou desconhecidos também não são tratados como depósitos pagos.

Depois da validação, selecione início, fim, fuso IANA e agrupamento **dia, semana ou mês**. O painel também compara com o intervalo imediatamente anterior de mesma duração e permite exportar a série para CSV ou imprimir/salvar em PDF. O período e o fuso ficam visíveis junto ao relatório.

As métricas disponíveis dependem dos arquivos: depósitos e depositantes; ticket médio e frequência; primeiro depósito **observado no export** e conversão quando há cadastro; retenção D1/D7/D30 com janela completa; dias desde o último depósito e faixas de recência; saques pagos, pendentes, recusados e tempos de pagamento; GGR e RTP; bônus; e cortes por método, origem, país, campanha e provedor. GGR não é lucro. NGR é estimativa operacional e só aparece com as fontes de custo necessárias; custos fixos podem continuar fora da conta. Dados ausentes ficam como indisponíveis, nunca como zero.

O relatório usa somente agregados e recusa cabeçalhos/valores com aparência de dados pessoais. Use `player_id` pseudonimizado. Primeiro depósito e recência são limitados ao histórico presente nos arquivos: exportações curtas não provam o FTD de vida nem revelam inatividade anterior ao início da fonte. A plataforma não informa, por si só, se exportou todos os dias do intervalo; zero significa ausência de linhas correspondentes no arquivo. Confirme que os exports cobrem todo o período selecionado.

Roda **no servidor do operador**, sobre um export de 30 a 90 dias ou sobre o próprio banco do CAIYUAN, e gera um relatório HTML (e PDF, se houver Chromium/Chrome) em **pt-BR, en e zh-CN**. **Nada sai do servidor**: o código não usa rede.

```bash
pnpm diagnostico --in ./meu-export --lang all --out ./relatorio       # export em arquivos
pnpm diagnostico --db --tenant <uuid> --days 60                       # banco do CAIYUAN (somente leitura)
pnpm diagnostico --in ./meu-export --check                            # só valida layout e dados pessoais
pnpm diagnostico --in docs/exemplos/diagnostico                       # export de exemplo (gerado pelo simulador)
```

Opções: `--lang pt|en|zh|all`, `--pdf`, `--currency`, `--migrate 10,25,50` (% migrado para jogos sem royalty), `--sla 24`, `--pilot-days 30`, `--holdout 10`, `--fee 15`.

## Dados pessoais: rejeitados
O export é **pseudonimizado**: `player_id` é um hash/UUID, nunca telefone, e-mail, nome ou documento. Se algum arquivo tiver coluna de telefone, e-mail, nome, CPF/documento, endereço ou IP, ou célula com cara de e-mail, telefone ou CPF, o comando **recusa** (código de saída 2), lista o problema nos 3 idiomas e **não grava nada**.

## Layout (CSV UTF-8 com cabeçalho; `,` `;` ou tab; ou um JSON único com as mesmas chaves)
| Arquivo | Colunas (obrigatórias em **negrito**) |
|---|---|
| `players.csv` | **player_id**, registered_at, country, source |
| `deposits.csv` (obrigatório) | **player_id**, **at**, **amount**, currency, status (`confirmado`\|`pendente`\|`falhou`), method |
| `withdrawals.csv` | **player_id**, **requested_at**, **amount**, status (`solicitado`\|`pago`\|`recusado`\|`cancelado`), paid_at, method |
| `bonuses.csv` | **player_id**, **at**, **amount**, kind, campaign |
| `bets.csv` (por jogo/provedor) | **game_id**, **stake**, **payout**, player_id, date, provider, bets_count |
| `costs.csv` | **type**, **key**, **value** |

Na importação visual, datas podem usar `YYYY-MM-DD`; timestamps devem trazer `Z` ou offset explícito, por exemplo `2026-10-10T19:57:21-03:00`. Datas de calendário inexistentes e timestamps sem fuso são recusados para não deslocar eventos entre dias. Valores com ponto decimal e todos na mesma moeda. `costs.csv` aceita `royalty_pct` (key = provedor), `creator_provider` (key = provedor sem royalty), `payment_fee_pct` e `tax_pct` (key `*`), `channel_balance` (key = método/canal, valor = saldo), `sla_hours` e `license_cost_month` (key `*`). Sem `bets.csv` ou `costs.csv` o relatório omite as seções que dependem deles e avisa.

## O que o relatório calcula
1. **Dinheiro em risco**: ticket médio × depósitos esperados em 30 dias × fator de risco (0 no ritmo do jogador, 1 com 3× o intervalo), limitado ao que o jogador depositou no período; baleias = top 5%.
2. **Bônus que provavelmente foi para quem depositaria igual**: o depósito seguinte caiu dentro de 1,25× o ritmo anterior do próprio jogador. **É indício, não prova: a prova exige holdout.**
3. **Jogadores que dão prejuízo**: GGR − bônus − royalty − taxas − imposto por jogador.
4. **Royalty** por provedor e ganho se X% do GGR migrar para jogos sem royalty.
5. **Liquidez de saque**: média e pico diário, pendentes, tempo de pagamento, cobertura do saldo por canal.
6. **Decisão combinada**: proposta (editável) de piloto pago com grupo de controle: duração, holdout (10% + 5% global), faixa conservadora, cobrança só sobre o lucro incremental **provado**.

O export de exemplo `docs/exemplos/diagnostico/` foi gerado com `node apps/simulator/dist/cli.js --players 400 --seed-days 45 --seed 20260101 --export-diagnostico docs/exemplos/diagnostico`.
