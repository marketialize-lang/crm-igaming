# Pedidos do painel (B2) para a API (B1)

> Levantados ao ligar o painel à API real (Fases 2 e 3, nov/2026). Nenhum ponto bloqueia o uso hoje: o painel contorna cada um, como descrito.
> Prioridade: **A** = afeta o cliente final · **M** = desempenho/consistência · **B** = conforto.

## Mensagens (WhatsApp, réguas e campanhas)

| # | Prio | Pedido | Hoje | Contorno no painel |
|---|---|---|---|---|
| 1 | **A** | Quando a mensagem usa `{link}` sem `linkUrl`, ou `{bonus}`/`{codigo_bonus}` sem bônus, o texto sai com `{link}` literal ou com espaço vazio (visto num envio real: "Hoje tem  com o código : {link}"). Sugestão: recusar na criação (`400 missing_variables` com a lista) ou remover a frase. | Envia assim mesmo | Assistente de campanha e editor de régua avisam e bloqueiam o salvamento |
| 2 | M | `GET /wa/conversations` sem o **texto da última mensagem** (`lastText`/`lastDirection`). | A lista mostra o celular mascarado no lugar | — |
| 3 | M | Conversa sem **equipe** (conversão/manutenção) nem **número/conta** legível (`accountLabel`). | — | Equipe deduzida pela temperatura (novo = conversão) |
| 4 | M | Filtro `playerId` em `GET /wa/conversations` (aba Conversa da ficha). | — | Busca até 200 conversas da casa e filtra no navegador |
| 5 | B | `automation.pausedBy` guarda o id do usuário; o painel precisa do nome. Sugestão: devolver `pausedByName`. | — | Cruza com `GET /users` (só quem tem `users.manage`) |

## Réguas, campanhas e equipes

| # | Prio | Pedido | Hoje | Contorno |
|---|---|---|---|---|
| 6 | M | `GET /brands/:id/journeys` sem definição, estatísticas e versões: o painel faz 1 chamada `GET /journeys/:id` por régua. Sugestão: `?include=definition,stats`. | N+1 | Faz as chamadas em paralelo |
| 7 | M | Relatório da campanha também 1 chamada por campanha (`GET /campaigns/:id/report`). Sugestão: resumo (`upliftPp`, `incrementalDepositedBase`, `test.depositors`) já em `GET /brands/:id/campaigns`. | N+1 | Em paralelo |
| 8 | B | Estimativa de público antes de criar a campanha (`POST /brands/:id/campaigns/estimate {filters}`), já com as supressões conhecidas (sem celular, opt-out, autoexcluído). | O preview exige campanha salva | Conta pelo Kanban (`GET /board`), sem as supressões, com aviso |
| 9 | B | Equipes: carteira por atendente e fila (jogadores sem atendente) em `GET /teams`. | — | 1 `GET /players?assigneeId=&limit=1` por atendente (usa `total`) |

## Fase 3 — influenciadores e Pixel

| # | Prio | Pedido | Hoje | Contorno |
|---|---|---|---|---|
| 10 | M | `GET /influencers/ranking` recalcula a prévia de comissão a cada chamada; com muitas casas fica lento. Sugestão: cache curto por (casa, período) ou materialização (já prevista para a Fase 5). | — | — |
| 11 | B | `signals` dos casos de fraude sem formato no `@crm/shared`. Sugestão: `{ tipo, detalhe, em }[]` tipado. | Formato livre | O painel lista o tipo de cada sinal |
| 12 | B | Selo de qualidade: `GET /brands/:id/influencers/quality` devolve `influencerId` fora do tipo `QualityScore` do shared. Sugestão: tipo `QualityScoreItem`. | — | Tipo local |

## Ambiente e operação

| # | Prio | Pedido |
|---|---|---|
| 13 | **A** | Depois de atualizar o código, rodar `pnpm --filter @crm/api migrate`. Com a migração 0010 faltando, `GET /wa/conversations/:id/messages` respondia 500 (coluna `body_enc`). Sugestão: a API recusar subir com migração pendente e dizer qual (`/health` com `migrations: "pending"`). |
| 14 | B | O `dev` da API usa `node --watch` sobre `../../.env` e falha quando o arquivo não existe (`ENOENT watch`). Sugestão: `--watch-path=dist` ou criar o `.env` no seed. |

## Já resolvido no painel (para registro)

- WebSocket por polling via rewrite do Next: `/ws/` precisa da barra final (`{ source: "/ws/", destination: API/ws/ }`); sem isso a API respondia 404.
- `/r/:code` encaminhado pelo Next com os cabeçalhos originais (inclui `CF-IPCountry`).
- Erros tratados: `totp_required`, `invalid_totp`, `outside_service_window`, `unknown_contact`, `module_not_licensed`, `2fa_setup_required` (leva a Configurações > Segurança), `2fa_required_first`, `2fa_required_by_policy`, `period_closed`.
