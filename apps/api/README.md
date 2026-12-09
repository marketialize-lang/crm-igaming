# @crm/api — API do CRM (Fases 1 a 4)

NestJS 11 + PostgreSQL (Drizzle como executor de SQL; migrações SQL versionadas em `drizzle/`) + Redis/BullMQ + socket.io.

## Como rodar (local)

Pré-requisitos: PostgreSQL 16 em `localhost:5432` com os papéis `crm_owner` (dono das tabelas) e `crm_app` (aplicação, sujeita a RLS), e Redis em `localhost:6379`. Variáveis em `../../.env` (veja `docs/CONTRATOS-INTERNOS.md` §2); em dev há padrões seguros para testar.

```bash
pnpm --filter @crm/shared build
pnpm --filter @crm/api seed      # compila, migra e recria o tenant "Demo Group" (3 casas, 2 usuários, 1 chave por casa)
pnpm --filter @crm/api dev       # API + workers em http://localhost:4000/api/v1 (WebSocket em /ws)
node apps/api/dist/src/scripts/send-sample.js   # envia um lote assinado de exemplo para a casa 1
pnpm --filter @crm/api test      # 94 testes contra o banco crm_test (fila inline, sem Redis)
```

O seed imprime as senhas e as chaves (`X-Brand-Key` + segredo) e grava `apps/api/.demo-credentials.json` (fora do git, permissão 600).

Outros scripts: `migrate` (só migra), `build`, `typecheck`, `start` (produção: `node dist/src/main.js`), `start:worker`, `dev:worker`, `dev:split` (API sem workers + worker dedicado).

## Entradas de produção (usadas por `infra/docker-compose.yml` e `infra/install.sh`)

Todas rodam a partir de `apps/api` (WORKDIR da imagem):

| Comando | O que faz |
|---|---|
| `node dist/src/main.js` | API HTTP + WebSocket (`/ws`). Com `RUN_WORKERS=1` (padrão) também processa as filas no mesmo processo |
| `node dist/src/worker.js` | **Worker dedicado**: só filas de eventos, reavaliação de temperatura e varredura. Saúde em `GET /api/v1/health` na porta `WORKER_HEALTH_PORT` (padrão `API_PORT` ou 4001). Use com a API em `RUN_WORKERS=0` |
| `node dist/src/scripts/migrate.js` | Aplica as migrações SQL de `drizzle/` como dono (`DATABASE_OWNER_URL`) e termina |
| `node dist/src/scripts/trial-janitor.js [--daemon]` | Avaliações hospedadas criadas pela Central do Proprietário: lembretes a 24 h e 3 h do fim, expiração e exclusão após a carência configurada. Idempotente; sai ≠ 0 se falhar. `--daemon` roda agora e a cada virada de hora UTC |
| `node dist/src/scripts/seed.js` | Recria só o tenant "Demo Group" e imprime senhas e chaves. Em produção não grava `.demo-credentials.json` (a não ser com `SEED_WRITE_FILE=1`) |

**WebSocket com worker separado**: a API usa o adaptador Redis do socket.io (`@socket.io/redis-adapter`). O worker publica pelo `@socket.io/redis-emitter` e a API entrega aos navegadores; várias instâncias da API também funcionam. Com `QUEUE_INLINE=1` (testes) tudo fica local, sem Redis.

## Migrações: checksum e reparo de banco

Cada migração aplicada grava o SHA-256 do arquivo em `_migrations.checksum`. Se um arquivo já aplicado for editado, `migrate` (e o seed) falha com a mensagem "A migração NNNN já foi aplicada ... mas o arquivo mudou". Nunca edite migrações aplicadas: crie uma nova. Linhas antigas sem checksum recebem o do arquivo atual na primeira execução (não dá para verificá-las retroativamente).

### Reparar banco com migração alterada (ex.: `crm` com a 0011 pela metade)

A 0011 não é idempotente, então reaplicá-la por cima não funciona. Nada é apagado sem backup:

```bash
# 1. backup (dados de dev ficam em crm-backup.sql)
pg_dump postgres://crm_owner:crm_owner_dev@localhost:5432/crm > crm-backup.sql
# 2. opção A (mais simples, dev): recriar o schema e semear de novo
psql postgres://crm_owner:crm_owner_dev@localhost:5432/crm -c 'drop schema public cascade; create schema public;'
pnpm --filter @crm/api seed
# 2. opção B (manter dados): crie um banco novo, rode `pnpm --filter @crm/api migrate` apontando DATABASE_OWNER_URL
#    para ele e copie só o que precisar do backup (pg_restore/INSERTs)
```

Em produção a regra é a mesma: restaure o backup, ou escreva uma migração NOVA que leve o banco ao estado desejado.

### Casa de demonstração: extratos, 提成 e campanha

- **Extratos de influenciadores**: o seed cria os acordos (INF-0001..0004) a partir do 1º dia do mês atual, então o período fica **aberto** e o extrato é uma prévia recalculada a cada pedido sobre os jogadores reais (depois que o simulador roda: FTD, NGR e CPA reais). Só ao **fechar** o período (manual ou automático D+N) o extrato vira snapshot imutável, calculado com os dados daquele instante.
- **Comissão da equipe (提成)**: as equipes nascem com regra (Conversão 2% e Manutenção 1% dos depósitos), atendentes atribuídos e, para os 20 jogadores `DEMO-xxx`, dono da carteira e ligação registrada antes do depósito, então há atribuições mesmo antes do simulador. Depósitos do simulador sem contato do atendente aparecem como "orgânico".
- **Campanha concluída**: as mensagens de teste gravam `campaign_id`, enviadas/entregues/lidas coerentes com o público (o relatório conta pelas mensagens registradas).

## Relógio de demonstração (`DEMO_MODE`)

Para a demo mostrar cards esfriando ao vivo (Quente → Morno → Frio):

```
DEMO_MODE=1
DEMO_CLOCK_SPEED=1440        # 1440 = 1 dia simulado por minuto real; 86400 = 1 dia por segundo
DEMO_CLOCK_START=<ISO>       # opcional: origem fixa
```

- `agora = origem + (agora_real − origem) × velocidade`. A origem é `DEMO_CLOCK_START`. Sem ela, é a chave Redis `crm:demo-clock-origin:<velocidade>`, gravada pelo primeiro processo e compartilhada entre API e worker; sem Redis, é o início do processo. Para "zerar" a demo, apague essa chave ou mude a origem.
- Usam esse relógio: o motor de temperatura, o agendamento da próxima mudança (o atraso do job é convertido para tempo real), a varredura (no modo acelerado, a cada 1 min real), as métricas do dashboard ("hoje", 48 h, 24 h), o "tempo na coluna", e a validação de `occurred_at` no futuro, de evento histórico e de evento fresco.
- **Nunca é ativado sem `DEMO_MODE=1`**: sem ele, `DEMO_CLOCK_SPEED` é ignorado. Sessões, auditoria e assinatura HMAC continuam no relógio real.
- `GET /api/v1/clock` (público) devolve `{ demoMode, speed, origin, now, realNow }`, e `/health` também. **O simulador deve gerar `occurred_at` a partir desse `now`**: com o relógio acelerado, um evento com hora real parece antigo.
Variáveis úteis: `QUEUE_INLINE=1` (processa sem fila), `RUN_WORKERS=0` (API sem workers), `EVENT_WORKER_CONCURRENCY`, `INGEST_RATE_PER_SECOND` (padrão 100/s por chave), `FRESH_EVENT_MINUTES` (padrão 120), `SESSION_TTL_HOURS` (12), `TRUST_PROXY`, `EXPORT_MAX_ROWS`, `TRIAL_MAX_EVENTS_PER_DAY` (padrão 200 000), `CAPI_EVENTS_CONCURRENCY` (8).

## Endpoints (`/api/v1`)

Todos seguem `docs/CONTRATOS-INTERNOS.md` §4 e os tipos de `@crm/shared`.

| Área | Rotas |
|---|---|
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET/PATCH /auth/me` |
| Casas | `GET/POST /brands`, `PATCH /brands/:id`, `POST /brands/:id/clone` |
| Integração | `GET/POST /brands/:id/api-keys`, `DELETE /brands/:id/api-keys/:keyId`, `GET/PUT /brands/:id/field-mapping`, `POST /brands/:id/connection-test`, `GET /brands/:id/events`, `POST /brands/:id/events/:eventId/reprocess` |
| Ingestão | `POST /events` (público; `X-Brand-Key`, `X-Timestamp`, `X-Signature`) |
| Kanban | `GET /board`, `GET /board/column/:temperature` |
| Jogadores | `GET /players`, `GET /players/:id`, `GET /players/:id/phone`, `PATCH /players/:id`, `POST /players/:id/notes`, `POST /players/:id/move` |
| Exportação | `GET /exports/players.csv` |
| Dashboard | `GET /dashboard/summary?brandId=&from=&to=` |
| Usuários | `GET/POST /users`, `PATCH /users/:id` |
| Câmbio | `GET /fx`, `PUT /fx` (extra: edição manual das taxas) |
| Saúde e relógio | `GET /health`, `GET /clock` |
| 2FA (TOTP) | `POST /auth/2fa/setup` → `{secret, otpauthUrl}`, `POST /auth/2fa/enable {code}` → `{recoveryCodes[8]}`, `POST /auth/2fa/disable {password, code}`; login aceita `totp` (erros `totp_required`/`invalid_totp`) |
| Plano e licença | `GET /plan/status` (+`trialStatus`), `GET /license/installation`, `POST /license {key}` |
| Convite de avaliação | `POST /product-owner/trials {email,company,country,locale,trialDays,starter}`; listagem agregada `GET /product-owner/trials`; reenviar `POST /product-owner/trials/:id/resend`; estender `POST /product-owner/trials/:tenantId/extend {days}`. A ativação pública, individual e de uso único é `POST /trial-invites/accept {token,name,password,acceptHostedData}` (201 + cookie de sessão). Não há cadastro público nem exportação CSV de leads. |
| Alimentador (interno) | `GET /internal/trial/brands`, `POST /internal/trial/brands/:id/seeded` — `Authorization: Bearer TRIAL_FEEDER_TOKEN`; sem CSRF; o proxy nunca publica `/api/v1/internal/*` |
| WhatsApp — números | `GET/POST /brands/:id/wa/accounts`, `PATCH/DELETE /wa/accounts/:id`, `POST /wa/accounts/:id/{accept-risk,connect,logout,templates/sync}`, `GET /wa/accounts/:id/{qr,meta-templates}`, `GET /brands/:id/wa/health?days=` |
| WhatsApp — política | `GET/PUT /brands/:id/wa/policy` (mesmo `brandPolicyPatchSchema` do gateway) |
| Pausar tudo | `POST /brands/:id/automation/{pause,resume}`, `POST /automation/{pause-all,resume-all}` |
| Caixa de entrada | `GET /wa/conversations?brandId=&status=&assigneeId=&unread=1&cursor=`, `GET /wa/conversations/:id/messages`, `POST /wa/conversations/:id/{reply,read}`, `PATCH /wa/conversations/:id` |
| Opt-out/opt-in | `POST /players/:id/opt-out {reason?}`, `POST /players/:id/opt-in {evidence, source}` (só `settings.manage`), `GET /brands/:id/wa/opt-in-requests` |
| Modelos | `GET/POST /brands/:id/templates`, `PATCH /templates/:id` |
| Bônus | `GET/POST /brands/:id/bonuses`, `PATCH /bonuses/:id`, `GET /brands/:id/bonuses/report` |
| Réguas | `GET /journeys/library`, `GET/POST /brands/:id/journeys` (`{libraryKey, bonusId?, linkUrl?}` ou `{name, definition}`), `GET/PUT /journeys/:id` (PUT = versão nova, `activate?`), `POST /journeys/:id/{activate,pause,archive}`, `GET /journeys/:id/runs` |
| Campanhas | `GET/POST /brands/:id/campaigns`, `GET/PATCH /campaigns/:id`, `POST /campaigns/:id/{preview,send,cancel}`, `GET /campaigns/:id/report?days=7` |
| Equipes | `GET/POST /teams`, `PATCH /teams/:id`, `PUT /teams/:id/members {userIds}`, `POST /players/transfer {fromUserId, toUserId \| teamId, brandId?, playerIds?}` |
| Link curto | `GET /r/:code` (fora do `/api/v1`; o proxy precisa encaminhar `/r/*`). Registra hash do IP + país (`CF-IPCountry`) |
| Configurações do dono | `GET /tenant/settings`, `PATCH /tenant/settings {security?: {require2faForAdmins}, messaging?: {dailyLimitPerPerson}}` (dono/admin, `users.manage`). Ligar o 2FA obrigatório exige que quem liga já tenha 2FA (`409 2fa_required_first`) |
| Influenciadores | `GET /influencers?brandId=&status=&parentId=&q=`, `POST /influencers`, `GET/PATCH /influencers/:id`, `GET /influencers/:id/overview?period=`, `GET /influencers/unknown-refs?brandId=`, `GET /influencers/ranking?brandId=(id\|all)&period=YYYY-MM&sort=(ngr\|comissao\|depositado\|ftds\|cadastros…)` |
| Acordos | `GET/POST /influencers/:id/deals` (`{startsOn: "YYYY-MM"\|"YYYY-MM-DD", currency, terms}` = nova versão), `POST /influencers/:id/deals/preview {currency, terms, period?}` (“com os números do mês passado pagaria X”) |
| Links e entregas | `GET/POST /influencers/:id/links {subId, baseUrl?, coupon?, shorten=true}`, `POST /influencers/:id/deliveries {day, amount?, ref?}` (fixo por entrega) |
| Vínculo manual | `POST /players/:id/influencer {influencerId \| null, subId?, reason}` (depois do FTD só dono/admin; auditado) |
| Fraude | `GET /brands/:id/influencers/fraud-cases?status=aberto\|confirmado\|descartado\|todos`, `POST /influencers/fraud-cases/:playerId/decision {decision: confirmar\|descartar, note?}` (`influencers.approve`) |
| Selo | `GET /brands/:id/influencers/quality` |
| Comissão — períodos | `GET /brands/:id/commission/periods`, `GET /brands/:id/commission/periods/:period` (fechado = extratos guardados; aberto = prévia), `POST /brands/:id/commission/periods/:period/close` (`influencers.approve`), `GET /brands/:id/commission/periods/:period/payouts.csv` (lote dos aprovados, `influencers.pay`) |
| Comissão — extrato | `GET /influencers/:id/statements/:period` (guardado ou prévia), `GET /commission/statements/:id`, `GET /commission/statements/:id/verify`, `GET /commission/statements/:id/export.csv`, `POST /commission/statements/:id/{approve,pay,contest,resolve}` |
| Pixel da Meta | `GET/PUT /brands/:id/pixel`, `POST /brands/:id/pixel/test {source?: cadastro\|deposito}` (202), `GET /brands/:id/pixel/log?status=&motivo=&eventName=&source=&teste=0\|1&cursor=&limit=`, `POST /brands/:id/pixel/log/:logId/resend` (202), `GET /brands/:id/pixel/health` — todos `pixel.manage` |

Filtros de jogador (query): `brandId` (`all` ou omitido = todas), `temperature` (lista por vírgula), `source`, `influencerId` (id do cadastro ou `ref_id`), `refSub` (sub-ID do link), `assigneeId`, `country`, `q` (nome, id externo ou 4 últimos dígitos), `minDeposited`, `registeredFrom/To`, `tags`, `cursor`, `limit`, `perColumn`.
Erros: sempre `{ "error": { "code", "message", "details?" } }`.

**WebSocket**: socket.io em `/ws` (autenticado pelo cookie `crm_session`), evento `"crm"` com `WsServerMessage`: `player.created`, `player.updated`, `metrics.updated` (no máx. 1 a cada 2 s por casa), `event.ingested` (até 50 por requisição de ingestão) e `audit.alert` (exportação, só para quem vê todas as casas). Usuário com todas as casas entra na sala `tenant:<id>`; usuário restrito, nas salas `brand:<id>`.

## Decisões

- **Isolamento**: toda tabela de negócio tem `tenant_id`, com RLS **ENABLE + FORCE**. A API roda como `crm_app` e cada operação abre uma transação com `SET LOCAL app.tenant_id`. `users`, `sessions`, `api_keys` e `tenants` ficam com RLS sem FORCE, só para que 4 funções `SECURITY DEFINER` (login, sessão, chave de ingestão, lista de tenants do agendador) as leiam como dono antes de saber o tenant. Para `crm_app` elas continuam sob RLS. Testado direto no banco.
- **Auditoria imutável**: `crm_app` só tem INSERT/SELECT em `audit_log`. São registrados: login/logout, criação/revogação de chave, exportação, revelação de celular, mudança de regras, movimento manual, clonagem, usuários, câmbio e reprocessamento.
- **Chaves de API**: `brk_live_` + 24 caracteres. O segredo é mostrado uma vez e guardado criptografado (AES-256-GCM, necessário para conferir o HMAC) + sha256. Há revogação, `allowed_ips` e `last_used_at`.
- **Dados pessoais**: celular normalizado para E.164 e guardado criptografado + hash HMAC (busca/dedup) + 4 últimos dígitos + código do país. E-mail também é criptografado. A API devolve `phoneMasked`; o número completo exige `players.read_full_phone` (dono/admin) e fica registrado. O e-mail aparece mascarado para quem não tem essa permissão.
- **Senhas** em argon2id; sessão em cookie httpOnly `SameSite=Lax` (`Secure` em produção), guardada só como sha256 do token.
- **Fonte da verdade**: `events_raw`. Os números do jogador são **recalculados a partir de `transactions`** a cada evento, por isso eventos fora de ordem ou atrasados chegam ao mesmo resultado. A precedência de estado é aplicada no upsert (`deposito` > `deposito_falhou` > `deposito_iniciado`; saques `pago`/`recusado` > `solicitado`; empate → vence o `occurred_at` mais recente). Um evento de estado menor atrasado só completa dados.
- **Deduplicação**: índice único `(brand_id, event_id)` exceto rejeitados, então um evento rejeitado pode ser corrigido e reenviado. `resumo_apostas` do mesmo dia substitui o anterior.
- **Tempo**: evento > 10 min no futuro é rejeitado; > 90 dias no passado vira `historical`; `fresh` = até 2 h (para a régua/Pixel da Fase 2).
- **Fila**: a ingestão grava o evento bruto, responde 202 e enfileira por `occurred_at`. O worker serializa por jogador com `pg_advisory_xact_lock`. Há até 5 tentativas; o evento continua `pending` com o erro e vira `failed` na última tentativa.
- **Temperatura no tempo**: cada jogador tem `next_eval_at` (momento exato da próxima mudança, via `nextTemperatureChangeAt`, ou em 24 h se depositou nos últimos 30 dias, para manter os contadores de 7/30 dias). Um job atrasado no BullMQ reavalia nesse momento, e uma varredura a cada 5 min cobre jobs perdidos. Card travado (`locked`) não é movido. Mudar as regras da casa agenda a reavaliação de todos.
- **Câmbio**: `fx_rates` por tenant (1 unidade da moeda = X na moeda base). O seed já traz cerca de 30 moedas e cripto com taxas aproximadas. O valor convertido usa a taxa mais recente até a data do evento.
- **Exportação CSV**: BOM UTF-8, primeira linha de marca d'água, proteção contra fórmulas do Excel (exceto números/celulares) e registro na auditoria.

## Motor de risco (Fase 1) — `src/engine/risk.ts`

```
ritmo   = intervalo médio entre depósitos (dias); com 1 depósito só, 3 dias
atraso  = diasSemDepositar / max(ritmo, 0.5)
base    = clamp((atraso − 1) / 3, 0, 1) × 70      → 0 no ritmo; 70 quando 4× atrasado
extra   = morno 10 · frio 20 · congelado 30 (demais 0)
risco   = clamp(base + extra, 0, 100); congelado tem piso de 80; sem depósito = 0
receitaEmRisco (moeda base) = ticketMédio × min(30 / max(ritmo, 1), 30) × risco / 100
selo    = total depositado (moeda base) ≥ prata 100 / ouro 1.000 / diamante 10.000 (configurável em settings.valueTiers)
```

**2º depósito (dashboard)**: taxa = jogadores com ≥ 2 depósitos ÷ jogadores com ≥ 1. A janela de 48 h considera, entre quem fez o 1º depósito há mais de 48 h, quantos fizeram o 2º dentro desse prazo. Há alerta abaixo de 15% com pelo menos 20 depositantes. "Hoje" no dashboard usa o fuso da casa, ou UTC em "todas as casas".

## WhatsApp (docs/CONTRATO-WHATSAPP.md)

- Filas BullMQ no mesmo Redis (prefixo `bull`): produz `wa-send` (jobId = id da mensagem) e `wa-control`; consome `wa-events` (deduplicado por `eventId` em `wa_event_log`, na mesma transação do efeito).
- Despacho a cada 30 s (`WA_DISPATCH_EVERY_MS`; `WA_DISPATCH=0` desliga). Reconfere supressões no envio; expiradas viram `expirada`. O pedido leva opt-in, `optedOutAt` do Postgres, autoexclusão, trava de risco, menor, idade confirmada e o fuso do jogador.
- Status sem regressão (`despachada` 1 < `enviada` 2 < `falhou/bloqueada/expirada` 3 < `entregue` 4 < `lida` 5).
- Opt-out (`contact_opt_outs`) vale para todas as casas do dono, desliga o consentimento, cancela a fila e anota na linha do tempo. Volta só com consentimento registrado (`contact_consents`).
- QR só em memória/Redis com expiração e WS apenas nas salas `manage:*` (quem tem `settings.manage`). Texto recebido criptografado.
- Teste grátis, instalação sem licença e casa de demonstração: só número `simulated`. Plugin QR nasce desligado e exige aceite do termo (`qr-2026-11`, dono/admin).
- Ao subir (e 1×/dia) reenvia `account.upsert` e `brand.policy` (e `brand.pause` das pausadas).

## Réguas, campanhas e equipes

- Gatilhos: `cadastro`, `primeiro_deposito`, `deposito`, `deposito_iniciado`, `saque_pago` (só eventos **frescos**, ≤ 2 h), `temperatura` (mudança de coluna) e `ritmo_atrasado` (≥ 1,5× o intervalo médio, uma vez por intervalo). Uma execução por vez por jogador e régua; cada execução fica na versão em que entrou. Agendador a cada 1 min (`automation`).
- Supressões na criação **e** no envio: casa pausada, autoexcluído (também sai da régua), menor, trava de risco (exceto aviso informativo), opt-out, sem opt-in, atendimento aberto, limite diário por pessoa somando casas (política da casa ou `tenants.settings`), silêncio 22h–8h no fuso do jogador (adia; depósito pendente é suprimido e vale 30 min).
- Campanha: grupo de controle determinístico (`hashtext(campanha‖jogador) % 100 < controlPct`); relatório conta o grupo de teste inteiro (intenção de tratar), depósitos na janela, `upliftPp` e `incrementalDepositedBase`.
- Equipes: roleta (quem recebeu há mais tempo), passagem para manutenção no 1º depósito (`settings.teams.autoAssign`, padrão ligado), histórico em `player_assignments`.

## Fase 3 — influenciadores (`src/influencers/`, spec `docs/specs/fase3-influenciadores-pixel.md`)

**Permissões novas** (definidas na API até entrarem no shared, devolvidas em `SessionUser.permissions`): `influencers.read` (todos menos atendente), `influencers.manage` (dono, admin, gestor, gestor de influenciadores), `influencers.approve` e `influencers.pay` (dono/admin), `pixel.manage` (dono/admin).

**Corpos e respostas**

```jsonc
// POST /influencers  (refId omitido = INF-0001, INF-0002…; editável enquanto não houver jogador ligado)
{ "brandId": "uuid", "name": "Ana", "publicName?": "…", "refId?": "INF-0001", "socials": [{ "network": "instagram", "handle": "@ana" }],
  "country?": "BR", "language?": "pt-BR", "contact?": "(criptografado; só volta no GET /influencers/:id)", "parentId?": "uuid|null",
  "status": "ativo|pausado|encerrado", "currency?": "USD", "notes?": "…", "startsOn?": "YYYY-MM-DD", "endsOn?": "YYYY-MM-DD|null",
  "personKey?": "mesma pessoa entre casas", "deal?": { "startsOn": "2026-10", "currency": "USD", "terms": { /* abaixo */ } } }
// -> 201 { id, refId, …, retroLinked: <jogadores com esse ref_id religados>, currentDeal }

// terms (= DealVersion do @crm/commission; dinheiro e % como texto decimal; 0.30 = 30%)
{ "fixo?": { "valor": "500", "periodicidade": "mes|entrega" },
  "cpa?": { "valor": "50", "minDepositosValor?": "30", "minDepositosQtd?": 1, "minApostaValida?": "50", "exigirKyc?": false,
            "janelaQualificacaoDias?": 30, "carenciaDias?": 14, "janelaEstornoDias?": 60, "tetoPorPeriodo?": 100 },
  "revshare?": { "pct?": "0.30", "faixas?": [{ "ate": "10000", "pct": "0.25" }, { "ate": null, "pct": "0.35" }], "carry": true,
                 "taxaAdminPct?": "0.10", "impostoPct?": "0.05", "custoBonus?": "concedido|cumprido" },
  "minimo?": "500", "overridePct?": "0.10" }

// POST /influencers/:id/links -> 201
{ "id", "subId": "youtube-nov", "url": "https://casa/…?ref=INF-0001&sub=youtube-nov", "shortUrl": "https://crm/r/Ab3dE9x", "coupon": "ANA10", "clicks": 0, "players": 0, "ftds": 0 }

// Extrato (GET /commission/statements/:id; a prévia tem o mesmo formato com id/hash null e status "previa")
{ "id", "number": "2026-10-INF-0001", "period", "influencer": { id, refId, name }, "currency", "total": "140.00",
  "status": "pendente|aprovado|pago|contestado", "closedAt", "hash": "<sha256 do snapshot>", "hashOk": true, "dealVersions": [],
  "resumo": { ggr, bonus, chargebacks, taxaAdmin, imposto, ngr, ajustesNgr, carryAnterior, base, carryNovo, ftds, qualificados,
              fixo, cpa, revshare, override, calculada, complemento, estornos, total, baseOverride },
  "ajustesRef": ["2026-09"], "lines": [{ tipo: "cpa|revshare|override|minimo|ajuste|estorno|fixo", valor, descricao, periodoRef?, player?: { externalId, phoneMasked }, child?: { refId, name } }],
  "players": [{ status, ftdEm, qualificadoEm, aprovavelEm, contadoEm, valor, motivo, player: { externalId, phoneMasked } }],
  "history": [{ at, from, to, by, byName, comment? }], "payment": { amount, currency, method, reference, attachmentUrl, paidAt } }
// POST …/pay { paidAt?, amount?, method, reference, attachmentUrl? } ; …/contest e …/resolve { comment }
// GET …/verify -> { hash, storedHashOk, recomputedHash, matches }

// Ranking: items[] = { influencer, brandId, cadastros, ftds, conversao, taxaSegundoDeposito, retencaoD7, retencaoD30,
//   depositadoBase, ngr, comissao, moedaAcordo, custoPorFtd, roi, selo }
// Selo: { nota (0–100) | null, faixa: verde|amarelo|vermelho|dados_insuficientes, ftds, componentes, taxas }
```

**Regras implementadas**
- **Vínculo** no processamento do `cadastro`/`atualizacao_jogador`: `ref_id` (`INF-0001.sub` separa o sub-ID; `ref_sub` explícito e `utm_content` também valem) ou `coupon` de um link. **Primeiro vínculo vale**; troca só por `atualizacao_jogador`, sem depósito confirmado e com `settings.influencers.allowSwitchBeforeFtd` (auditado `influencer.player_switch`). `ref_id` sem cadastro fica em `players.ref_id` e aparece em `unknown-refs`; criar o influenciador (ou o cupom) religa os antigos.
- **Cálculo**: sempre pelo motor puro `@crm/commission` (`computeTreePeriod`): a API só monta os fatos a partir de `events_raw` processados (GGR de `resumo_apostas` — reenvio do mesmo dia entra como diferença —, `aposta` nos dias sem resumo, bônus, chargeback, depósitos), o câmbio (`fx_rates`, taxa mais recente até o dia), versões do acordo, casos de fraude, pagamentos de CPA, entregas e o estado do período anterior. Chegada de um fato = `max(received_at, occurred_at)`.
- **Fechamento** (manual ou automático no dia D+N, `settings.influencers.autoCloseDays`, padrão 5; agendador 1×/hora): fecha em ordem todos os meses abertos desde o 1º acordo, grava o extrato (snapshot do motor + `next_state` + hash SHA-256) e o período. Gatilhos no banco impedem alterar snapshot/hash/total/período (nem o dono do banco consegue). Fato de período fechado vira **ajuste** no período aberto seguinte. Acordo novo não pode começar dentro de período fechado (`409 period_closed`).
- **Fraude** (§5.3): aparelho/documento repetido, IP em ≥ 3 contas em 24 h, FTD no mínimo (`settings.influencers.minDeposit`) sem recarga em 30 dias, saque ≥ 80% em 24 h sem aposta, rajada de FTDs, chargeback. Detectados na prévia, no fechamento e no selo; `opened_at` = 1ª detecção (o snapshot só vê casos abertos até o fechamento). CPA de jogador com caso aberto fica `em_revisao`.
- **Selo** (§5.2): pesos 30/20/20/30 contra a média da casa (FTDs de 90 dias, mínimo 20), vermelho direto com ≥ 20% de fraude confirmada.
- O influenciador nunca recebe dado pessoal completo: extrato e CSV só com ID da casa e celular mascarado.

## Fase 3 — Pixel da Meta (`src/meta/`, `docs/CONTRATO-META-CAPI.md`)

- Tabelas `meta_pixel_config` e `meta_capi_log` exatamente como o contrato (§5), com RLS. `src/meta/capi-contract.ts` é **cópia sem alteração** de `apps/meta-capi/src/contract.ts` (o teste compara com o `dist` do serviço).
- `PUT /brands/:id/pixel` `{ enabled, provider?, pixelId, accessToken?, apiVersion?, testEventCode?, modoTeste, exigirConsentimentoAds, aceiteBaseLegal?, frescorMinutos (1–10080), websiteUrl?, eventMap? }`. Token guardado como `v1.iv.tag.ct` (mesma chave HKDF `crm:enc:v1` do gateway), nunca reexibido (`hasAccessToken`). Sem exigir consentimento, ligar exige `aceiteBaseLegal: true` (texto e versão em `base_legal_aceite` + auditoria). Teste grátis, instância hospedada, instalação sem licença e casa de demonstração: só `provider: "simulated"` (`403 pixel_simulated_only`). Cada gravação publica `pixel.upsert` em `capi-control`; ao subir e 1×/dia a API republica todas as casas.
- **Produção** (`capi-send`, jobId = `<brandId>-<event_id>`): depois do processamento de `cadastro` e `deposito` aceitos, só com Pixel ligado, evento não histórico e atraso ≤ `frescor_minutos`. Depósito leva `depositSeq` (1 = FTD, 2 = 2º…), `amount`/`currency` e `metaValue` na moeda base quando a moeda não é ISO (USDT…). Dados do jogador só em `userEnc` (e-mail, celular E.164, país, nome, IP, user agent, fbp/fbc/fbclid, cadastro); `flags` = `birthYear`, `isMinor`, `selfExcluded`, `consentAds` (`marketing_consent.ads`). O IP passa a ser guardado também criptografado (`ip_enc`) para isso. As supressões são aplicadas pelo serviço com esses dados.
- **Log** (`capi-events`): upsert por `(brand_id, source_event_id, event_name)`; o status final substitui `retentando`; `enviado` nunca regride; casa de outro tenant é ignorada. Reenvio só de linha `erro` (e se nenhum evento Meta daquele `event_id` já foi aceito), com `reenvio: true` e o mesmo `event_id`.
- **Saúde** calculada do log: `h24`/`d7` com `enviado`, `erro`, `retentando`, `suprimido{motivo:n}`, `taxaSucesso`, `ultimoErro`.

## Fase 4 — camada de dinheiro (`src/money/`, spec `docs/specs/fase4-camada-de-dinheiro.md`)
Testes: `test/fase4.test.ts` (um por item da spec; totais conferidos contra SQL independente). Fora de escopo agora: regressão logística, BG/NBD, IA, 质检. Valores em moeda base como string com 2 casas (`"123.45"`); taxas como fração (0.25 = 25%); datas ISO.
Permissões: `queue.read` (agente), `teams.manage` (gerente), `dashboard.read`, `rg.release` (dono/admin). Tempo real (WS, só gerentes): `alert.harm`, `alert.whale`.

| Rota | Resposta (resumo) |
|---|---|
| `GET /queue?userId&day` | `{day,userId,total,treated,treatedPct,sections:[{section 1..7,key,count,open,items:[{id,status,isNew,player{id,name,externalId,phoneMasked,temperature,riskScore},reason{code,args},valueAtStakeBase,predicted90Base,offerAllowed,actions[]}]}]}`. Seções: 1 baleias esfriando/precoce, 2 atrasados, 3 janela 2º depósito, 4 VIP ignora automação, 5 depósito pendente, 6 tarefas vencidas, 7 contato de cuidado (nível 3: nunca `oferta`). Jogador em 1 seção só. `userId` de outro exige `teams.manage` |
| `GET /queue/overview` (gerente) | filas de todos os atendentes, não tratados, sem responsável |
| `POST /queue/items/:id/outcome` `{status: contatado\|sem_resposta\|nao_quis\|depositou\|nao_contatar_hoje, note?}` | `{id,status,outcomeAt,attributedTransactionId}`; `depositou` vincula o depósito (409 se não houver) e vira contato válido do 提成 |
| `POST /queue/items/:id/reassign` `{userId}` (gerente) | item movido |
| `GET /money/concentration?brandId&days` | `{days,players,totalDepositsBase,totalNgrBase,ngrSource,top10/top50/top100/top1pct:{players,depositos,ngr},curve:[{playersPct,depositsPct}],top50WithAssignee,top50Count,items[100]:{rank,player,depositsBase,ngrBase,temperature,riskScore,assignee}}` |
| `GET /money/bonus-health?brandId&days` | `{total,byBrand[],byCampaign[],byInfluencer[]:{costBase,grants,ggrBase,costOverGgr,band saudavel\|atencao\|emergencia\|sem_dados},roiByBonus[]:{bonusId,costBase,deposits7dBase,roi,returnMultiple},bonusDependency:{deposits,withBonus,pct},bonusHunters[],bands,goldenRule}` |
| `GET /money/payments?brandId&hours&days` | `{byHour[]:{hour,method,gateway,approved,refused,approvalRate,volumeBase,avgSeconds},conversion:{firstDeposit,repeatDeposit:{initiated,confirmed,rate,reference}},registrationToFtd,chargeback30d:{pct,band,schemeLimitPct},depositsVsWithdrawals[]:{day,depositsBase,withdrawalsBase,ratio},alerts[]}` |
| `GET /money/withdrawals?brandId&days` | `{slaHours,vipHours,overall:{paid,medianSeconds,p90Seconds},byBrandMethod[],pending:{count,byAge[],items[]:{transactionId,playerId,method,amountBase,ageSeconds,vip,overSla,overVip}},redeposit7d}` |
| `GET /money/cohorts?brandId&by=week\|month&base=ftd\|registro&groupBy=brand\|campaign\|influencer&campaign&influencerId&country&from&to` | `{by,base,groupBy,timezone,rows[]:{cohort,group?,players,ftds,d1,d7,d30,d60,d90,eligible{},redeposit30d,valuePerFtdBase}}` (taxa `null` = coorte ainda não elegível) |
| `GET /money/responsible-gaming` | painel: nível 2/3, ofertas suprimidas, contatos de cuidado |
| `GET /money/alerts?brandId&kind&open&limit`, `POST /money/alerts/:id/ack` | `{items[]}`; kinds: `baleia_esfriando`, `baleia_precoce`, `risco_dano`, `gateway_caiu`, `queda_aprovacao`, `saque_vip`, `saque_sla`, `bonus_prejuizo`, `cacador_bonus` |
| `POST /players/:id/rg/release`, `/players/:id/bonus-hunter/release` `{note}` (`rg.release`) | libera risco de dano / caçador (auditado) |
| `GET /team-commission?period=YYYY-MM&brandId` | `{period,currency,janelaHoras,items[]:{agent,team,rule,depositos,ftds,saques,ajusteSaques,base,valor,atribuidos},organico:{count,totalBase},naoElegivel,status:"previa"}`; agente vê só o próprio |
| `GET /team-commission/attributions?period&brandId&agentId&result` | `{period,items[]:{transactionId,resultado atendente\|organico\|nao_elegivel,agentId,motivo,player,at,amountBase,isFtd}}` |
| `PUT /teams/:id/commission-rule` `{rule: {tipo: pct_depositos\|pct_liquido\|fixo_ftd\|escalonado,...}\|null}` | regra da equipe; **`pct` é fração** (`"0.02"` = 2%: US$ 10.000 → US$ 200,00) |
| `GET /reports/daily?scope=all\|brand\|team\|agent&scopeId&date&locale=pt-BR\|en\|zh-CN` | `{scope,date,timezone,locale,currency,kpis:{deposits,depositCount,ftd,secondDeposits,withdrawals,ngr,registrations:{value,vsYesterdayPct,vsLastWeekPct}},revenueAtRiskBase,movements[],alerts{},agents[],text}` (`text` já no idioma) |
| `GET/POST /reports/subscriptions`, `DELETE /reports/subscriptions/:id`, `GET /reports/daily/history` | assinatura `{scope,scopeId?,hour(0-23, padrão 9, fuso do destinatário),locale?}`; o worker gera o dia anterior 1x por dia (`ReportsService.generateDue`) e grava no histórico (canal: painel) |

Jogo responsável: 2 sinais em 7 dias = nível 2 (ofertas da régua pausadas); 3+ sinais ou palavra de dano = nível 3 (toda oferta suprimida, inclusive campanha manual; jogador vai só para a seção 7). Baleia precoce: percentis nos 15 primeiros dias (pesos 40/25/20/15, limiar p97 ou 0,75 com população pequena). Alertas rodam no worker (`MoneyService.runChecks`, ≤ 1x/min).

## BM de disparo (`src/whatsapp/bm.*`, `src/automation/bm-campaigns.service.ts`, migração `0013_bm_disparo.sql`)

O dono conecta o Business Manager (WABA) próprio de uma casa e dispara campanhas em volume com números e modelos aprovados pela Meta. O token de usuário do sistema fica criptografado (`access_token_enc`) e nunca volta nas respostas. Tudo exige `settings.manage` (leitura para quem enxerga a casa). A BM de demonstração (`simulated: true`) não precisa de token, não fala com a Meta e só existe com o provedor simulado (`DEMO_MODE=1` ou `WA_ENABLE_SIMULATED=1` no gateway).

| Rota | Uso |
|---|---|
| `GET/POST /brands/:brandId/wa/bms` | Lista / conecta a BM `{name, wabaId, accessToken? , apiVersion?, simulated?}`; a conexão enfileira `bm.sync` no gateway |
| `GET/PATCH/DELETE /wa/bms/:id` | Detalhe, renomear/trocar token, remover |
| `POST /wa/bms/:id/sync` | Re-sincroniza números (qualidade, tier) e modelos |
| `PUT /wa/bms/:id/pricing` | Tabela de preços por mensagem `{currency, rates:{marketing:{"*":0.35,"BR":0.3}, utility:{…}}}`; sem ela o disparo é bloqueado |
| `GET /wa/bms/:id/dashboard` | Números saudáveis, enviados hoje/capacidade, modelos por status, campanhas em andamento e alertas |
| `GET/POST /wa/bms/:id/templates` | Lista / cria modelo (`name`, `language`, `category`, `body`, exemplos das variáveis) e envia para aprovação |
| `POST /wa/bms/:id/templates/sync` | Atualiza o status dos modelos na Meta |
| `POST /brands/:id/campaigns` (com `bm: {bmId, accountIds, templateId, maxPerSecond}`) | Cria a campanha pela BM (rascunho) |
| `POST /campaigns/:id/estimate` | Estimativa de custo (teto), capacidade e dias necessários; **obrigatória antes de disparar** e invalidada por qualquer edição |
| `POST /campaigns/:id/send`, `/pause`, `/resume`, `/cancel` | Dispara, pausa, retoma (pode retirar números, nunca trocar de BM) e cancela |

Fluxo: conectar BM → (gateway importa números e modelos) → salvar preços → criar modelo → aprovação da Meta (no simulado, aprovado ~3 s depois do envio, imitando o webhook `message_template_status_update`) → criar campanha (público por temperatura/origem, números saudáveis, modelo aprovado, velocidade 1 a 80 msg/s, grupo de controle) → estimar custo → disparar. O agendador (1x/min) despacha lotes respeitando o menor entre o limite do dono e o tier da Meta, só por números saudáveis da mesma BM, com silêncio por fuso do jogador. A campanha pausa sozinha (com motivo) se o modelo deixar de estar aprovado, a casa for pausada ou o número ficar vermelho/restrito/banido; retomar exige uma pessoa. Mensagens suprimidas na hora (sem celular, opt-out, trava de risco) não são cobradas. Eventos do gateway: `bm.synced`, `bm.template_submitted`, `bm.template_status`.

Demo com relógio acelerado: o ritmo (msg/s) segue o relógio da demo, então a campanha termina em segundos reais; jogadores `DEMO-xxx` não têm hash de celular e saem suprimidos (`sem_celular`), use públicos vindos do simulador (Novo/Congelado).

## Pendências conhecidas

- Particionamento mensal de `events_raw`: adiado para a Fase 5. Hoje a tabela é única, com índices.
- O limite de 100 req/s por chave é guardado em memória por processo.
- Câmbio sem atualização automática; IPs permitidos para login ficam para a Fase 5.
- 2FA: opcional por padrão; com `tenants.settings.security.require2faForAdmins`, dono/admin sem 2FA só acessam `/auth/me|password|logout|2fa/setup|2fa/enable` (`403 2fa_setup_required`) e não conseguem desligar o próprio 2FA (`2fa_required_by_policy`).
- Teste grátis: até `TRIAL_MAX_EVENTS_PER_DAY` (200 mil) eventos aceitos por tenant e dia UTC (`tenant_event_usage`); o excedente volta `rejected` com `trial_daily_limit`.
- Mensagens de saída: texto e variáveis só criptografados (`body_enc`, `variables_enc`); a migração de dados `0010b` criptografou as antigas e apagou o claro.
- Influenciadores: PDF do extrato (pt/en/zh, marca da casa, hash no rodapé) ainda não existe — há CSV com o hash. Portal do influenciador (contestação pelo próprio influenciador) fica para depois. O cálculo lê o histórico completo dos jogadores ligados a cada prévia/fechamento (materializar fatos por período na Fase 5). NGR por jogador não entra no extrato (só o do influenciador). O módulo não está restrito à licença `influencers_advanced` (decisão do diretor).
- Pixel: a tela de saúde usa o log local; a saúde do próprio serviço (`/internal/health` do meta-capi) ainda não é consultada.
- A normalização de celular usa a tabela `DIAL_CODES` do shared (números sem `+` de países fora da tabela são descartados).

## Canais gratuitos, multicanal e BM (migração 0015)

Além do WhatsApp, a casa pode falar com o jogador por **e-mail**, **notificação web (Web Push)** e **pop-up no site**, sem custo de mensagem. Os três nascem **desligados** por casa. SDK do site e passo a passo do dev da casa: `apps/site-sdk/README.md`.

**Configuração (permissão `settings.manage`)**
- `GET brands/:brandId/channels` · `PUT brands/:brandId/channels/email` `{ enabled, mode: "instance"|"brand", host, port, secure, user, password, fromName, fromEmail, replyTo }` (senha só de escrita, criptografada; `instance` usa `SMTP_URL`/`SMTP_*` da instância; host interno é recusado) · `POST .../channels/email/test` `{ to }` · `PUT .../channels/push` `{ enabled, ttlSeconds, iconUrl }` · `PUT .../channels/popup` `{ enabled, ttlHours }`.
- Modelos de e-mail (3 idiomas, variáveis `{nome} {bonus} {codigo_bonus} {link} {valor_ultimo_deposito} {dias_sem_depositar} {unsubscribe_url}`): `GET|POST brands/:brandId/email-templates`, `PATCH|DELETE email-templates/:id`, corpo `{ name, content: { "pt-BR": { subject, html?, text? }, "en": {...}, "zh-CN": {...} } }`. O **rodapé de descadastro é sempre anexado** (no idioma do e-mail), com cabeçalhos `List-Unsubscribe` + one-click.
- Chaves VAPID: uma por instância (geradas e gravadas, a privada criptografada; ou `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`).

**Régua e campanha multicanal**: o passo `mensagem` (e `message` da campanha) aceita `channels` (ordem de preferência, ex.: `["webpush","email","whatsapp"]`), `freeOnly` (tira o WhatsApp pago), `subject` (assunto/título por idioma), `emailTemplateId` e, na campanha de BM, `channelBody` (texto dos canais grátis). Vale o **primeiro canal que serve** (inscrição push, e-mail + `marketing_consent.email`, presença no site em 30 dias, canal ligado, sem opt-out do canal). Supressões globais (autoexclusão, menor, trava de risco, casa pausada, silêncio, **limite diário somando todos os canais**) valem para qualquer canal. Web Push sem inscrição válida (410) cai para o próximo canal.

**Relatório por canal** (enviados, entregues, abertos/exibidos, clicados, suprimidos, falhas, depositaram na janela, custo): `GET campaigns/:id/channels-report?days=7`, `GET journeys/:id/channels-report`, `GET brands/:brandId/channels/report?days=30&window=7` (o `GET campaigns/:id/report` também traz `channels`).

**Links públicos** (fora de `/api/v1`; o proxy deve encaminhar `/e/*` como já faz com `/r/*`): `GET /e/o/:token` pixel de abertura · `GET /e/u/:token` página de descadastro (não descadastra) · `POST /e/u/:token` descadastra (botão e one-click). O clique em `/r/:code` marca "clicado".

**API pública do site** (`/api/v1/public/site/*`, CORS aberto, `X-Brand-Key` + token do jogador assinado com HMAC pela casa): `config`, `push/subscribe`, `push/unsubscribe`, `optout`, `popup/next`, `track`. Formato do token e rotas: `apps/site-sdk/README.md`.

**BM**: ao conectar, `pricing` vem com a **tabela padrão da Meta de 1/10/2026 (USD)** (`isDefault`, `pricingNotice` e alerta `pricing_default`: "confira a tabela oficial da Meta"); editável em `PUT wa/bms/:id/pricing`. `GET wa/bms/:id/dashboard` traz `campaigns[].progress` = `{ total, sent, delivered, read, failed, expired, queued, suppressed, sentPct, etaMinutes, etaAt, etaReason }`.

Variáveis: `CHANNELS_DISPATCH=0` desliga o envio dos canais grátis, `PUSH_ALLOWED_HOSTS` (extras além dos serviços de push conhecidos), `SITE_RATE_PER_MINUTE` (padrão 120 por chave+IP).
