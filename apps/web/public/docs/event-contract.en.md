# Event Contract v1 — integration guide for the platform developer

This document explains how your betting platform sends data to the CRM.
You only need **two things** to get started: send **registrations** (with a phone number) and **deposits**. Everything else makes the system smarter, but is optional.

> Copy-paste examples in PHP, Node.js, Python, Java and Go: [`docs/exemplos/`](../exemplos/).

> Event type names (`cadastro`, `deposito`, …) and enum values (`esporte`, `recusado`, …) are part of the wire format and are **kept in Portuguese**. Do not translate them in your payloads.

---

## 1. How it works, in one sentence

Every time something happens to a player on your platform (signed up, deposited, withdrew…), you send a signed `POST` to the CRM. The CRM stores it, computes the player's temperature, moves the card on the board and triggers the automations.

## 2. Get your credentials

In the CRM panel: **Integrations → API keys → New key**. You get:

| Item | Example | What it's for |
|---|---|---|
| **Webhook URL** | `https://crm.yourbrand.com/api/v1/events` | Where you send events |
| **Public key** | `brk_live_8fK2...` | Goes in the `X-Brand-Key` header. Identifies the brand |
| **Secret** | `Zq9...` | Used for signing. **Shown only once.** Keep it in your server's secret store — never in a browser or mobile app |

You can create several keys (one per system or environment) and revoke them at any time.

## 3. The request

```
POST /api/v1/events
Content-Type: application/json
X-Brand-Key: brk_live_8fK2...
X-Timestamp: 1795025000
X-Signature: sha256=3b1f...e9
```

- **Body**: a single event, or a batch `{"events": [ ... ]}` with **up to 500** events.
- **`X-Timestamp`**: current Unix time in seconds. If it differs from the CRM clock by more than **5 minutes**, the request is rejected (replay protection). Keep your server clock synced (NTP).
- **`X-Signature`**: `sha256=` + hex-encoded HMAC-SHA256, keyed with the **secret**, over:

```
<X-Timestamp> + "." + <request body exactly as sent>
```

Important: sign **the exact bytes you send**. If you re-serialize the JSON after signing (whitespace or key order changes), the signature won't match.

## 4. The response

`202 Accepted` with a result for each event:

```json
{
  "results": [
    { "event_id": "reg-88213", "status": "accepted" },
    { "event_id": "dep-551902", "status": "duplicate" },
    { "event_id": "x-1", "status": "rejected", "reason": "amount: valor deve ser string decimal" }
  ]
}
```

| Status | Meaning | What to do |
|---|---|---|
| `accepted` | Received and queued | Nothing |
| `duplicate` | This `event_id` was already received | Nothing (retries are safe) |
| `rejected` | Invalid event | Fix the event; resending it unchanged won't help |

**When to retry**: only on `5xx`, `429` (rate limited — honor the `Retry-After` header) or network failure. Use exponential backoff (1s, 2s, 4s…). Do not retry `400`/`401`/`403`: they mean a bad body, key or signature.

Default limit: 100 requests per second per key. For high volume, use batches.

## 5. Fields common to every event

| Field | Required | Description |
|---|---|---|
| `event_id` | ✅ | Unique ID **of the event** on your platform (max 128 chars). It's the deduplication key: resending the same `event_id` is never counted twice. Also used to deduplicate with the Meta Pixel |
| `type` | ✅ | Event type (table below) |
| `occurred_at` | ✅ | **When it happened** on your platform, ISO 8601 **with offset**: `2026-11-18T14:05:00-03:00` |
| `player_id` | ✅ | Player ID on your platform (unique within the brand) |
| `schema_version` | — | Always `1` (default) |
| `extra` | — | Free-form object: stored, not interpreted |

**Format rules**
- **Money is always a decimal string** + currency: `"amount": "150.00", "currency": "BRL"`. Never a floating-point number (`150.0`), never integer cents (if your platform stores cents, set up the conversion in **Integrations → Field mapping**).
- **Currency**: ISO 4217 code (`BRL`, `USD`, `INR`, `PHP`, `MXN`, `IDR`, `VND`…) or an upper-case crypto code (`USDT`).
- **Phone**: international E.164 format (`+5511999998888`). Without `+`, the CRM prefixes the brand's country code.
- **Country**: ISO 3166 two-letter code (`BR`, `PH`, `IN`, `US`…).
- Unknown fields **do not** reject the event: they are kept in `extra`.

## 6. Event types

### Required for the system to work

#### `cadastro` (registration)
When a player creates an account. All fields below are optional, but **no `phone` means no WhatsApp**, and no `ref_id` means the influencer doesn't get credit for the player.

| Field | Description |
|---|---|
| `name`, `phone`, `email` | Contact details |
| `country`, `language`, `currency` | Player country, language (`pt`, `en`, `zh`…) and currency |
| `ref_id` | **Influencer ID / referral link** that brought the player |
| `coupon` | Coupon used at sign-up |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | Traffic source |
| `ad_id`, `adset_id`, `campaign_id` | Ad IDs (Meta and others) |
| `fbp`, `fbc`, `fbclid` | Meta identifiers (`_fbp`/`_fbc` cookies and URL parameter). They let the Pixel match the person who clicked the ad |
| `ip`, `user_agent`, `device_id` | Used for fraud detection (same device on many accounts) |
| `document_hash` | **Hash** (SHA-256) of the ID document — never the document in clear text |
| `birth_year` | Year of birth (minors never receive messages) |
| `marketing_consent` | `{ "whatsapp": true, "email": false, "sms": false }` — permission to be contacted |

#### `deposito` (deposit)
A **confirmed** deposit (funds received).

| Field | Req. | Description |
|---|---|---|
| `transaction_id` | ✅ | Transaction ID |
| `amount`, `currency` | ✅ | Amount and currency |
| `method` | — | `pix`, `upi`, `card`, `bank_transfer`, `ewallet`, `crypto`… |
| `gateway` | — | Which gateway / acquirer processed it |
| `bonus_id` | — | If it came with a bonus |
| `is_first` | — | `true` if it's the first deposit (the CRM also computes this) |

### Recommended (unlock key features)

| Event | Required fields | Optional | What it's for |
|---|---|---|---|
| `deposito_iniciado` (deposit initiated) | `transaction_id`, `amount`, `currency` | `method`, `gateway` | Player created a payment (PIX/QR/voucher) but hasn't paid yet → automatic recovery |
| `autoexclusao` (self-exclusion) | `active` (true/false) | `until`, `scope` | Player asked to take a break → **never** contacted. Always enforced |
| `resumo_apostas` (daily betting summary) | `date` (YYYY-MM-DD in the brand's time zone), `bets_count`, `stake`, `payout`, `currency` | `bonus_stake`, `valid_stake` (有效投注), `by_category`, `by_game` (v1.1) | One per player per day. Unlocks player revenue (GGR), game profile and revenue-share commission |

`by_category` is a list: `[{ "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 }]`. Categories: `esporte` (sports), `cassino` (casino), `crash`, `ao_vivo` (live), `outro` (other). Resending the same day's summary **replaces** the previous one (useful for corrections).

**v1.1 (backwards compatible) - `by_game`** (up to 500 rows): `[{ "game_id": "pg-fortune-tiger", "provider": "pgsoft", "stake": "120.00", "payout": "95.00", "bets_count": 18, "bonus_stake": "10.00" }]`. Feeds **Real profit** (royalty per provider/game). `provider` is the game studio; use `caiyuan-originals` for the CAIYUAN creator's own games (royalty 0). Without `by_game` the day's royalty uses the tenant default rate. Senders that do not include it keep working exactly as before.

### Optional

| Event | Required fields | Optional |
|---|---|---|
| `atualizacao_jogador` (player update) | — | any `cadastro` field (overwrites the value) |
| `deposito_falhou` (deposit failed) | `transaction_id`, `reason` (`recusado` declined, `expirado` expired, `cancelado` cancelled, `outro` other) | `amount`, `currency`, `method`, `gateway`, `detail` |
| `saque_solicitado` (withdrawal requested) | `transaction_id`, `amount`, `currency` | `method` |
| `saque_pago` (withdrawal paid) | `transaction_id` | `amount`, `currency` |
| `saque_recusado` (withdrawal rejected) | `transaction_id` | `reason` |
| `saque_cancelado` (withdrawal cancelled by the player) | `transaction_id` | `reason` |
| `bonus_concedido` (bonus granted) | `bonus_grant_id`, `amount`, `currency` | `bonus_id`, `bonus_type` |
| `bonus_cumprido` (wagering completed) | `bonus_grant_id` | `converted_amount` |
| `bonus_cancelado` (bonus cancelled) | `bonus_grant_id` | `reason` |
| `aposta` (single bet) | `bet_id`, `stake`, `currency`, `category` | `payout`, `game_id`, `provider` (v1.1) |
| `login` | — | `ip`, `device_id`, `user_agent` |
| `kyc` | `status` (`pendente` pending, `aprovado` approved, `rejeitado` rejected) | — |
| `chargeback` | `transaction_id`, `amount`, `currency` | `reason` |
| `ticket_aberto` (support ticket opened) | `ticket_id` | `subject` |
| `ticket_resolvido` (support ticket resolved) | `ticket_id` | — |
| `saldo_canal` (payment channel balance) | `channel`, `balance`, `currency` | — (no `player_id`) |

> **`saldo_canal` (optional, Withdrawal radar):** current balance of one of the brand's payment channels, e.g. `{ "event_id": "sc-001", "type": "saldo_canal", "occurred_at": "2026-03-04T10:00:00-03:00", "channel": "pix", "balance": "15230.50", "currency": "BRL" }`. `channel` is the channel name registered in the panel or one of its methods/gateways. It is not a player event (no `player_id`, and it does not count toward the player limit). Without it the panel estimates the balance: last entered balance + logged top-ups − paid withdrawals. Details: [`WITHDRAWAL-RADAR.md`](WITHDRAWAL-RADAR.md).

## 7. Full example

```json
{
  "events": [
    {
      "event_id": "reg-88213",
      "type": "cadastro",
      "occurred_at": "2026-11-18T14:05:00-03:00",
      "player_id": "u_88213",
      "name": "João Silva",
      "phone": "+5511999998888",
      "country": "BR",
      "currency": "BRL",
      "language": "pt",
      "ref_id": "INF-0042",
      "utm_source": "facebook",
      "utm_campaign": "black-friday",
      "ad_id": "120211234567890",
      "fbp": "fb.1.1795020000.123456789",
      "fbc": "fb.1.1795020000.IwAR...",
      "ip": "177.10.20.30",
      "user_agent": "Mozilla/5.0 ...",
      "marketing_consent": { "whatsapp": true }
    },
    {
      "event_id": "pix-551902",
      "type": "deposito_iniciado",
      "occurred_at": "2026-11-18T14:20:02-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix"
    },
    {
      "event_id": "dep-551902",
      "type": "deposito",
      "occurred_at": "2026-11-18T14:21:13-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix",
      "gateway": "gw_alpha"
    },
    {
      "event_id": "sum-u_88213-2026-11-18",
      "type": "resumo_apostas",
      "occurred_at": "2026-11-19T00:05:00-03:00",
      "player_id": "u_88213",
      "date": "2026-11-18",
      "bets_count": 42,
      "stake": "320.00",
      "payout": "250.00",
      "currency": "BRL",
      "by_category": [
        { "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 },
        { "category": "esporte", "stake": "20.00", "payout": "10.00", "bets_count": 2 }
      ]
    }
  ]
}
```

## 8. Rules the CRM applies (so you don't have to)

**Duplicates**
- Same `event_id` in the same brand → `duplicate`, no effect. Retry freely.
- Same `transaction_id` with a different `event_id` → treated as a **correction** (the latest `occurred_at` wins).

**Ordering and delays**
- The CRM orders by `occurred_at`, not by arrival order.
- Deposit arrived before the registration? The player is created as "incomplete" and filled in when the registration arrives.
- A late `deposito_iniciado` never undoes an already confirmed `deposito`.
- Events with `occurred_at` **more than 10 minutes in the future** are rejected (wrong clock).
- Events **older than 90 days** are accepted as history, but trigger no messages and no Pixel events. Use this to import the past.
- Automated messages and Pixel events only fire for events up to **2 hours** late (configurable), so nobody gets "your deposit is pending" three days later.

## 9. Importing history

1. Create a key just for the import.
2. Send all `cadastro` events first, then `deposito` (and the rest), in batches of 500, sorted by date.
3. Events older than 90 days are stored as history and trigger nothing. Recent ones update the temperature normally.
4. Follow progress in **Integrations → Event log**.

## 10. Go-live checklist

- [ ] The secret lives only on the server (environment variable or vault), never in front-end code
- [ ] Server clock synced (NTP)
- [ ] `event_id` is unique and stable (a resent event keeps the same `event_id`)
- [ ] Amounts as decimal strings + currency; phone with `+` and country code
- [ ] `occurred_at` includes the offset
- [ ] Retry only on `5xx`/`429`/network errors, with backoff
- [ ] Tested in **Integrations → Test connection** and checked in the **Event log**
