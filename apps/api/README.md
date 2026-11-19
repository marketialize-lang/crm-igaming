# @crm/api — API do CRM (Fases 1 e 2)

NestJS 11 + PostgreSQL (Drizzle como executor de SQL; migrações SQL versionadas em `drizzle/`) + Redis/BullMQ + socket.io.

## Como rodar (local)

Pré-requisitos: PostgreSQL 16 em `localhost:5432` com os papéis `crm_owner` (dono das tabelas) e `crm_app` (aplicação, sujeita a RLS), e Redis em `localhost:6379`. Variáveis em `../../.env` (veja `docs/CONTRATOS-INTERNOS.md` §2); em dev há padrões seguros para testar.

```bash
pnpm --filter @crm/shared build
pnpm --filter @crm/api seed      # compila, migra e recria o tenant "Demo Group" (3 casas, 2 usuários, 1 chave por casa)
pnpm --filter @crm/api dev       # API + workers em http://localhost:4000/api/v1 (WebSocket em /ws)
node apps/api/dist/src/scripts/send-sample.js   # envia um lote assinado de exemplo para a casa 1
pnpm --filter @crm/api test      # 77 testes contra o banco crm_test (fila inline, sem Redis)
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
| `node dist/src/scripts/trial-janitor.js [--daemon]` | Teste grátis hospedado: lembretes D5/D6, expiração (revoga chaves, pausa régua, cancela fila) e exclusão após a carência. Idempotente; sai ≠ 0 se falhar. `--daemon` roda agora e todo dia em `TRIAL_JANITOR_HOUR` (UTC) |
| `node dist/src/scripts/seed.js` | Recria só o tenant "Demo Group" e imprime senhas e chaves. Em produção não grava `.demo-credentials.json` (a não ser com `SEED_WRITE_FILE=1`) |

**WebSocket com worker separado**: a API usa o adaptador Redis do socket.io (`@socket.io/redis-adapter`). O worker publica pelo `@socket.io/redis-emitter` e a API entrega aos navegadores; várias instâncias da API também funcionam. Com `QUEUE_INLINE=1` (testes) tudo fica local, sem Redis.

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
Variáveis úteis: `QUEUE_INLINE=1` (processa sem fila), `RUN_WORKERS=0` (API sem workers), `EVENT_WORKER_CONCURRENCY`, `INGEST_RATE_PER_SECOND` (padrão 100/s por chave), `FRESH_EVENT_MINUTES` (padrão 120), `SESSION_TTL_HOURS` (12), `TRUST_PROXY`, `EXPORT_MAX_ROWS`.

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
| Teste grátis | `GET /trial/notice`, `POST /trial/signup {name,email,company,country,locale,password,acceptTerms,starter?,currency?,timezone?}` (202), `POST /trial/verify {email,code}` (201 + cookie de sessão). Compatível: `/signup`, `/signup/verify` |
| Alimentador (interno) | `GET /internal/trial/brands`, `POST /internal/trial/brands/:id/seeded` — `Authorization: Bearer TRIAL_FEEDER_TOKEN`; sem CSRF; o proxy nunca publica `/api/v1/internal/*` |
| Vendedor | `GET /vendor/trials`, `POST /vendor/trials/:tenantId/extend {days}`, `DELETE /vendor/trials/:tenantId`, `GET /vendor/trials/leads.csv` (dono de tenant não-teste na instância hospedada) |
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
| Link curto | `GET /r/:code` (fora do `/api/v1`; o proxy precisa encaminhar `/r/*`) |

Filtros de jogador (query): `brandId` (`all` ou omitido = todas), `temperature` (lista por vírgula), `source`, `influencerId`, `assigneeId`, `country`, `q` (nome, id externo ou 4 últimos dígitos), `minDeposited`, `registeredFrom/To`, `tags`, `cursor`, `limit`, `perColumn`.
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

## Pendências conhecidas

- Particionamento mensal de `events_raw`: adiado para a Fase 5. Hoje a tabela é única, com índices.
- O limite de 100 req/s por chave é guardado em memória por processo.
- Câmbio sem atualização automática; IPs permitidos para login ficam para a Fase 5. 2FA existe, mas é opcional (sem obrigatoriedade por política do tenant).
- Teste grátis: limite de 200 mil eventos/dia por tenant ainda não aplicado (usuários e jogadores sim).
- Mensagens de saída guardam o texto renderizado em claro (`outbound_messages.body`); as recebidas são criptografadas.
- A normalização de celular usa a tabela `DIAL_CODES` do shared (números sem `+` de países fora da tabela são descartados).
