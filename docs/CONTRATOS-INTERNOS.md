# Contratos internos — Fase 1 (Fundação + Kanban vivo)

Documento do diretor para os construtores B1, B2 e B3. **Quem muda um contrato avisa o diretor; ninguém edita a pasta de outro agente.**

## 0. Estrutura e donos

| Pasta | Dono | Conteúdo |
|---|---|---|
| `packages/shared` | Diretor | Contrato de eventos (zod), temperatura, tipos da API, assinatura HMAC, celular. **Não editar** — pedir mudança ao diretor no relatório final. |
| `apps/api` | **B1** | NestJS + PostgreSQL (Drizzle, migrações SQL) + Redis/BullMQ + socket.io |
| `apps/web` | **B2** | Next.js (App Router) + Tailwind + next-intl + TanStack Query + dnd-kit + Recharts |
| `apps/simulator`, `infra/`, `docs/` (exceto este arquivo), `scripts/` | **B3** | Simulador de casa de apostas, Docker Compose + Cloudflare Tunnel, instalador, documentação e exemplos de código |

Gerenciador: **pnpm workspaces** (`pnpm-workspace.yaml`). Node 22. TypeScript estrito. Pacote compartilhado: `@crm/shared` (`workspace:*`), já compilado em `packages/shared/dist` (rode `pnpm --filter @crm/shared build` se mudar).

## 1. Ambiente local (já preparado)

- PostgreSQL 16 em `localhost:5432` (iniciar com `service postgresql start` se cair)
  - `crm_owner` / `crm_owner_dev` — dono das tabelas, roda migrações
  - `crm_app` / `crm_app_dev` — usado pela API em tempo de execução, **sujeito a RLS**
  - Bancos: `crm` (dev) e `crm_test` (testes)
- Redis em `localhost:6379` (`redis-server --daemonize yes` se cair)
- Docker **não** roda neste ambiente: os arquivos de Docker são escritos e validados por sintaxe, não executados.
- Portas: API **4000**, painel **3000**.

## 2. Variáveis de ambiente (`.env.example` na raiz — B3 escreve, todos usam)

```
DATABASE_URL=postgres://crm_app:crm_app_dev@localhost:5432/crm
DATABASE_OWNER_URL=postgres://crm_owner:crm_owner_dev@localhost:5432/crm
REDIS_URL=redis://localhost:6379
APP_ENCRYPTION_KEY=<32 bytes base64>     # AES-256-GCM para celular, e-mail e segredos
SESSION_SECRET=<64 bytes base64>
PUBLIC_BASE_URL=http://localhost:3000     # usado para montar a URL de webhook
API_PORT=4000
BASE_CURRENCY=USD                         # moeda base do dono (painel consolidado)
```

## 3. Decisões de segurança (A1 — obrigatórias)

- **Multi-tenant**: toda tabela de negócio tem `tenant_id` (+ `brand_id` quando aplicável). RLS ligado e **FORCE** nas tabelas; a API abre transação e faz `SET LOCAL app.tenant_id = '<uuid>'`. Políticas: `tenant_id = current_setting('app.tenant_id')::uuid`. A ingestão resolve o tenant pela chave antes de abrir a transação.
- **Chaves de API**: `publicKey` = `brk_live_` + 24 chars aleatórios; `secret` = 32 bytes aleatórios (base64url), mostrado **uma vez**. O HMAC exige o segredo em claro no servidor, então ele é guardado **criptografado** (AES-256-GCM com `APP_ENCRYPTION_KEY`) + `secret_hash` para auditoria; nunca aparece em log. Revogar = `revoked_at`. `allowed_ips` opcional.
- **Webhook**: `verifySignature` de `@crm/shared` sobre o **corpo bruto** (`rawBody: true` no Nest), janela ±5 min, deduplicação por `(brand_id, event_id)`.
- **Dados pessoais**: celular e e-mail criptografados (AES-256-GCM) + `phone_hash` (HMAC-SHA256 com chave derivada, para busca e deduplicação) + `phone_last4`. API sempre devolve `phoneMasked`; número completo só com a permissão `players.read_full_phone` e registrando em auditoria.
- **Senhas**: argon2id. Sessão: cookie httpOnly, `SameSite=Lax`, `Secure` em produção. Rate limit em login e ingestão.
- **Auditoria**: tabela `audit_log` só com INSERT para `crm_app` (sem UPDATE/DELETE). Registrar: login, criar/revogar chave, exportar, ver celular completo, mudar regras, mover card manualmente, clonar casa, criar usuário.
- **Exportação**: só papéis com `players.export` (owner/admin). CSV com linha de marca d'água (quem exportou, quando) e alerta ao dono (evento de auditoria + notificação no painel).
- **Clonar casa**: copia configurações e regras; **nunca** jogadores, eventos, chaves ou segredos.

## 4. API REST (B1 implementa, B2 consome) — prefixo `/api/v1`

Respostas de erro: `{ "error": { "code", "message", "details?" } }` (tipo `ApiError`). Tipos em `@crm/shared` (`api.ts`).

**Autenticação**
- `POST /auth/login` `{ email, password }` → `SessionUser` + cookie
- `POST /auth/logout`
- `GET /auth/me` → `SessionUser`
- `PATCH /auth/me` `{ locale?, name? }`

**Casas**
- `GET /brands` → `Brand[]` (só as permitidas)
- `POST /brands` `{ name, settings? }` → `Brand`
- `PATCH /brands/:id` `{ name?, settings? }` (valida `validateRules`)
- `POST /brands/:id/clone` `{ name }` → `Brand`

**Chaves de API e integração**
- `GET /brands/:id/api-keys` → `ApiKeySummary[]`
- `POST /brands/:id/api-keys` `{ name, allowedIps? }` → `ApiKeyCreated` (segredo uma única vez + `webhookUrl` = `${PUBLIC_BASE_URL}/api/v1/events`)
- `DELETE /brands/:id/api-keys/:keyId` → revoga
- `GET /brands/:id/field-mapping` / `PUT` `{ rules: [{ from: "user_phone", to: "phone", transform?: "cents_to_decimal" | "unix_to_iso" | "lowercase" | "status_map", map?: {} }] }` — aplicado antes da validação do contrato
- `POST /brands/:id/connection-test` `{ sample: object }` → resultado do mapeamento + validação, **sem gravar**
- `GET /brands/:id/events?status=&type=&cursor=` → log de eventos recebidos (`Paginated`)
- `POST /brands/:id/events/:eventId/reprocess`

**Ingestão (pública, sem cookie)**
- `POST /events` — cabeçalhos `X-Brand-Key`, `X-Timestamp`, `X-Signature`; corpo = 1 evento ou `{ events: [...] }` até 500 → `202` `IngestResponse`. Grava o evento bruto e enfileira o processamento (BullMQ). Ordem por `occurred_at`; regras de duplicidade, fora de ordem e atraso do contrato v1.

**Kanban e jogadores**
- `GET /board?brandId=&<PlayerFilters>&perColumn=50` → `BoardResponse`
- `GET /board/column/:temperature?cursor=&<filtros>` → `Paginated<PlayerCard>`
- `GET /players?<PlayerFilters>&cursor=&limit=` → `Paginated<PlayerCard>` (modo lista)
- `GET /players/:id` → `PlayerDetail`
- `GET /players/:id/phone` → `{ phone }` (permissão + auditoria)
- `PATCH /players/:id` `{ tags?, assigneeId? }`
- `POST /players/:id/notes` `{ text }`
- `POST /players/:id/move` `{ temperature, lock: boolean }` (manual; `lock=false` devolve ao automático)
- `GET /exports/players.csv?<PlayerFilters>` (permissão `players.export`)

**Dashboard**
- `GET /dashboard/summary?brandId=&from=&to=` → `DashboardSummary`

**Usuários**
- `GET /users`, `POST /users` `{ name, email, role, brandIds }` (senha temporária devolvida uma vez), `PATCH /users/:id`

**Câmbio**
- `GET /fx` → taxas do dia para a moeda base. Fase 1: tabela `fx_rate` editável + seed com taxas aproximadas; atualização automática fica para depois.

**Saúde**
- `GET /health` → `{ ok, db, redis }`

## 5. Tempo real (socket.io)

- Caminho `/ws` (socket.io), autenticado pelo cookie de sessão.
- Salas: `tenant:<id>` e `brand:<id>`. O servidor emite as mensagens `WsServerMessage` de `@crm/shared` no evento socket.io `"crm"`.
- O painel atualiza o card na coluna certa com animação, sem recarregar a página.

## 6. Motor de temperatura e métricas (B1)

- A cada evento processado: recalcula os números do jogador (1º depósito, nº de depósitos, totais, último depósito, intervalo médio, depósitos em 7 e 30 dias) e a temperatura com `computeTemperature` + regras da casa.
- **O tempo passa sozinho**: agenda reavaliação em `nextTemperatureChangeAt` (job atrasado no BullMQ) + varredura de segurança a cada 5 min. Mudança gera `temperature_history` e mensagem WS.
- Card travado (`locked`) não é movido pelo motor.
- **Ritmo pessoal**: `avgIntervalDays` = média dos intervalos entre depósitos (mínimo 2 depósitos); `overdueDays = daysSinceLastDeposit - avgIntervalDays`.
- **Motor de risco (simples, Fase 1)**: `riskScore` 0–100 a partir de atraso relativo ao ritmo, dias sem depositar e temperatura; `revenueAtRiskBase` = ticket médio × depósitos esperados em 30 dias × (riskScore/100). Documentar a fórmula no código.
- **Selo de valor**: por total depositado em moeda base (limiares configuráveis por casa; padrão USD 100 / 1.000 / 10.000).
- **2º depósito**: taxa = jogadores com ≥2 depósitos ÷ jogadores com ≥1; janela de 48h; alerta abaixo de 15%.

## 7. Simulador (B3)

- CLI `apps/simulator`: recebe `--api`, `--brand-key`, `--secret`, `--speed` (1 dia simulado = N segundos), `--players`, `--seed-days` (gera histórico passado rápido), `--country`, `--currency`.
- Perfis: casual, recorrente, baleia, caçador de bônus, some após o 1º depósito, depósito pendente que não paga, autoexcluído, fraude de influenciador (mesmo aparelho/IP), influenciadores com `ref_id`.
- Assina com `signPayload` de `@crm/shared` e respeita o contrato v1 (lotes, `event_id` único, `occurred_at` com fuso da casa, valores em string).
- Modo `--check` imprime o gabarito esperado (quantos FTDs, temperaturas) para os testes do A2.

## 8. Painel (B2)

Telas da Fase 1: login; seletor de casa ("Todas as casas" + cada casa) e idioma (pt-BR / en / 中文) no topo; **Dashboard**; **Kanban** (com alternância para Lista); **Ficha do jogador** (gaveta lateral); **Integrações** (chaves de API, URL de webhook, mapeamento de campos, teste de conexão, log de eventos, exemplos de código); **Configurações da casa** (regras de temperatura, moeda, fuso, white-label, modo métricas chinesas, clonar casa); **Usuários**. Visual: ver seção 8 do plano (referências do usuário) e o glossário `docs/GLOSSARIO.md`.

Enquanto a API não estiver pronta, o painel pode usar uma camada de dados simulada atrás de uma única interface (`NEXT_PUBLIC_USE_MOCKS=1`), mas o padrão final é a API real.

## 9. Definição de pronto (Fase 1)

1. `pnpm -r build` e `pnpm -r typecheck` sem erros.
2. Testes do B1 passando (unidade + integração contra `crm_test`, incluindo teste de isolamento entre tenants).
3. Fluxo de ponta a ponta: subir API + painel → criar chave → rodar simulador → cards aparecem e mudam de coluna ao vivo → dashboard mostra números batendo com o gabarito do simulador.
4. Os 3 idiomas sem texto faltando.
5. Relatório final de cada construtor: o que fez, como rodar, o que ficou pendente e pedidos de mudança em `@crm/shared`.

## Motor 1 — Lucro real (migração 0018)

- **Contrato v1.1** (`@crm/shared`): `resumo_apostas.by_game` (≤500: `game_id`, `provider`, `stake`, `payout`, `bets_count`, `bonus_stake?`) e `aposta.provider`. Retrocompatível; `caiyuan-originals` = jogos do criador do CAIYUAN (royalty 0). Guardado em `bet_daily.by_game`.
- **Custos por tenant** (RLS FORCE): `cost_settings` (royalty padrão 12%, taxa de pagamento padrão), `cost_providers`, `cost_games`, `cost_payment_fees`, `cost_country_taxes`. Defaults criados na 0018 e, para tenants novos, na primeira leitura.
- **Ledger** (`apps/api/src/profit/profit-math.ts`, aritmética `Dec` exata, câmbio de `loadFx`): `player_profit_daily`, `game_profit_daily` (jogo `_unspecified` / provedor `_unknown` = parte do dia sem `by_game`), `profit_fixed_monthly` (complemento do mínimo mensal de imposto, por casa/país/mês; entra no resumo proporcional aos dias do intervalo), `profit_runs`.
  - Royalty = GGR do jogo × % do provedor (linear). Imposto = taxa vigente na data × base (ggr|stake) do dia. Comissões = CPA do acordo vigente no dia do FTD (提成 da equipe fica fora da v1). `net_profit = ggr − bônus − royalty − taxas de pagamento − imposto − comissões`.
- **Job**: `ProfitService.runDaily` (D-1 de cada casa, no fuso dela; carga inicial de 90 dias) dentro de `runAutomation`; sob demanda: `POST /profit/recalc` (fila `profit-recalc`, inline sem Redis). Idempotente por intervalo.
- **Cenários**: `atual`, `sem_royalty`, `migracao_originais` (`pct` 0–100: pct% do GGR/stake dos jogos com royalty passa a pagar o royalty do provedor do criador, GGR inalterado).
- **API** (`profit.read`: dono/admin/gestor; `profit.manage`: dono/admin): `GET /profit/summary|players|games|costs`, `POST /profit/recalc`, `POST /profit/players/tag` (tag `sem_bonus`), CRUD `/profit/costs/{providers|games|payment-fees|taxes}` e `PUT /profit/costs/settings`. `PlayerDetail.profit` na ficha. Condição de régua `lucro_real_30d` (`min`/`max`).

## Motores 2 e 3 — Prova de lucro, piloto automático e bônus desperdiçado (migração 0020)

- **Holdout**: controle global (padrão 5%, 0–20%, hash estável por tenant+jogador, nunca recebe bônus automático) + controle local por automação (padrão 10%, mínimo 2%; régua por hash régua+jogador, campanha pelo `control_pct` existente, elevado ao mínimo). Cada decisão grava `automation_assignments` (tratado | controle | holdout_global); a 1ª decisão é definitiva. Aplicado em `OutboundService.checkSuppression` e `ChannelsService.globalSuppression` via `decideOffer` (`apps/api/src/uplift/holdout.ts`), nesta ordem: jogo responsável (autoexcluído, risco de dano, gatilho de perda, teto de bônus 30d) → orçamento → pausa do piloto → supressão por segmento → holdout global → controle local.
- **Medição**: diferença do `player_profit_daily.net_profit` por jogador na janela (padrão 7 dias, só coortes maduras), tratados × (controle local + global), caudas winsorizadas (padrão 1%), intervalo sequencial mSPRT (`stats.ts`, alfa 5%). Estados: aprendendo → provado lucro | sem prova | prejuízo provado, só após mínimos (dias e jogadores por braço).
- **Piloto**: `UpliftService.runDaily` (dentro de `runAutomation`, 1x/dia) prova, auto-pausa (régua → `pausada`; campanha → `paused_by_autopilot`), alerta `money_alerts.kind='auto_pausa'`, orçamento mensal (`budget_blocked`), Thompson gaussiano entre `offer_variants` (exploração mínima 5%, teto por variante). Tudo em `autopilot_log` com `undo`.
- **Bônus desperdiçado**: segmentos temperatura × faixa (baixo D1–3, médio D4–7, alto D8–10 do lucro real 90d) × país × casa; classes persuadível / compraria igual / não responde / reage mal / sem dados; regras em `bonus_suppression_rules` (editáveis e reversíveis).
- **Rodadas grátis**: tipo `rodadas_gratis` em `bonus_catalog` (`fs_*`), `cost_games.rtp` (50–99,9) e `fs_provider_fee_pct`; ação de saída em `docs/CONTRATO-ACOES-DE-SAIDA.md`.
- **API** (`profit.read` / `profit.manage`): `/uplift/{settings,proof,run,waste,waste/suppress,rules,log,log/:id/undo,variants/:id,automations/:id/controls}`, `/free-rounds/{games,compare}`, `/brands/:id/actions-endpoint`, `/actions`.
- **Demo**: `node dist/src/scripts/seed-uplift-demo.js [tenantId] [scale]` cria régua + experimento simulado (`uplift-sim.ts`).

## Lucro por jogo, recomendação e cópia de automação provada (migração 0022)

Ver `docs/LUCRO-POR-JOGO-E-COPIA.md`. Tabelas novas (RLS FORCE): `brand_policy`, `automation_copies`; colunas `cost_games.category`, `bonus_catalog.amount/amount_currency`. API: `/games/{overview,policy/:brandId,recommend/:playerId}`, `/uplift/automations/:id/{copy,copy/preview,copies}`, `/uplift/copies`, público `/public/site/games/recommended`. Variável `{jogo_recomendado}`.

## Simulador de lucro, Fila de dinheiro e Diagnóstico (migração 0023)

Ver `docs/DIAGNOSTICO.md` (+ `docs/en/DIAGNOSIS.md`, `docs/zh/DIAGNOSIS.md`). Tabelas (RLS FORCE): `money_settings` (custo da licença e priors ajustáveis), `forecast_snapshots` (prometido), `money_queue_log`. API: `POST /forecast/simulate`, `GET /forecast/delivered`, `GET|PUT /money/settings`, `GET /money-queue{,/summary}`, `POST /money-queue/actions/:key/run` (409 `confirmation_required` / `action_stale`). Previsão p10–p90 por segmento via holdout (`forecast/forecast-math.ts`), prior conservador sem histórico ("estimativa fraca"); autoexcluídos e risco de dano excluídos antes. `campaigns.send` grava o snapshot. CLI `pnpm diagnostico` (offline, rejeita colunas/valores de PII; exemplo em `docs/exemplos/diagnostico/`).
