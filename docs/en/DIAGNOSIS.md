# Free diagnosis (`pnpm diagnostico`)

## Visual diagnosis in the panel

Open **Reports → Operation diagnostic** and import a ZIP with CSVs, multiple CSV files, or one JSON file with the template tables. Processing runs in the browser: files are not uploaded to the API or stored in CAIYUAN. The limit is 150 MB per import and 250 MB unpacked per ZIP.

`deposits.csv` is required. `players.csv`, `withdrawals.csv`, `bonuses.csv`, `bets.csv`, and `costs.csv` expand the analysis. Common field names are detected automatically; if an export cannot be identified, download the template shown on screen and adapt the columns. If the deposits file has no currency, enter its three-letter ISO code before importing. If there is no status column, explicitly confirm that the export contains only confirmed deposits. Without that confirmation, import is rejected; blank or unknown statuses are never treated as paid deposits.

After validation, select start, end, an IANA time zone, and a **day, week, or month** grouping. The panel can compare the immediately preceding interval of equal length and export the series to CSV or print/save it as PDF. The selected dates and time zone remain visible in the report.

Available metrics depend on the files: deposits and depositors; average ticket and frequency; first deposit **observed in the export** and conversion when registrations are present; D1/D7/D30 retention with a complete window; days since last deposit and recency ranges; paid, pending, and rejected withdrawals and payment times; GGR and RTP; bonuses; and breakdowns by method, source, country, campaign, and provider. GGR is not profit. NGR is an operating estimate and appears only when the required cost sources are present; fixed costs may still be excluded. Missing data stays unavailable, never zero.

The report uses aggregates only and rejects headers/values that look like personal data. Use pseudonymous `player_id`. First deposit and recency are limited to the history in the files: short exports cannot prove lifetime FTD or show inactivity before the source begins. The platform does not prove that every day in the selected interval was exported; zero means no matching row exists in the file. Confirm that the exports cover the full selected period.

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

For visual import, dates may use `YYYY-MM-DD`; timestamps must include `Z` or an explicit offset, for example `2026-10-10T19:57:21-03:00`. Impossible calendar dates and timestamps without a timezone are rejected to prevent events shifting between days. Use decimal points and one currency. `costs.csv` accepts `royalty_pct` (key = provider), `creator_provider` (key = royalty-free provider), `payment_fee_pct` and `tax_pct` (key `*`), `channel_balance` (key = method/channel, value = balance), `sla_hours` and `license_cost_month` (key `*`). Without `bets.csv` or `costs.csv` the report skips the sections that need them and says so.

## What the report computes
1. **Money at risk**: average ticket × expected deposits in 30 days × risk factor (0 on the player's rhythm, 1 at 3× the interval), capped at what the player deposited in the period; whales = top 5%.
2. **Bonus that probably went to would-deposit-anyway players**: the next deposit fell within 1.25× the player's own previous rhythm. **An indication, not proof: proof needs a holdout.**
3. **Money-losing players**: GGR − bonus − royalty − fees − tax per player.
4. **Royalty** by provider and the gain if X% of GGR moves to royalty-free games.
5. **Withdrawal liquidity**: daily average and peak, pending, payout time, balance cover per channel.
6. **Combined decision**: an editable paid-pilot proposal with a control group: duration, holdout (10% + 5% global), conservative range, charged only on **proven** incremental profit.
