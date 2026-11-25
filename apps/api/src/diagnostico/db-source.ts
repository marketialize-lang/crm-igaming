/** Fonte "banco do CAIYUAN": le o proprio banco do operador (somente leitura) e monta o mesmo Dataset pseudonimizado do export. */
import { createHmac, randomBytes } from "node:crypto";
import type { BetRow, BonusRow, CostRow, Dataset, DepositRow, PlayerRow, WithdrawalRow } from "./types.js";

export interface PgClientLike { query(q: string, p?: unknown[]): Promise<{ rows: any[] }> }

export async function datasetFromDb(c: PgClientLike, tenantId: string, days: number, salt = randomBytes(16).toString("hex"), nowMs = Date.now()): Promise<Dataset> {
  const pid = (id: string) => createHmac("sha256", salt).update(id).digest("hex").slice(0, 16);
  const from = new Date(nowMs - days * 86_400_000).toISOString();
  await c.query("begin read only");
  try {
    await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const base = (await c.query(`select currency from player_profit_daily limit 1`)).rows[0]?.currency ?? process.env.BASE_CURRENCY ?? "USD";
    const players: PlayerRow[] = (await c.query(`select id, registered_at, country from players where registered_at >= $1 or exists (select 1 from transactions t where t.player_id = players.id and t.occurred_at >= $1)`, [from]))
      .rows.map((r) => ({ player_id: pid(r.id), registered_at: r.registered_at ? new Date(r.registered_at) : null, country: r.country ?? "", source: "" }));
    const dep = { confirmado: "confirmado", iniciado: "pendente", falhou: "falhou" } as const;
    const deposits: DepositRow[] = (await c.query(`select player_id, occurred_at, amount_base::float8 as a, method, status from transactions where kind = 'deposit' and occurred_at >= $1`, [from]))
      .rows.map((r) => ({ player_id: pid(r.player_id), at: new Date(r.occurred_at), amount: Number(r.a ?? 0), currency: base, status: (dep as Record<string, DepositRow["status"]>)[r.status] ?? "pendente", method: (r.method ?? "").toLowerCase() }));
    const withdrawals: WithdrawalRow[] = (await c.query(`select player_id, first_seen_at, occurred_at, amount_base::float8 as a, method, status from transactions where kind = 'withdrawal' and first_seen_at >= $1`, [from]))
      .rows.map((r) => ({ player_id: pid(r.player_id), requested_at: new Date(r.first_seen_at), amount: Number(r.a ?? 0), status: r.status === "pago" ? "pago" : r.status === "recusado" ? "recusado" : "solicitado", paid_at: r.status === "pago" ? new Date(r.occurred_at) : null, method: (r.method ?? "").toLowerCase() }));
    const bonuses: BonusRow[] = (await c.query(`select player_id, granted_at, amount_base::float8 as a, bonus_type, bonus_id from bonus_grants where status <> 'cancelado' and granted_at >= $1`, [from]))
      .rows.map((r) => ({ player_id: pid(r.player_id), at: new Date(r.granted_at), amount: Number(r.a ?? 0), kind: r.bonus_type ?? "", campaign: r.bonus_id ?? "" }));
    const bets: BetRow[] = [];
    for (const r of (await c.query(`select b.player_id, b.date::text as d, b.stake::float8 as stake, b.payout::float8 as payout, b.bets_count, b.by_game, crm_rate_to_base(b.currency, b.date)::float8 as rate from bet_daily b where b.date >= $1::date`, [from])).rows) {
      const rate = Number(r.rate ?? 1) || 1, player = pid(r.player_id);
      const g = Array.isArray(r.by_game) ? r.by_game : [];
      if (!g.length) bets.push({ player_id: player, date: r.d, game_id: "_unspecified", provider: "_unknown", stake: r.stake * rate, payout: r.payout * rate, bets_count: r.bets_count ?? 0 });
      else for (const x of g) bets.push({ player_id: player, date: r.d, game_id: String(x.game_id), provider: String(x.provider ?? "_unknown"), stake: Number(x.stake) * rate, payout: Number(x.payout) * rate, bets_count: Number(x.bets_count ?? 0) });
    }
    const costs: CostRow[] = [];
    for (const r of (await c.query(`select provider, royalty_pct::float8 as p, is_creator_studio from cost_providers`)).rows) {
      costs.push({ type: "royalty_pct", key: String(r.provider).toLowerCase(), value: r.p });
      if (r.is_creator_studio) costs.push({ type: "creator_provider", key: String(r.provider).toLowerCase(), value: 1 });
    }
    for (const r of (await c.query(`select method, pct::float8 as p from cost_payment_fees where method = '*' and direction = 'deposit'`)).rows) costs.push({ type: "payment_fee_pct", key: "*", value: r.p });
    for (const r of (await c.query(`select balance::float8 as b, match_methods from payout_channels where active and balance is not null`)).rows) for (const m of r.match_methods ?? []) costs.push({ type: "channel_balance", key: String(m).toLowerCase(), value: r.b });
    await c.query("commit");
    return { players, deposits, withdrawals, bonuses, bets, costs, currency: base, source: "banco" };
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  }
}
