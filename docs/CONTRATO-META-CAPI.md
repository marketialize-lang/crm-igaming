# Contrato Meta CAPI — API ↔ serviço `meta-capi` (Fase 3 §7)

> Fonte da verdade dos formatos: `apps/meta-capi/src/contract.ts` (zod), exportado em `@crm/meta-capi/contract`. Este documento explica o que a **API** precisa fazer. Pedido ao diretor: mover `contract.ts` para `@crm/shared` (como foi feito com o do WhatsApp) quando a API começar a usar.

## 1. Visão geral

```
Painel ──► API (Postgres = fonte da verdade: config do Pixel + log)
             │  fila capi-control  (config do Pixel por casa)        ▲ fila capi-events (log por evento Meta)
             │  fila capi-send     (1 job por cadastro/depósito)      │
             ▼                                                        │
          meta-capi (supressão, mapeamento, hash, dedup, lote, retentativa) ──► graph.facebook.com/{v}/{pixel}/events
                                                                          └─► provedor simulado (demo / teste grátis)
```

- Mesmo Redis e mesmo **prefixo BullMQ padrão (`bull`)** nas duas pontas. Porta interna 4300, sem porta publicada.
- O serviço **não tem banco**. No Redis ficam: cópia da config do Pixel (token só criptografado), deduplicação por evento (8 dias) e contadores de saúde por hora (8 dias). **Perder o Redis não pode causar envio indevido**: a API manda em cada pedido os dados de supressão (idade, autoexclusão, consentimento).
- Privacidade: o serviço nunca registra em log e-mail, celular, IP, nome, token ou payload — só ids, status e motivo.

## 2. Filas

| Fila | Direção | Conteúdo | Id do job |
|---|---|---|---|
| `capi-send` | API → serviço | `CapiSendRequest` | `requestId` (recomendado `${brandId}:${event_id}`; o BullMQ não aceita `:` → use `safeJobId`) |
| `capi-control` | API → serviço | `CapiControlCommand` | livre |
| `capi-events` | serviço → API | `CapiLogEvent` | `logId` |

Retentativa: o serviço cria um **novo job atrasado** (`<requestId>-retry-N`) com `__attempt` e `__firstAttemptAt`; a API não precisa fazer nada.

## 3. O que a API produz

### 3.1 Configuração (`capi-control`)

```jsonc
{ "type": "pixel.upsert", "pixel": {
  "tenantId": "uuid", "brandId": "uuid",
  "enabled": true,
  "provider": "graph",                 // "simulated" só para demo/teste grátis
  "pixelId": "123456789012345",        // só dígitos
  "accessTokenEnc": "v1.iv.tag.ct",    // encryptV1(token, deriveKey(APP_ENCRYPTION_KEY, "crm:enc:v1")) — o mesmo do gateway
  "apiVersion": "v23.0",               // opcional (padrão META_GRAPH_VERSION)
  "testEventCode": "TEST12345",        // opcional
  "modoTeste": false,                  // true = TODO evento sai com test_event_code (homologação)
  "exigirConsentimentoAds": false,     // política (a) da spec; false = política (b) com aceite do dono na auditoria
  "frescorMinutos": 120,               // 1 … 10080 (7 dias)
  "websiteUrl": "https://casa.com/",   // event_source_url quando o evento não traz extra.page_url
  "eventMap": { "cadastro": "CompleteRegistration", "deposito": "Purchase", "ftd": "FTD", "segundoDeposito": "SegundoDeposito" }
}}
{ "type": "pixel.remove", "brandId": "uuid" }
```

A API publica `pixel.upsert` **ao salvar** a tela e **na inicialização** (para todas as casas com Pixel), porque o Redis é só cache. `eventMap.cadastro` aceita `"Lead"`; qualquer item `null` desliga aquele evento.

### 3.2 Pedido de envio (`capi-send`)

A API enfileira **um job por evento do contrato** `cadastro` e `deposito` aceito (não duplicado), só se a casa tem Pixel ligado. Também enfileira quando o usuário aperta **"Enviar evento de teste"** (`teste: true`, evento sintético com `occurredAt = agora`) e no **"Reenviar"** do log (`reenvio: true`, mesmo `event_id`).

```jsonc
{
  "requestId": "<brandId>:<event_id>",
  "tenantId": "uuid", "brandId": "uuid",
  "playerId": "<id interno>",            // vai para o log
  "externalPlayerId": "<player_id da casa>", // base do external_id
  "source": "deposito",                  // ou "cadastro"
  "event": {
    "eventId": "<event_id do contrato>", // = event_id na Meta (dedup com o Pixel do navegador)
    "occurredAt": "ISO", "receivedAt": "ISO (quando o CRM recebeu)",
    "depositSeq": 1,                     // ordem do depósito do jogador (1 = FTD) — obrigatório em depósito
    "amount": "150.00", "currency": "BRL",
    "metaValue": { "amount": "30.00", "currency": "USD" }, // SÓ se a moeda não for ISO 4217 (USDT…): a API converte
    "pageUrl": "https://…"               // extra.page_url, se veio
  },
  "userEnc": "v1.…",                     // RECOMENDADO: JSON de `user` criptografado (não deixa PII em claro no Redis)
  "user": { "email", "phone (E.164)", "country", "name" | "firstName"+"lastName", "ip", "userAgent", "fbp", "fbc", "fbclid", "registeredAt" },
  "flags": { "birthYear": 1990, "isMinor": false, "selfExcluded": false, "consentAds": true /* false = opt-out; null = não informado */ },
  "teste": false, "reenvio": false,
  "createdAt": "ISO"
}
```

Para depósitos, a API manda o `ip`/`userAgent`/`fbp`/`fbc` **mais recentes do jogador** (cadastro/login): sem `userAgent` + URL o evento sai como `action_source = "system_generated"` (a Meta exige `client_user_agent` e `event_source_url` em eventos `website` e recusaria o lote).

### 3.3 O que o serviço faz com o pedido

1. **Supressão** (motivo no log, nada sai): `pixel_desligado`, `menor_de_idade` (`isMinor` ou `ano atual − birthYear ≤ 18`, conservador), `autoexclusao`, `opt_out_ads` (`consentAds = false`), `sem_consentimento_ads` (casa exige e `consentAds ≠ true`), `historico` (> 90 dias de atraso), `evento_atrasado` (> `frescorMinutos` entre `occurredAt` e `receivedAt`), `evento_nao_mapeado`.
2. **Mapeamento**: cadastro → `CompleteRegistration` (ou `Lead`); depósito → `Purchase` (`value` + `currency`) **e** `FTD` no 1º / `SegundoDeposito` no 2º; 3º em diante só `Purchase`.
3. **user_data**: SHA-256 de `em` (minúsculas, sem espaços), `ph` (só dígitos com DDI), `external_id` (`sha256("<brandId>:<player_id da casa>")`), `country`, `fn`/`ln` (NFC, minúsculas neutras de idioma, sem pontuação/dígitos/espaços, **com acentos e qualquer alfabeto**: "Valéry" → `valéry`, "정" → `정`, conforme a Meta; spec fase 3 §7.4). `ph` usa o `normalizePhone` do `@crm/shared`. **Em claro**: `fbp`, `fbc` (montado de `fbclid` como `fb.1.<ms do cadastro>.<fbclid>` se faltar), `client_ip_address`, `client_user_agent`. Nada além disso.
4. **Deduplicação** por `(pixel, evento Meta, event_id)`: o mesmo depósito reenviado gera **1** envio. Reenvio manual só depois de `erro`, nunca depois de `enviado`.
5. **Lote** por casa/pixel (até 1.000 eventos, espera `CAPI_BATCH_LINGER_MS`). Erro de dados num lote → reenvia um a um para isolar o evento ruim (seguro: a Meta deduplica por `event_id`).
6. **Retentativa**: rede/5xx/temporário → 30 s, 60 s, 120 s… (teto 1 h, respeita `Retry-After`) por até **24 h**; limite de chamadas → espera ≥ 5 min; token inválido/sem permissão (190, 10, 2xx) → a cada ≥ 15 min (dá tempo de trocar o token) e marca "último erro" na saúde; **4xx de dados → sem retentativa**. Nunca envia `event_time` com mais de 7 dias (limite da Meta).
7. **Modo teste**: `teste: true` ou `modoTeste` da casa → `test_event_code` no corpo.
8. Graph API: `POST https://graph.facebook.com/{apiVersion}/{pixelId}/events`, token no **corpo** (nunca na URL), host fixo, `pixelId` só dígitos, `redirect: "error"`.

## 4. O que a API consome (`capi-events`)

```jsonc
{ "type": "capi.log", "logId": "<requestId>:<evento>:<tentativa>", "requestId", "tenantId", "brandId", "playerId",
  "sourceEventId": "<event_id>", "source": "deposito", "eventName": "Purchase",   // null se suprimido antes do mapeamento
  "status": "enviado" | "erro" | "suprimido" | "retentando",
  "motivo": "menor_de_idade", "errorCode": "100", "attempts": 1, "teste": false,
  "eventsReceived": 2, "fbtraceId": "…", "metaMessages": [], "at": "ISO" }
```

A API faz **upsert** em `meta_capi_log` pela chave `(brand_id, source_event_id, event_name)` — o status final substitui `retentando`.

## 5. Tabelas (API, Postgres, com `tenant_id` + RLS `tenant_isolation`)

```sql
CREATE TABLE meta_pixel_config (
  brand_id            uuid PRIMARY KEY REFERENCES brands(id) ON DELETE CASCADE,
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  enabled             boolean NOT NULL DEFAULT false,
  provider            text NOT NULL DEFAULT 'graph' CHECK (provider IN ('graph','simulated')),
  pixel_id            text NOT NULL CHECK (pixel_id ~ '^\d{5,20}$'),
  access_token_enc    text,                  -- "v1.iv.tag.ct"; nunca reexibido no painel
  api_version         text,
  test_event_code     text,
  modo_teste          boolean NOT NULL DEFAULT false,
  exigir_consentimento_ads boolean NOT NULL DEFAULT false,
  base_legal_aceite   jsonb,                 -- política (b): texto aceito, usuário, data (também na auditoria)
  frescor_minutos     integer NOT NULL DEFAULT 120 CHECK (frescor_minutos BETWEEN 1 AND 10080),
  website_url         text,
  event_map           jsonb NOT NULL DEFAULT '{"cadastro":"CompleteRegistration","deposito":"Purchase","ftd":"FTD","segundoDeposito":"SegundoDeposito"}',
  updated_by          uuid REFERENCES users(id),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE meta_capi_log (
  id              bigserial PRIMARY KEY,
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  brand_id        uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  player_id       uuid,                     -- id interno
  source_event_id text NOT NULL,            -- event_id do contrato (= event_id na Meta)
  source          text NOT NULL,            -- cadastro | deposito
  event_name      text NOT NULL DEFAULT '-',-- Purchase, FTD… ('-' quando suprimido antes do mapeamento)
  status          text NOT NULL CHECK (status IN ('enviado','erro','suprimido','retentando')),
  motivo          text,
  error_code      text,
  attempts        integer NOT NULL DEFAULT 1,
  teste           boolean NOT NULL DEFAULT false,
  events_received integer,
  fbtrace_id      text,
  meta_messages   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, source_event_id, event_name)
);
CREATE INDEX meta_capi_log_brand_time ON meta_capi_log (brand_id, updated_at DESC);
CREATE INDEX meta_capi_log_status ON meta_capi_log (brand_id, status, updated_at DESC);
```

Tela **Log do Pixel** = `meta_capi_log` (filtros por status/motivo/evento; "Reenviar" = novo `capi-send` com `reenvio: true`). Tela **Saúde** = `GET http://meta-capi:4300/internal/health?brandId=<uuid>` com `Authorization: Bearer CAPI_INTERNAL_TOKEN` → por casa: `h24`/`d7` com `enviado`, `erro`, `retentando`, `suprimido{motivo:n}`, `taxaSucesso` e `ultimoErro`. `GET /health` é o healthcheck do container.

## 6. Variáveis (`.env.example`)

`CAPI_INTERNAL_TOKEN` (≥ 32, gerado pelo `install.sh`), `META_GRAPH_VERSION` (padrão `v23.0`), `CAPI_BATCH_MAX` (≤ 1000), `CAPI_BATCH_LINGER_MS`, `CAPI_CONCURRENCY` (padrão 200), `CAPI_ENABLE_SIMULATED`. Com `DEMO_MODE=1` o simulado liga sozinho; com `TRIAL_MODE=1` **só** o simulado existe (nenhum evento sai para a Meta pela instância do vendedor).

## 7. Aviso fixo na tela

Anúncios de apostas exigem autorização por escrito da Meta e licença no país — responsabilidade do operador. O serviço não contorna nenhuma restrição.
