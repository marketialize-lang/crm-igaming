# Contrato de ações de saída v1 / Outbound actions contract v1 / 出站动作合同 v1

Ação disponível: `conceder_rodadas_gratis` (rodadas grátis em jogo cadastrado em Configurações > Custos).

---

## Português

O CAIYUAN faz `POST` na URL configurada por casa (`PUT /brands/:brandId/actions-endpoint`, só https; o segredo `whsec_...` aparece uma única vez ao criar ou girar). A casa credita as rodadas na conta do jogador.

**Assinatura (igual ao contrato de eventos):** `x-signature = "sha256=" + HMAC_SHA256(segredo, "<x-timestamp>.<corpo cru>")`. Cabeçalhos: `x-timestamp` (segundos), `x-signature`, `x-idempotency-key`, `x-action`. Recuse timestamp com mais de 5 minutos de diferença.

**Corpo (valores monetários em string):**
```json
{ "action": "conceder_rodadas_gratis", "action_id": "uuid", "idempotency_key": "frs:<bonus>:<jogador>:<mensagem>",
  "occurred_at": "2026-11-24T10:00:00.000Z", "brand_id": "uuid", "player": { "external_id": "P123" },
  "free_rounds": { "game_id": "cy-koi", "provider": "caiyuan-originals", "rounds": 20, "value_per_round": "0.5",
                   "currency": "BRL", "bonus_id": "uuid", "bonus_name": "20 rodadas", "expires_at": null } }
```
**Resposta:** `2xx` = concedido (ou já concedido). `4xx` (exceto 408/429) = rejeitado, não repete (reenvio manual no painel). `5xx`, 408, 429 ou falha de rede = nova tentativa com espera de 1, 2, 4, 8, 16, 32 e 64 minutos (teto 6 h), no máximo 8 tentativas.

**Idempotência:** toda tentativa da mesma ação leva o mesmo `x-idempotency-key`; a casa deve conceder uma única vez por chave e responder `2xx` nos repetidos.

**Custo esperado** (mostrado no painel): `rodadas × valor × RTP + rodadas × valor × taxa_do_provedor` (taxa = 0 em jogos do criador).

## English

CAIYUAN `POST`s to the per-brand URL (`PUT /brands/:brandId/actions-endpoint`, https only; the `whsec_...` secret is shown once on create/rotate). The brand credits the rounds to the player.

**Signature (same as the events contract):** `x-signature = "sha256=" + HMAC_SHA256(secret, "<x-timestamp>.<raw body>")`. Headers: `x-timestamp` (seconds), `x-signature`, `x-idempotency-key`, `x-action`. Reject timestamps more than 5 minutes off.

**Body:** see the JSON above (money as strings).

**Response:** `2xx` = granted (or already granted). `4xx` (except 408/429) = rejected, not retried (manual resend in the panel). `5xx`, 408, 429 or network failure = retried after 1, 2, 4, 8, 16, 32 and 64 minutes (cap 6 h), at most 8 attempts.

**Idempotency:** every attempt of an action carries the same `x-idempotency-key`; grant once per key and answer `2xx` on repeats.

**Expected cost:** `rounds × value × RTP + rounds × value × provider_fee` (fee = 0 for creator games).

## 中文

CAIYUAN 向每个站点配置的 URL 发送 `POST`（仅 https；`whsec_...` 密钥只在创建或轮换时显示一次）。站点负责把轮次记入玩家账户。

**签名（与事件合同一致）：** `x-signature = "sha256=" + HMAC_SHA256(密钥, "<x-timestamp>.<原始请求体>")`。请求头：`x-timestamp`（秒）、`x-signature`、`x-idempotency-key`、`x-action`。时间戳偏差超过 5 分钟请拒绝。

**请求体：** 见上方 JSON（金额为字符串）。

**响应：** `2xx` = 已发放（或已发放过）。`4xx`（408/429 除外）= 拒绝，不再重试（可在面板手动重发）。`5xx`、408、429 或网络故障 = 按 1、2、4、8、16、32、64 分钟退避重试（上限 6 小时），最多 8 次。

**幂等：** 同一动作的每次尝试携带相同的 `x-idempotency-key`；每个键只发放一次，重复请求返回 `2xx`。

**预期成本：** `轮数 × 金额 × RTP + 轮数 × 金额 × 供应商费用`（创作者游戏费用为 0）。

## Entrega: reserva e duplicidade (V1.5)
A linha é reservada (`status = enviando`, lease de 2 min) na mesma transação que a seleciona, então dois processos não entregam a mesma ação ao mesmo tempo. Se um processo cair no meio do envio, o lease vence e a ação é entregue de novo: **a plataforma da casa deve deduplicar por `x-idempotency-key`** (entrega pelo menos uma vez). O destino é resolvido uma vez e validado; redirects não são seguidos (3xx conta como falha).
