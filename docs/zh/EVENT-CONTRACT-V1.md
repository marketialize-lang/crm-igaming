# 事件接口规范 v1 —— 平台技术对接指南

本文说明你们的平台如何把数据推送到 CRM。
上线只需要做**两件事**：推送**注册**（带手机号）和**充值**。其他事件能让系统更好用，但都是可选的。

> PHP、Node.js、Python、Java、Go 的现成示例代码：[`docs/exemplos/`](../exemplos/)。

> 事件类型名（`cadastro`、`deposito` 等）和枚举值（`esporte`、`recusado` 等）是接口格式的一部分，**保持葡萄牙语原样**，请不要翻译。

---

## 1. 一句话说明

会员在平台上发生任何动作（注册、充值、提款……），就向 CRM 发一个带签名的 `POST`。CRM 负责存储、计算会员热度、在看板上移动卡片并触发自动化流程。

## 2. 获取密钥

在 CRM 后台：**接口对接 → API密钥 → 新建密钥**。你会拿到：

| 项目 | 示例 | 用途 |
|---|---|---|
| **事件推送地址** | `https://crm.yourbrand.com/api/v1/events` | 事件发到这里 |
| **公钥** | `brk_live_8fK2...` | 放在请求头 `X-Brand-Key`，用于识别站点 |
| **签名密钥** | `Zq9...` | 用来签名。**只显示一次。** 请放在服务端的密钥管理里，绝对不要放到前端或 App 里 |

可以生成多个密钥（每个系统或环境一个），随时可以吊销。

## 3. 请求格式

```
POST /api/v1/events
Content-Type: application/json
X-Brand-Key: brk_live_8fK2...
X-Timestamp: 1795025000
X-Signature: sha256=3b1f...e9
```

- **请求体**：单个事件，或批量 `{"events": [ ... ]}`，**每批最多 500 个**。
- **`X-Timestamp`**：当前 Unix 时间戳（秒）。与 CRM 服务器时间相差超过 **5 分钟** 会被拒绝（防重放）。请保持服务器时间同步（NTP）。
- **`X-Signature`**：`sha256=` + HMAC-SHA256 的十六进制结果，以**签名密钥**为 key，对下面的字符串签名：

```
<X-Timestamp> + "." + <原样发送的请求体>
```

注意：签名的必须是**实际发送的原始字节**。签完名后如果重新序列化 JSON（空格或字段顺序变了），签名就对不上。

## 4. 响应格式

返回 `202 Accepted`，并逐条给出结果：

```json
{
  "results": [
    { "event_id": "reg-88213", "status": "accepted" },
    { "event_id": "dep-551902", "status": "duplicate" },
    { "event_id": "x-1", "status": "rejected", "reason": "amount: valor deve ser string decimal" }
  ]
}
```

| 状态 | 含义 | 怎么处理 |
|---|---|---|
| `accepted` | 已接收并进入队列 | 无需处理 |
| `duplicate` | 这个 `event_id` 之前已收到 | 无需处理（重发是安全的） |
| `rejected` | 事件格式不合法 | 修正后再发；原样重发没有用 |

**什么时候重试**：只在 `5xx`、`429`（请求过多，请遵守 `Retry-After` 头）或网络异常时重试，采用指数退避（1 秒、2 秒、4 秒……）。`400`/`401`/`403` 不要重试，说明请求体、密钥或签名有问题。

默认限流：每个密钥每秒 100 次请求。量大请用批量推送。

## 5. 所有事件的公共字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `event_id` | ✅ | 平台侧**事件**的唯一 ID（最长 128 字符），用于去重：同一个 `event_id` 重发不会重复计算。也用于和 Meta 像素去重 |
| `type` | ✅ | 事件类型（见下表） |
| `occurred_at` | ✅ | 事件在平台上的**发生时间**，ISO 8601，**必须带时区**：`2026-11-18T14:05:00-03:00` |
| `player_id` | ✅ | 会员在平台上的 ID（站点内唯一） |
| `schema_version` | — | 固定为 `1`（默认） |
| `extra` | — | 自由对象：CRM 只存储，不解析 |

**格式要求**
- **金额一律用十进制字符串** + 币种：`"amount": "150.00", "currency": "BRL"`。不要用浮点数（`150.0`），也不要用整数分（如果平台按"分"存储，请在后台 **接口对接 → 字段映射** 里配置换算）。
- **币种**：ISO 4217 代码（`BRL`、`USD`、`INR`、`PHP`、`MXN`、`IDR`、`VND`……）或大写的加密币代码（`USDT`）。
- **手机号**：国际 E.164 格式（`+5511999998888`）。不带 `+` 时，CRM 会按站点所在国家补全区号。
- **国家**：ISO 3166 两位代码（`BR`、`PH`、`IN`、`US`……）。
- 不认识的字段**不会**导致事件被拒，会放进 `extra` 保存。

## 6. 事件类型

### 必须对接

#### `cadastro`（注册）
会员注册时推送。以下字段都可选，但**没有 `phone` 就无法发 WhatsApp**，没有 `ref_id` 会员就不会归属到主播。

| 字段 | 说明 |
|---|---|
| `name`、`phone`、`email` | 联系方式 |
| `country`、`language`、`currency` | 会员的国家、语言（`pt`、`en`、`zh`……）和币种 |
| `ref_id` | 带来该会员的**主播 / 推广链接 ID** |
| `coupon` | 注册时使用的邀请码/优惠码 |
| `utm_source`、`utm_medium`、`utm_campaign`、`utm_content`、`utm_term` | 流量渠道 |
| `ad_id`、`adset_id`、`campaign_id` | 广告 ID（Meta 等） |
| `fbp`、`fbc`、`fbclid` | Meta 标识（`_fbp`/`_fbc` cookie 和 URL 参数），让像素识别点击广告的人 |
| `ip`、`user_agent`、`device_id` | 用于风控（一人多号、同设备多账号） |
| `document_hash` | 证件号的**哈希值**（SHA-256），切勿传明文 |
| `birth_year` | 出生年份（未成年人永远不会收到消息） |
| `marketing_consent` | `{ "whatsapp": true, "email": false, "sms": false }` —— 是否同意接收消息 |

#### `deposito`（充值）
**到账**的充值。

| 字段 | 必填 | 说明 |
|---|---|---|
| `transaction_id` | ✅ | 订单号 |
| `amount`、`currency` | ✅ | 金额和币种 |
| `method` | — | `pix`、`upi`、`card`、`bank_transfer`、`ewallet`、`crypto`…… |
| `gateway` | — | 哪个支付通道处理的 |
| `bonus_id` | — | 如果带了彩金 |
| `is_first` | — | 是否首充，`true` 表示首充（CRM 也会自行计算） |

### 建议对接（解锁重要功能）

| 事件 | 必填字段 | 可选字段 | 用途 |
|---|---|---|---|
| `deposito_iniciado`（发起充值） | `transaction_id`、`amount`、`currency` | `method`、`gateway` | 会员已生成支付订单（PIX/二维码等）但还没付 → 自动召回待支付订单 |
| `autoexclusao`（自我排除） | `active`（true/false） | `until`、`scope` | 会员申请暂停 → **永远不会**收到消息，系统强制执行 |
| `resumo_apostas`（每日投注汇总） | `date`（站点时区的 YYYY-MM-DD）、`bets_count`、`stake`、`payout`、`currency` | `bonus_stake`、`valid_stake`（有效投注）、`by_category`、`by_game`（v1.1） | 每个会员每天一条。用于计算会员输赢（GGR）、游戏偏好和按输赢分成的佣金 |

`by_category` 是数组：`[{ "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 }]`。分类：`esporte`（体育）、`cassino`（娱乐场）、`crash`、`ao_vivo`（真人）、`outro`（其他）。同一天的汇总重发会**覆盖**上一条（方便修正）。

**v1.1（向下兼容）— `by_game`**（最多 500 行）：`[{ "game_id": "pg-fortune-tiger", "provider": "pgsoft", "stake": "120.00", "payout": "95.00", "bets_count": 18, "bonus_stake": "10.00" }]`。用于**真实利润**（按服务商/游戏计算版税）。`provider` 是游戏厂商；CAIYUAN 创始人自己的游戏请用 `caiyuan-originals`（版税为 0）。不发送 `by_game` 时，当天版税按租户默认费率计算。不发送的站点照常工作。

### 可选

| 事件 | 必填字段 | 可选字段 |
|---|---|---|
| `atualizacao_jogador`（会员资料更新） | — | `cadastro` 的任意字段（覆盖原值） |
| `deposito_falhou`（充值失败） | `transaction_id`、`reason`（`recusado` 被拒、`expirado` 超时、`cancelado` 取消、`outro` 其他） | `amount`、`currency`、`method`、`gateway`、`detail` |
| `saque_solicitado`（申请出款） | `transaction_id`、`amount`、`currency` | `method` |
| `saque_pago`（出款成功） | `transaction_id` | `amount`、`currency` |
| `saque_recusado`（出款拒绝） | `transaction_id` | `reason` |
| `saque_cancelado`（会员自行取消出款） | `transaction_id` | `reason` |
| `bonus_concedido`（发放彩金） | `bonus_grant_id`、`amount`、`currency` | `bonus_id`、`bonus_type` |
| `bonus_cumprido`（流水完成） | `bonus_grant_id` | `converted_amount` |
| `bonus_cancelado`（彩金取消） | `bonus_grant_id` | `reason` |
| `aposta`（单笔投注） | `bet_id`、`stake`、`currency`、`category` | `payout`、`game_id`、`provider`（v1.1） |
| `login`（登录） | — | `ip`、`device_id`、`user_agent` |
| `kyc`（实名认证） | `status`（`pendente` 待审、`aprovado` 通过、`rejeitado` 拒绝） | — |
| `chargeback`（拒付） | `transaction_id`、`amount`、`currency` | `reason` |
| `ticket_aberto`（客服工单创建） | `ticket_id` | `subject` |
| `ticket_resolvido`（客服工单解决） | `ticket_id` | — |
| `saldo_canal`（通道余额） | `channel`, `balance`, `currency` | —（无 `player_id`） |

> **`saldo_canal`（可选，提款流动性雷达）：** 站点某个支付通道的当前余额，例如 `{ "event_id": "sc-001", "type": "saldo_canal", "occurred_at": "2026-03-04T10:00:00-03:00", "channel": "pix", "balance": "15230.50", "currency": "BRL" }`。`channel` 为面板中登记的通道名称或其方式/通道之一。它不是会员事件（无需 `player_id`，也不计入会员数量限制）。不发送时，面板按「最近填写的余额 + 已登记充值 − 已付提款」估算余额。详见 [`WITHDRAWAL-RADAR.md`](WITHDRAWAL-RADAR.md)。

## 7. 完整示例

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

## 8. CRM 自动处理的规则（你们不用操心）

**去重**
- 同一站点内相同的 `event_id` → 返回 `duplicate`，不会重复入账。放心重发。
- 相同 `transaction_id`、不同 `event_id` → 视为**更正**（以最新的 `occurred_at` 为准）。

**乱序与延迟**
- CRM 按 `occurred_at` 排序，不按到达顺序。
- 充值比注册先到？会先建一个"资料不全"的会员，注册事件到了再补全。
- 迟到的 `deposito_iniciado` 不会把已到账的 `deposito` 改回去。
- `occurred_at` **比现在晚 10 分钟以上**的事件会被拒绝（服务器时间不对）。
- **超过 90 天**的事件作为历史数据接收，不触发消息、不回传像素。导入历史数据就用这个。
- 自动消息和像素回传只对延迟 **2 小时**以内的事件生效（可配置），避免三天后还给会员发"您的订单待支付"。

## 9. 导入历史数据

1. 单独生成一个导入专用的密钥。
2. 先推送全部 `cadastro`，再推送 `deposito`（以及其他事件），每批 500 个，按时间排序。
3. 超过 90 天的事件作为历史保存，不触发任何动作；近期事件会正常更新热度。
4. 在 **接口对接 → 事件日志** 查看进度。

## 10. 上线前检查清单

- [ ] 签名密钥只放在服务端（环境变量或密钥管理），绝不出现在前端代码里
- [ ] 服务器时间已同步（NTP）
- [ ] `event_id` 唯一且稳定（同一个事件重发时 `event_id` 不变）
- [ ] 金额用十进制字符串 + 币种；手机号带 `+` 和国家区号
- [ ] `occurred_at` 带时区
- [ ] 只在 `5xx`/`429`/网络异常时重试，并做退避
- [ ] 已在 **接口对接 → 测试连接** 测试通过，并在 **事件日志** 中核对
