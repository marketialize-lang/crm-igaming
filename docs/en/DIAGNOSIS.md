# Free diagnosis (`pnpm diagnostico`)

Runs **on the operator's own server**, over a 30-90 day export or over the CAIYUAN database itself, and produces an HTML report (plus PDF if Chromium/Chrome is installed) in **pt-BR, en and zh-CN**. **Nothing leaves the server**: the code uses no network.

```bash
pnpm diagnostico --in ./my-export --lang all --out ./report         # file export
pnpm diagnostico --db --tenant <uuid> --days 60                     # CAIYUAN database (read-only)
pnpm diagnostico --in ./my-export --check                           # only validate layout and personal data
pnpm diagnostico --in docs/exemplos/diagnostico                     # sample export (made by the simulator)
```

Options: `--lang pt|en|zh|all`, `--pdf`, `--currency`, `--migrate 10,25,50` (% moved to royalty-free games), `--sla 24`, `--pilot-days 30`, `--holdout 10`, `--fee 15`.

## Personal data is rejected
The export is **pseudonymized**: `player_id` is a hash/UUID, never a phone, e-mail, name or document. If any file has a phone, e-mail, name, tax-ID/document, address or IP column, or a cell that looks like an e-mail, phone or tax ID, the command **refuses** (exit code 2), lists the problem in 3 languages and **writes nothing**.

## Layout (UTF-8 CSV with header; `,` `;` or tab; or one JSON file with the same keys)
| File | Columns (required in **bold**) |
|---|---|
| `players.csv` | **player_id**, registered_at, country, source |
| `deposits.csv` (required) | **player_id**, **at**, **amount**, currency, status (`confirmado`\|`pendente`\|`falhou`; English synonyms accepted), method |
| `withdrawals.csv` | **player_id**, **requested_at**, **amount**, status (`solicitado`\|`pago`\|`recusado`\|`cancelado`), paid_at, method |
| `bonuses.csv` | **player_id**, **at**, **amount**, kind, campaign |
| `bets.csv` (per game/provider) | **game_id**, **stake**, **payout**, player_id, date, provider, bets_count |
| `costs.csv` | **type**, **key**, **value** |

ISO 8601 dates; decimal point; one currency. `costs.csv` accepts `royalty_pct` (key = provider), `creator_provider` (key = royalty-free provider), `payment_fee_pct` and `tax_pct` (key `*`), `channel_balance` (key = method/channel, value = balance), `sla_hours` and `license_cost_month` (key `*`). Without `bets.csv` or `costs.csv` the report skips the sections that need them and says so.

## What the report computes
1. **Money at risk**: average ticket × expected deposits in 30 days × risk factor (0 on the player's rhythm, 1 at 3× the interval), capped at what the player deposited in the period; whales = top 5%.
2. **Bonus that probably went to would-deposit-anyway players**: the next deposit fell within 1.25× the player's own previous rhythm. **An indication, not proof: proof needs a holdout.**
3. **Money-losing players**: GGR − bonus − royalty − fees − tax per player.
4. **Royalty** by provider and the gain if X% of GGR moves to royalty-free games.
5. **Withdrawal liquidity**: daily average and peak, pending, payout time, balance cover per channel.
6. **Combined decision**: an editable paid-pilot proposal with a control group: duration, holdout (10% + 5% global), conservative range, charged only on **proven** incremental profit.
