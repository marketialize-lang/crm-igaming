# Withdrawal radar — payment channel liquidity

The Withdrawal radar shows, per payment channel (PIX, e-wallet, USDT…), **when the balance is expected to reach its floor** and **how much to top up** to survive the worst case until the next window. Find it in the **Withdrawal radar** menu.

> **Golden rule:** the radar only **warns and suggests**. It never holds, delays or reorders withdrawals. The brand's platform still does the paying.

## 1. Channels
Each channel has: name, the **methods/gateways** matching the withdrawal events (`method`/`gateway`, lowercase, e.g. `pix`, `gcash`), country, currency, balance, **alert floor**, per-withdrawal limit, daily limit and active/inactive. A withdrawal belongs to the first channel (by creation date) whose method matches. **Create default channels** adds PIX, E-wallet and USDT for you to adjust. Per-withdrawal/daily limits are informational only.

## 2. Balance (three ways)
1. **Entered:** *Enter balance* button (becomes the starting point).
2. **`saldo_canal` event** (optional, see the Event Contract): the platform sends the balance and the panel updates itself.
3. **Estimated:** last entered balance **+ logged top-ups − withdrawals paid** through the channel since. Log each top-up with *Log top-up*.

## 3. Forecast (24 h and 7 days)
- **Pending:** requested withdrawals leave the channel over the next hours (the channel's median payout time).
- **New requests:** moving average (4 to 8 weeks, default 6) by **hour of day × day of week**, with a **high p90 band** (worst case). Hours with no withdrawals count as zero.
- **Recent big wins:** players with a high net win over the last 2 days (and no pending withdrawal) add an expected share (adjustable factor) and the full amount in the worst case. Factor 0 turns it off.
- **Minimum history:** under **14 days** the channel shows *not enough data* and produces no forecast or alert.
- **Stress scenarios** (screen only): +X% withdrawals (promotion/jackpot) and channel(s) down, whose outflow is spread over the other channels of the same brand and currency.

The 7-day chart shows the expected balance, the band down to the worst case (p90) and the floor.

## 4. Alerts
When the **projected balance crosses the floor within N hours** (default 12, adjustable) the owner gets a panel alert (Money > Alerts and a banner on the radar) with the **suggested top-up** (floor + p90 outflow until the next window − balance, rounded up) and **suggested routing** to channels with room. One alert per channel per N-hour window. For now the notice is panel-only.

## 5. Indicators
Median payout time, first-attempt success rate (paid ÷ paid + refused, per transaction), pending queue and the **redeposit effect**: players paid on time (the brand's withdrawal SLA) vs late who deposited again within 7 days. This is a **descriptive, not causal** comparison.

## 6. Settings (all owner-adjustable)
Alert window, top-up window, moving-average weeks, minimum history (≥ 14), big-win amount, big-win factor, default promotion scenario and the warning on/off switch. Permissions: view = anyone who sees the panel; add channels, enter balance, log top-ups and adjust = `settings.manage` (owner, admin, manager).

## 7. Demo
`crm-sim --radar --seed-days 45 ...` generates withdrawals per channel with a weekly pattern plus `saldo_canal` events; the **e-wallet runs dry on Saturday night** (and payouts start taking hours).
