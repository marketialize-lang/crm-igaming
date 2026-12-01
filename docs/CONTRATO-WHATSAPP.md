# Contrato WhatsApp — API ↔ gateway (Fase 2)

> Fonte da verdade dos formatos: `apps/whatsapp-gateway/src/contract.ts` (zod). Este documento explica o que a **API** (B1) precisa fazer. Pedido ao diretor: mover `contract.ts` e o helper de criptografia para `@crm/shared` quando a API começar a usar.

## 1. Visão geral

```
Painel ──► API (NestJS, Postgres = fonte da verdade)
             │  fila wa-send     (pedidos de envio)        ▲ fila wa-events (status, recebidas, opt-out, saúde)
             │  fila wa-control  (contas, políticas, pausa)│
             ▼                                              │
          whatsapp-gateway (regras obrigatórias, escolha do número, provedores) ──► Cloud API oficial / simulado / plugin QR
             ▲
             └── Meta chama https://DOMINIO/wa/webhooks/meta  (único caminho público do gateway)
```

- Mesmo Redis e mesmo **prefixo BullMQ padrão (`bull`)** nas duas pontas.
- O gateway **não tem banco**: guarda no Redis só cache (opt-out, janela de 24h, limites do dia, mapa de mensagens, saúde). **Perder o Redis não pode liberar envio indevido**: a API manda em cada pedido o que é dela (opt-in, opt-out, autoexclusão, trava de risco, idade).
- Privacidade: o gateway identifica pessoas por HMAC do celular (`personKey`), nunca registra em log celular, texto ou corpo de webhook.

## 2. Filas

| Fila | Direção | Conteúdo | Id do job |
|---|---|---|---|
| `wa-send` | API → gateway | `SendRequest` | `requestId` (idempotente: o mesmo `requestId` nunca sai duas vezes) |
| `wa-control` | API → gateway | `ControlCommand` | livre |
| `wa-events` | gateway → API | `GatewayEvent` | `eventId` normalizado (`:` vira `-`) |

A API consome `wa-events` com um worker próprio e **deduplica por `eventId`** (tabela `wa_events_inbox` ou chave única).

## 3. Pedido de envio (`wa-send`)

```json
{
  "requestId": "jr_7f3a…:step3",
  "tenantId": "uuid", "brandId": "uuid", "playerId": "uuid-interno",
  "category": "marketing",
  "recipient": {
    "phone": "+5511988887777",
    "timezone": "America/Sao_Paulo",
    "optInWhatsapp": true,
    "selfExcluded": false,
    "riskLocked": false,
    "isMinor": false,
    "ageVerified": true,
    "optedOutAt": null,
    "assignedAccountId": null
  },
  "message": { "kind": "template", "name": "boas_vindas_bonus", "language": "pt_BR",
               "bodyParams": [{ "type": "text", "text": "João" }, { "type": "text", "text": "100%" }],
               "buttons": [{ "index": 0, "subType": "url", "param": "abc123" }] },
  "fallbackText": "João, seu bônus de 100% está esperando: https://…/l/abc123",
  "campaignId": "uuid", "journeyRunId": "uuid",
  "notBefore": null, "expiresAt": "2026-11-19T12:00:00Z",
  "createdAt": "2026-11-18T15:00:00Z"
}
```

| Campo | Regra para a API |
|---|---|
| `category` | `marketing` (ofertas, régua), `utility` (aviso de saque pago, depósito pendente), `service` (resposta do atendente). |
| `recipient.timezone` | fuso do jogador (IANA); sem ele, o da casa. Horário de silêncio e limite diário usam o dia **local do jogador**. Fuso inválido → `blocked: invalid_request` (com `errorDetail`) **sem reservar o `requestId`**: a API corrige e pode reenviar o mesmo id (W-4). |
| `recipient.optInWhatsapp` | `marketing_consent.whatsapp` do jogador. Sem opt-in não há marketing/utility. |
| `recipient.optedOutAt` | **obrigatório preencher** com o opt-out gravado no Postgres (G-3). |
| `recipient.isMinor` / `ageVerified` | menor bloqueia tudo; `ageVerified=false` bloqueia marketing quando a casa liga `requireAgeVerified`. |
| `recipient.selfExcluded` / `riskLocked` | bloqueiam **todas** as categorias, inclusive `service` (G-2). |
| `fallbackText` | obrigatório quando `message.kind = "template"` e a casa tem contas que não são Cloud API (simulado, plugin). A API renderiza o template com as variáveis. |
| `accountId` | só para forçar o número (atendente respondendo pelo próprio número). |
| `expiresAt` | depósito pendente: 30 min; campanhas: fim do dia. |

**A janela de atendimento de 24h não vem da API** (G-2): o gateway usa a última mensagem do jogador que ele mesmo recebeu, **naquele número** (W-3). A janela da Meta é da conversa com o número: escrever para o número A não libera `service` pelo número B, nem da mesma casa, nem de outra casa do dono. Mensagem antiga entregue fora de ordem não encurta a janela (vale o maior horário).

### Regras aplicadas pelo gateway (não desligáveis)

1. Menor, autoexclusão, trava de risco → bloqueia sempre.
2. `service`: só dentro de 24h da última mensagem do jogador **para o número que vai responder**.
   - **Resposta pura** (sem `campaignId`, sem `journeyRunId` e sem template): isenta de silêncio, de limite diário e da pausa da casa; opt-out bloqueia, a menos que o jogador tenha escrito depois dele.
   - **`service` com campanha** (`campaignId`, `journeyRunId` ou `message.kind = "template"`, W-2): além da janela, segue o opt-out (qualquer um), a pausa da casa, o horário de silêncio e o limite diário por pessoa e por número, como marketing.
   - Menor, autoexclusão e trava de risco nunca têm isenção.
3. `marketing`/`utility`: opt-out (API **ou** cache) → bloqueia; sem opt-in → bloqueia; idade não confirmada (se exigida) → bloqueia; casa pausada → bloqueia.
4. Horário de silêncio no fuso do jogador (padrão 22h–8h; ajustável só entre início 19–23h e fim 6–10h) → **adia** até o fim do silêncio (ou descarta, se a casa escolher).
5. Limite por pessoa por dia **somando as casas do mesmo dono** (padrão 2, máximo 5). Como o contador é do dono, o teto também é: vale o **menor** `dailyCapPerPerson` entre as casas do dono (W-7). Só a resposta pura de `service` não conta.
6. Número: o pedido explícito, depois o do atendente, depois o que já conversa com a pessoa ("sticky"), senão o de mais capacidade livre. **Número restringido/banido não é trocado por outro**: o pedido é bloqueado e o marketing da casa é pausado até um humano retomar — mesmo que o dono depois **desligue ou remova** esse número (o bloqueio dura os 90 dias do sticky).
7. Número **desligado (`enabled:false`) ou removido pelo dono quando estava saudável** (W-5): deixa de prender a conversa; o próximo envio sai por outro número conectado da casa, o sticky passa para ele e o gateway publica `conversation.transferred`. A janela de 24h **não** é transferida (a pessoa não escreveu para o número novo): resposta pura de `service` pelo número novo só depois que ela escrever para ele.
8. Pedido de saída por palavra (`MANDATORY_OPT_OUT_KEYWORDS` + extras da casa): a mensagem inteira, ou frase de até 3 palavras que contenha a palavra. "TD" e "ALTO" só valem como mensagem inteira ("td bem?" e "som alto" não são saída, W-6). Em chinês/coreano, "退订", "取消订阅" e "수신거부" valem dentro de mensagens de até 30 caracteres; as demais palavras não latinas, até 10.

## 4. Comandos (`wa-control`)

| `type` | Quando a API envia |
|---|---|
| `account.upsert` | criou/editou/ativou/desativou um número. Credenciais **criptografadas** (seção 7). Contas de plugin são criadas com `enabled: false` e só conectam com `riskAcceptance`. |
| `account.remove` | apagou o número. |
| `account.connect` / `account.logout` | botões do painel (QR: gerar novo QR / desconectar e apagar sessão). |
| `brand.policy` | mudou a política da casa. Campos aceitos: `quietStartHour` (19–23), `quietEndHour` (6–10), `quietHoursAction`, `dailyCapPerPerson` (1–5), `extraOptOutKeywords`, `extraOptInKeywords`, `requireAgeVerified`. Qualquer outro campo é **rejeitado** (o job falha). Valide na API com o mesmo `brandPolicyPatchSchema`. |
| `brand.pause` / `brand.resume` | botão "Pausar tudo" (marketing e utility param; atendimento continua). |
| `contact.optout` / `contact.optin` | opt-out/opt-in vindo de outro canal (painel, casa, e-mail). `optin` só depois de **novo consentimento registrado**. |
| `templates.sync` | botão "sincronizar modelos" de uma conta Cloud. |

Ao subir (e uma vez por dia), a API reenvia `account.upsert` de todas as contas ativas e `brand.policy` de todas as casas — o Redis do gateway é descartável.

## 5. Eventos (`wa-events`) e o que a API faz

| `type` | A API deve |
|---|---|
| `message.status` | atualizar `wa_messages.status` (`accepted` → `sent` → `delivered` → `read`, ou `failed`/`blocked`/`deferred`/`expired`). `blocked` traz `reason` (lista em `BLOCK_REASONS`). Alimenta o relatório campanha → dinheiro. Status fora de ordem: nunca regredir (`read` vence `delivered`). |
| `message.inbound` | criar/atualizar a conversa, guardar a mensagem, marcar `lastInboundAt` na conversa, ligar ao jogador pelo celular (hash), mostrar na caixa de entrada e na ficha. `replyToRequestId` liga a resposta à campanha. Se `isOptOut`, mostrar a etiqueta "pediu para sair" para o atendente conferir (G-9). |
| `contact.opt_out` | **gravar no Postgres** (`wa_opt_outs`) com `keyword` e origem; desligar `marketing_consent.whatsapp`; vale para **todas as casas do dono**; registrar na auditoria e na linha do tempo. |
| `contact.opt_in_request` | só registrar o pedido; o atendente/régua confirma o consentimento e então a API manda `contact.optin`. |
| `account.status` | atualizar o estado do número (`connected`, `qr_required`, `restricted`, `banned`…). |
| `account.health` | gravar o retrato diário (a cada 60 s) para o painel de saúde. |
| `account.qr` | guardar o QR **só em memória/Redis com expiração** e entregar pelo WebSocket **apenas a usuários com `settings.manage`** da casa. Nunca em log, nunca no Postgres. |
| `brand.marketing_paused` / `brand.marketing_resumed` | mostrar o aviso no painel e alertar o dono. |
| `templates.synced` | atualizar `wa_templates`. |
| `conversation.transferred` | (W-5; **ainda não está no `GatewayEvent` de `@crm/shared`** — pedido à API) `fromAccountId`, `toAccountId`, `reason` (`disabled`/`removed`), `requestId`, `playerId`, sem celular. Atualizar `wa_conversations.account_id` para o número novo e registrar na linha do tempo/auditoria. Hoje a API registra o `eventId` e ignora o tipo. |

## 6. Tabelas que a API precisa (todas com `tenant_id` + `brand_id` e RLS)

| Tabela | Campos principais |
|---|---|
| `wa_accounts` | id, provider (`cloud`/`simulated`/`plugin:qr`), label, phone_number, enabled, daily_limit, agent_ids, cloud_phone_number_id, cloud_waba_id, cloud_access_token_enc, cloud_app_secret_enc, api_version, status, quality, messaging_tier, last_error, risk_accepted_by, risk_accepted_at, risk_terms_version |
| `wa_templates` | account_id, name, language, status, category, components (jsonb), synced_at |
| `wa_conversations` | player_id, phone_hash, account_id, assignee_id, last_inbound_at, last_outbound_at, unread_count, status |
| `wa_messages` | request_id (único), conversation_id, direction, category, template_name, body_enc (texto criptografado), provider_message_id, status, block_reason, error_code, campaign_id, journey_run_id, created_at, status_at |
| `wa_opt_outs` | tenant_id, phone_hash, opted_out_at, source (`whatsapp`/`painel`/`casa`), keyword, cleared_at, cleared_by_consent_id — **fonte da verdade do opt-out** |
| `wa_account_health_daily` | account_id, date, sent, delivered, read, failed, replies, quality |
| `wa_events_inbox` | event_id (único), type, received_at — deduplicação |
| `brand_wa_policy` | (ou dentro de `brands.settings`) os campos do `brand.policy` |

## 7. Criptografia (G-4)

Gateway e API usam **a mesma** derivação e formato:
- chave = `HKDF-SHA256(APP_ENCRYPTION_KEY, salt vazio, info "crm:enc:v1", 32 bytes)`
- formato = `v1.<iv b64url>.<tag b64url>.<ciphertext b64url>` (AES-256-GCM)

A API grava `cloud.accessTokenEnc` e `cloud.appSecretEnc` com o próprio `CryptoService.encrypt` e manda assim no `account.upsert`; o gateway decifra. O gateway deriva outra chave (`"crm:wa-person:v1"`) para as chaves de pessoa — a API não precisa dela.

## 8. Webhook da Meta

- Cadastrar no app da Meta: URL `https://DOMINIO/wa/webhooks/meta`, token `META_VERIFY_TOKEN` (gerado pelo instalador), campos `messages`, `account_update`, `phone_number_quality_update`.
- `META_APP_SECRET` no `.env` (ou `appSecretEnc` por conta). **Sem segredo o webhook recusa tudo.**
- **Cada segredo só autoriza as contas do próprio app** (W-1): `appSecretEnc` vale só para as contas que usam esse mesmo segredo; o `META_APP_SECRET` global vale só para contas Cloud **sem** `appSecretEnc`. Se o corpo citar um `phone_number_id`, WABA ou número de exibição de uma conta que o segredo que assinou não autoriza, o webhook responde **401 e não aplica nada** (nem as outras entradas do mesmo corpo). Assim um dono não forja opt-out, pausa, mensagens ou status para as contas de outro dono. `phone_number_id` que não é de nenhuma conta continua sendo ignorado com 200.
- Status só é aceito vindo da conta que enviou a mensagem; status que chega antes do mapeamento não é marcado como visto (W-9).
- O proxy só publica esse caminho do gateway; o gateway confere `X-Hub-Signature-256` no corpo bruto antes de ler o JSON, responde 200 na hora e processa numa fila interna; deduplica status e mensagens por 7 dias (G-8).

## 9. Plugins (protocolo v1)

Plugins são **programas separados** (outro contêiner, outra licença), registrados no gateway por `WA_PLUGINS=qr` + `WA_PLUGIN_QR_URL` + `WA_PLUGIN_QR_SECRET`.

| Chamada | Corpo | Resposta |
|---|---|---|
| gateway → `GET /v1/manifest` | — | `{ name, version, protocol: 1, license, requiresRiskAcceptance, supportsTemplates }` |
| gateway → `POST /v1/accounts/:id/connect` | `{ account: {id, tenantId, brandId, label, phoneNumber}, riskAcceptance }` | `200` ou `403 risk_acceptance_required` |
| gateway → `POST /v1/accounts/:id/disconnect` · `/logout` | `{}` | `200` (`logout` apaga a sessão) |
| gateway → `POST /v1/accounts/:id/messages` | `{ requestId, to, text? , media? }` | `{ providerMessageId }` ou erro `{ error: { code, message, retryable, accountEffect? } }` |
| plugin → gateway `POST /plugins/:nome/events` | `{ events: [...] }` (`status`, `inbound`, `account`, `qr`) | `200` |

Autenticação nos dois sentidos: `X-Timestamp` + `X-Signature = sha256=HMAC(segredo, "ts.corpo")`, janela de ±5 min. Só na rede interna; nenhuma porta publicada. O plugin de QR (`plugins/whatsapp-qr`) é GPL-3.0, desligado por padrão e sem nenhuma função de evasão de banimento (ver `NOTICE.md`).

## 10. Teste grátis

Com `TRIAL_MODE=1` o gateway só registra o provedor **simulado**: a instância do vendedor nunca dispara WhatsApp de verdade. A API deve oferecer só contas `simulated` para tenants de teste.

## 11. Variáveis do gateway

`REDIS_URL`, `APP_ENCRYPTION_KEY`, `GATEWAY_PORT` (4100), `META_APP_ID` (opcional; ID público para upload resumível da amostra de imagem de modelo BM; sem ele, o upload é recusado), `META_APP_SECRET`, `META_VERIFY_TOKEN`, `GATEWAY_INTERNAL_TOKEN` (≥32), `WA_ENABLE_SIMULATED`, `DEMO_MODE`, `TRIAL_MODE`, `WA_PLUGINS`, `WA_PLUGIN_<NOME>_URL`, `WA_PLUGIN_<NOME>_SECRET`.

## 12. Checklist do A1 (fase2-a1-whatsapp.md §4)

| # | Item | Onde |
|---|---|---|
| 1 | verify token em tempo constante, só devolve o challenge | `http.ts` (`safeEqual`) |
| 2 | assinatura no corpo bruto antes do parse; sem segredo recusa; limite de corpo; 200 rápido + fila; dedup | `http.ts`, `queues.ts` (`wa-provider-in`), `gateway.ts` (`markSeen`) |
| 3 | sem celular/texto/corpo em log | `http.ts`, `queues.ts`, `gateway.ts` (testado em `http.test.ts`) |
| 4 | número restrito não redistribui nem troca o sticky | `router.ts`, `gateway.ts` (testado) |
| 5 | distribuição só por capacidade e atendente | `router.ts` |
| 6 | plugin sem aceite: não conecta nem envia | `gateway.ts`, `router.ts`, plugin `server.mjs` (testado) |
| 7 | libera reservas quando o envio falha antes de sair | `gateway.ts` (`release*`) |
| 8 | testes de tabela G-1/G-2/G-3 | `policy.test.ts` |
| 9 | plugin com pacote, contêiner e licença próprios; núcleo sem libsignal | `plugins/whatsapp-qr` (`pnpm why libsignal -r` vazio) |
| 10 | plugin só na rede interna, HMAC | compose (sem `ports`), `signature.mjs` |
| 11 | sessão criptografada com chave própria, apagada no logout | `auth-state.mjs` (testado) |
| 12 | QR fora de log, expira em 60 s, só para `settings.manage` | plugin + gateway; **a API precisa aplicar a permissão (seção 5)** |
| 13 | nada de rodízio, troca automática, aquecimento, variação de texto, atrasos aleatórios | plugin `server.mjs`/`baileys.mjs`, `router.ts` |
