import { Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Dec, MissingFxRateError } from "@crm/commission";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { badRequest, forbidden, notFound } from "../common/http.js";
import { allowedBrand, can } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { loadFx } from "../influencers/facts.js";
import { addDaysStr, brandScope, inBrands, localDay, UUID } from "../money/common.js";
import {
  UNKNOWN_PROVIDER, UNSPECIFIED_GAME, computePlayerDay, monthBounds, monthOf, monthlyTaxTopup, normMethod, normProvider, prorateMonth, scenarioRoyalty,
  type ByGameIn, type CostConfig, type GameAgg, type PlayerDayInput, type Scenario, netProfitWaterfall,
} from "./profit-math.js";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const SCENARIOS: Scenario[] = ["atual", "sem_royalty", "migracao_originais"];
const MAX_RANGE_DAYS = 366;
const CHUNK_DAYS = 7;

/** Defaults editaveis (migracao 0018 para tenants existentes; novos tenants recebem na primeira leitura). */
export const DEFAULT_PROVIDERS = [
  { provider: "caiyuan-originals", name: "CAIYUAN Originals (jogos do criador)", royaltyPct: "0", creator: true },
  { provider: "pgsoft", name: "PG Soft", royaltyPct: "12", creator: false },
  { provider: "pragmatic", name: "Pragmatic Play", royaltyPct: "12", creator: false },
  { provider: "evolution", name: "Evolution", royaltyPct: "12", creator: false },
];

export interface RecalcResult { brandId: string; from: string; to: string; players: number; games: number; skipped: number; warnings: string[] }

type BrandInfo = { id: string; name: string; tz: string; country: string };

export async function ensureCostDefaults(tx: Tx, tenantId: string): Promise<void> {
  const r = await one(tx, sql`insert into cost_settings (tenant_id) values (${tenantId}) on conflict do nothing returning tenant_id`);
  if (!r) return; // ja existia: nao recria o que o dono apagou
  for (const p of DEFAULT_PROVIDERS) {
    await tx.execute(sql`insert into cost_providers (tenant_id, provider, name, royalty_pct, is_creator_studio, prioritized)
      values (${tenantId}, ${p.provider}, ${p.name}, ${p.royaltyPct}::numeric, ${p.creator}, ${p.creator}) on conflict do nothing`);
  }
}

export async function loadCostConfig(tx: Tx, tenantId: string, baseCurrency: string): Promise<CostConfig> {
  await ensureCostDefaults(tx, tenantId);
  const s = await one(tx, sql`select default_royalty_pct::text as r, default_payment_pct::text as p, default_payment_fixed::text as f from cost_settings`);
  const prov = await rows(tx, sql`select provider, name, royalty_pct::text as pct, is_creator_studio, prioritized from cost_providers`);
  const games = await rows(tx, sql`select game_id, provider from cost_games`);
  const fees = await rows(tx, sql`select method, direction, pct::text as pct, fixed::text as fixed, currency from cost_payment_fees`);
  const taxes = await rows(tx, sql`select country, base, rate::text as rate, to_char(valid_from,'YYYY-MM-DD') as vf, to_char(valid_to,'YYYY-MM-DD') as vt, monthly_minimum::text as mm, currency from cost_country_taxes`);
  return {
    baseCurrency,
    defaultRoyaltyPct: Dec.of(s?.r ?? "12"),
    defaultFee: { pct: Dec.of(s?.p ?? "0"), fixed: Dec.of(s?.f ?? "0"), currency: baseCurrency },
    providers: new Map(prov.map((p) => [normProvider(p.provider), { name: p.name, royaltyPct: Dec.of(p.pct), creator: !!p.is_creator_studio, prioritized: !!p.prioritized }])),
    games: new Map(games.map((g) => [g.game_id, { provider: normProvider(g.provider) }])),
    fees: fees.map((f) => ({ method: normMethod(f.method), direction: f.direction, pct: Dec.of(f.pct), fixed: Dec.of(f.fixed), currency: f.currency })),
    taxes: taxes.map((t) => ({ country: t.country, base: t.base, rate: Dec.of(t.rate), validFrom: t.vf, validTo: t.vt, monthlyMinimum: Dec.of(t.mm), currency: t.currency })),
  };
}

const validDay = (v: string | undefined, name: string) => {
  if (v !== undefined && (!DAY_RE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)))) throw badRequest(`${name}: use AAAA-MM-DD`);
  return v;
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Intervalo do pedido: padrao = ultimos 30 dias ate ontem (UTC). */
export function rangeOf(q: { from?: string; to?: string }): { from: string; to: string } {
  const to = validDay(q.to, "to") ?? addDaysStr(clockNow().toISOString().slice(0, 10), -1);
  const from = validDay(q.from, "from") ?? addDaysStr(to, -29);
  if (from > to) throw badRequest("from deve ser <= to");
  if (daysBetween(from, to) >= MAX_RANGE_DAYS) throw badRequest(`intervalo maximo: ${MAX_RANGE_DAYS} dias`);
  return { from, to };
}

const d2 = (x: unknown) => Dec.of(String(x ?? "0")).toFixed(2);
const sum = (a: Dec[]) => a.reduce((x, y) => x.add(y), Dec.ZERO);

interface Cascade { stake: Dec; payout: Dec; ggr: Dec; bonusCost: Dec; royaltyCost: Dec; paymentFees: Dec; tax: Dec; taxMinimumTopup: Dec; commissions: Dec; chargebacks: Dec; messagingCost: Dec; aiCost: Dec; payrollCost: Dec; netProfit: Dec }
const zeroCascade = (): Cascade => ({ stake: Dec.ZERO, payout: Dec.ZERO, ggr: Dec.ZERO, bonusCost: Dec.ZERO, royaltyCost: Dec.ZERO, paymentFees: Dec.ZERO, tax: Dec.ZERO, taxMinimumTopup: Dec.ZERO, commissions: Dec.ZERO, chargebacks: Dec.ZERO, messagingCost: Dec.ZERO, aiCost: Dec.ZERO, payrollCost: Dec.ZERO, netProfit: Dec.ZERO });
const netOf = (c: Cascade) => netProfitWaterfall({ ggr: c.ggr, bonus: c.bonusCost, royalty: c.royaltyCost, paymentFees: c.paymentFees, tax: c.tax.add(c.taxMinimumTopup), affiliateCommissions: c.commissions, chargebacks: c.chargebacks, messaging: c.messagingCost, ai: c.aiCost, payroll: c.payrollCost }).netProfit;
const addC = (a: Cascade, b: Cascade): Cascade => ({
  stake: a.stake.add(b.stake), payout: a.payout.add(b.payout), ggr: a.ggr.add(b.ggr), bonusCost: a.bonusCost.add(b.bonusCost), royaltyCost: a.royaltyCost.add(b.royaltyCost),
  paymentFees: a.paymentFees.add(b.paymentFees), tax: a.tax.add(b.tax), taxMinimumTopup: a.taxMinimumTopup.add(b.taxMinimumTopup), commissions: a.commissions.add(b.commissions), chargebacks: a.chargebacks.add(b.chargebacks),
  messagingCost: a.messagingCost.add(b.messagingCost), aiCost: a.aiCost.add(b.aiCost), payrollCost: a.payrollCost.add(b.payrollCost), netProfit: a.netProfit.add(b.netProfit),
});
const cascadeOut = (c: Cascade) => ({
  stake: d2(c.stake), payout: d2(c.payout), ggr: d2(c.ggr), bonusCost: d2(c.bonusCost), ngr: d2(c.ggr.sub(c.bonusCost)), royaltyCost: d2(c.royaltyCost), paymentFees: d2(c.paymentFees),
  tax: d2(c.tax.add(c.taxMinimumTopup)), taxMinimumTopup: d2(c.taxMinimumTopup), commissions: d2(c.commissions), chargebacks: d2(c.chargebacks), messagingCost: d2(c.messagingCost), aiCost: d2(c.aiCost), payrollCost: d2(c.payrollCost), netProfit: d2(c.netProfit),
});
const rowCascade = (r: Row): Cascade => {
  const c = {
    stake: Dec.of(r.stake ?? "0"), payout: Dec.of(r.payout ?? "0"), ggr: Dec.of(r.ggr ?? "0"), bonusCost: Dec.of(r.bonus_cost ?? "0"), royaltyCost: Dec.of(r.royalty_cost ?? "0"),
    paymentFees: Dec.of(r.payment_fees ?? "0"), tax: Dec.of(r.tax ?? "0"), taxMinimumTopup: Dec.ZERO, commissions: Dec.of(r.commissions ?? "0"),
    chargebacks: Dec.of(r.chargebacks ?? "0"), messagingCost: Dec.of(r.messaging_cost ?? "0"), aiCost: Dec.of(r.ai_cost ?? "0"), payrollCost: Dec.of(r.payroll_cost ?? "0"), netProfit: Dec.ZERO,
  };
  c.netProfit = netOf(c);
  return c;
};

/** Lucro real de um jogador (ficha): ultimos 30 dias e total no ledger (moeda base). */
export async function playerProfitOf(tx: Tx, playerId: string, today: Date = clockNow()) {
  const day = today.toISOString().slice(0, 10);
  const r = await one(tx, sql`
    select coalesce(sum(net_profit) filter (where date > ${day}::date - 30), 0)::text as net30, coalesce(sum(ggr) filter (where date > ${day}::date - 30), 0)::text as ggr30,
           coalesce(sum(royalty_cost) filter (where date > ${day}::date - 30), 0)::text as royalty30, coalesce(sum(net_profit), 0)::text as net_total, count(*)::int as days, max(currency) as currency
    from player_profit_daily where player_id = ${playerId}`);
  return { currency: r?.currency ?? null, net30d: d2(r?.net30), ggr30d: d2(r?.ggr30), royalty30d: d2(r?.royalty30), netTotal: d2(r?.net_total), days: r?.days ?? 0 };
}

@Injectable()
export class ProfitService {
  private readonly log = new Logger("Profit");
  private lastDaily = 0;

  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  // ================================================================== recalculo do ledger

  private async brandsOf(tx: Tx, brandId?: string | null): Promise<BrandInfo[]> {
    const r = await rows(tx, sql`select id, name, settings from brands ${brandId ? sql`where id = ${brandId}` : sql``} order by created_at`);
    return r.map((b) => ({ id: b.id, name: b.name, tz: b.settings?.timezone || "UTC", country: String(b.settings?.country ?? "").toUpperCase() }));
  }

  /** Recalcula o ledger [from, to] (dias da casa) — idempotente: apaga e regrava o intervalo. brandId nulo = todas as casas. */
  async recalc(tenantId: string, brandId: string | null, from: string, to: string): Promise<RecalcResult[]> {
    const out: RecalcResult[] = [];
    const brands = await this.db.withTenant(tenantId, (tx) => this.brandsOf(tx, brandId));
    for (const b of brands) {
      const res: RecalcResult = { brandId: b.id, from, to, players: 0, games: 0, skipped: 0, warnings: [] };
      for (let lo = from; lo <= to; lo = addDaysStr(lo, CHUNK_DAYS)) {
        const hi = addDaysStr(lo, CHUNK_DAYS - 1) < to ? addDaysStr(lo, CHUNK_DAYS - 1) : to;
        await this.db.withTenant(tenantId, (tx) => this.recalcChunk(tx, tenantId, b, lo, hi, res));
      }
      await this.db.withTenant(tenantId, (tx) => this.recalcMonthlyLines(tx, tenantId, b, from, to));
      out.push(res);
    }
    return out;
  }

  private async recalcChunk(tx: Tx, tenantId: string, b: BrandInfo, from: string, to: string, res: RecalcResult) {
    const { fx, base } = await loadFx(tx, tenantId);
    const cfg = await loadCostConfig(tx, tenantId, base);
    const tzDay = (col: string) => sql.raw(`(${col} at time zone '${b.tz.replace(/[^A-Za-z0-9_/+-]/g, "")}')::date`);
    const days = new Map<string, PlayerDayInput & { playerId: string }>();
    const countryOf = new Map<string, string>();
    const slot = (playerId: string, date: string, country: string | null) => {
      const k = `${playerId}|${date}`;
      let s = days.get(k);
      if (!s) {
        s = { playerId, date, country: "", betCurrency: base, stake: "0", payout: "0", byGame: [], deposits: [], withdrawals: [], bonuses: [], cpa: [] };
        days.set(k, s);
      }
      if (country !== null && !countryOf.has(playerId)) countryOf.set(playerId, country);
      return s;
    };
    const cty = (c: unknown) => String(c ?? b.country ?? "").toUpperCase();

    for (const r of await rows(tx, sql`
      select bd.player_id, to_char(bd.date, 'YYYY-MM-DD') as d, bd.stake::text as stake, bd.payout::text as payout, bd.currency, bd.by_game, p.country
      from bet_daily bd join players p on p.id = bd.player_id
      where bd.brand_id = ${b.id} and bd.date between ${from}::date and ${to}::date`)) {
      const s = slot(r.player_id, r.d, cty(r.country));
      s.betCurrency = r.currency; s.stake = r.stake; s.payout = r.payout; s.byGame = (r.by_game ?? []) as ByGameIn[];
    }
    for (const r of await rows(tx, sql`
      select t.player_id, ${tzDay("t.occurred_at")}::text as d, t.kind, t.amount::text as amount, t.currency, t.method, p.country
      from transactions t join players p on p.id = t.player_id
      where t.brand_id = ${b.id} and t.amount is not null and t.currency is not null
        and ((t.kind = 'deposit' and t.status = 'confirmado') or (t.kind = 'withdrawal' and t.status = 'pago'))
        and ${tzDay("t.occurred_at")} between ${from}::date and ${to}::date`)) {
      const s = slot(r.player_id, r.d, cty(r.country));
      (r.kind === "deposit" ? s.deposits : s.withdrawals).push({ amount: r.amount, currency: r.currency, method: r.method });
    }
    for (const r of await rows(tx, sql`
      select g.player_id, ${tzDay("coalesce(g.granted_at, g.updated_at)")}::text as d, g.amount::text as amount, g.currency, p.country
      from bonus_grants g join players p on p.id = g.player_id
      where g.brand_id = ${b.id} and g.status <> 'cancelado' and g.amount is not null and g.currency is not null
        and ${tzDay("coalesce(g.granted_at, g.updated_at)")} between ${from}::date and ${to}::date`)) {
      slot(r.player_id, r.d, cty(r.country)).bonuses.push({ amount: r.amount, currency: r.currency });
    }
    // CPA do influenciador no dia do FTD (acordo vigente na data).
    const deals = await rows(tx, sql`select influencer_id, to_char(starts_on,'YYYY-MM-DD') as so, currency, terms from influencer_deals where brand_id = ${b.id} order by starts_on`);
    const dealsBy = new Map<string, Row[]>();
    for (const d of deals) dealsBy.set(d.influencer_id, [...(dealsBy.get(d.influencer_id) ?? []), d]);
    for (const r of await rows(tx, sql`
      select p.id as player_id, p.influencer_id, p.country, ${tzDay("p.first_deposit_at")}::text as d
      from players p
      where p.brand_id = ${b.id} and p.influencer_id is not null and p.first_deposit_at is not null
        and ${tzDay("p.first_deposit_at")} between ${from}::date and ${to}::date`)) {
      const deal = [...(dealsBy.get(r.influencer_id) ?? [])].reverse().find((x) => x.so <= r.d);
      const valor = deal?.terms?.cpa?.valor;
      if (valor === undefined || valor === null || !/^-?\d+(\.\d+)?$/.test(String(valor))) continue;
      slot(r.player_id, r.d, cty(r.country)).cpa.push({ amount: String(valor), currency: deal!.currency });
    }

    const playerRows: Row[] = [];
    const gameAgg = new Map<string, { date: string; country: string; gameId: string; provider: string; stake: Dec; payout: Dec; ggr: Dec; royalty: Dec; bets: number }>();
    for (const s of days.values()) {
      s.country = countryOf.get(s.playerId) ?? cty(null);
      let r;
      try {
        r = computePlayerDay(s, cfg, fx);
      } catch (e) {
        if (e instanceof MissingFxRateError) {
          res.skipped++;
          const w = `sem taxa de cambio: ${(e as Error).message}`;
          if (!res.warnings.includes(w) && res.warnings.length < 20) res.warnings.push(w);
          continue;
        }
        throw e;
      }
      playerRows.push({
        player_id: s.playerId, date: s.date, country: s.country, stake: r.stake.toFixed(8), payout: r.payout.toFixed(8), ggr: r.ggr.toFixed(8), bonus_cost: r.bonus.toFixed(8),
        royalty_cost: r.royalty.toFixed(8), payment_fees: r.fees.toFixed(8), tax: r.tax.toFixed(8), commissions: r.commissions.toFixed(8), net_profit: r.net.toFixed(8),
      });
      for (const g of r.games) {
        const k = `${s.date}|${s.country}|${g.gameId}|${g.provider}`;
        const a = gameAgg.get(k) ?? { date: s.date, country: s.country, gameId: g.gameId, provider: g.provider, stake: Dec.ZERO, payout: Dec.ZERO, ggr: Dec.ZERO, royalty: Dec.ZERO, bets: 0 };
        a.stake = a.stake.add(g.stake); a.payout = a.payout.add(g.payout); a.ggr = a.ggr.add(g.ggr); a.royalty = a.royalty.add(g.royalty); a.bets += g.betsCount;
        gameAgg.set(k, a);
      }
    }

    await tx.execute(sql`delete from player_profit_daily where brand_id = ${b.id} and date between ${from}::date and ${to}::date`);
    await tx.execute(sql`delete from game_profit_daily where brand_id = ${b.id} and date between ${from}::date and ${to}::date`);
    for (let i = 0; i < playerRows.length; i += 1000) {
      await tx.execute(sql`
        insert into player_profit_daily (tenant_id, brand_id, player_id, date, country, currency, stake, payout, ggr, bonus_cost, royalty_cost, payment_fees, tax, commissions, net_profit)
        select ${tenantId}::uuid, ${b.id}::uuid, x.player_id, x.date, x.country, ${base}::text, x.stake, x.payout, x.ggr, x.bonus_cost, x.royalty_cost, x.payment_fees, x.tax, x.commissions, x.net_profit
        from jsonb_to_recordset(${JSON.stringify(playerRows.slice(i, i + 1000))}::jsonb) as x(player_id uuid, date date, country text, stake numeric, payout numeric, ggr numeric,
          bonus_cost numeric, royalty_cost numeric, payment_fees numeric, tax numeric, commissions numeric, net_profit numeric)`);
    }
    const gRows = [...gameAgg.values()].map((a) => ({
      date: a.date, country: a.country, game_id: a.gameId, provider: a.provider, stake: a.stake.toFixed(8), payout: a.payout.toFixed(8), ggr: a.ggr.toFixed(8),
      royalty_cost: a.royalty.toFixed(8), net: a.ggr.sub(a.royalty).toFixed(8), bets_count: a.bets,
    }));
    for (let i = 0; i < gRows.length; i += 1000) {
      await tx.execute(sql`
        insert into game_profit_daily (tenant_id, brand_id, date, country, game_id, provider, currency, stake, payout, ggr, royalty_cost, net, bets_count)
        select ${tenantId}::uuid, ${b.id}::uuid, x.date, x.country, x.game_id, x.provider, ${base}::text, x.stake, x.payout, x.ggr, x.royalty_cost, x.net, x.bets_count
        from jsonb_to_recordset(${JSON.stringify(gRows.slice(i, i + 1000))}::jsonb) as x(date date, country text, game_id text, provider text, stake numeric, payout numeric, ggr numeric,
          royalty_cost numeric, net numeric, bets_count int)`);
    }
    res.players += playerRows.length;
    res.games += gRows.length;
  }

  /** Linha fixa mensal (complemento do minimo de imposto): recalculada com o imposto do mes inteiro ja gravado no ledger. */
  private async recalcMonthlyLines(tx: Tx, tenantId: string, b: BrandInfo, from: string, to: string) {
    const { fx, base } = await loadFx(tx, tenantId);
    const cfg = await loadCostConfig(tx, tenantId, base);
    const months: string[] = [];
    for (let m = monthOf(from); m <= monthOf(to); ) {
      months.push(m);
      const [y, mo] = m.split("-").map(Number) as [number, number];
      m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
    }
    const countries = [...new Set(cfg.taxes.map((t) => t.country))];
    await tx.execute(sql`delete from profit_fixed_monthly where brand_id = ${b.id} and month = any(${arr(months)}::text[])`);
    for (const month of months) {
      const mb = monthBounds(month);
      for (const country of countries) {
        const t = await one(tx, sql`select coalesce(sum(tax), 0)::text as t, count(*)::int as n from player_profit_daily where brand_id = ${b.id} and country = ${country} and date between ${mb.first}::date and ${mb.last}::date`);
        if (!t?.n) continue; // casa sem operacao no pais/mes: sem minimo garantido
        let topup: Dec;
        try {
          ({ topup } = monthlyTaxTopup(cfg, country, month, Dec.of(t?.t ?? "0"), fx));
        } catch (e) {
          if (e instanceof MissingFxRateError) continue;
          throw e;
        }
        if (topup.isZero()) continue;
        await tx.execute(sql`insert into profit_fixed_monthly (tenant_id, brand_id, country, month, currency, tax_minimum_topup)
          values (${tenantId}, ${b.id}, ${country}, ${month}, ${base}, ${topup.toFixed(8)}::numeric)`);
      }
    }
  }

  /** Job diario: D-1 de cada casa (no fuso dela); casa sem historico no ledger faz carga inicial de 90 dias. No maximo 1x/10 min por processo. */
  async runDaily(force = false): Promise<number> {
    if (!force && Date.now() - this.lastDaily < 600_000) return 0;
    this.lastDaily = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      try {
        const brands = await this.db.withTenant(t.id, (tx) => this.brandsOf(tx));
        for (const b of brands) {
          const yesterday = addDaysStr(localDay(clockNow(), b.tz), -1);
          const done = await this.db.withTenant(t.id, (tx) => one(tx, sql`select count(*)::int as n, bool_or(day = ${yesterday}::date) as has from profit_runs where brand_id = ${b.id}`));
          if (done?.has) continue;
          const from = done?.n ? yesterday : addDaysStr(yesterday, -89);
          await this.recalc(t.id, b.id, from, yesterday);
          await this.db.withTenant(t.id, (tx) => tx.execute(sql`insert into profit_runs (tenant_id, brand_id, day) values (${t.id}, ${b.id}, ${yesterday}::date) on conflict do nothing`));
          n++;
        }
      } catch (e) {
        this.log.warn(`lucro real (${t.id}): ${(e as Error).message}`);
      }
    }
    return n;
  }

  /** Pedido sob demanda (API): valida o acesso e devolve o que sera recalculado. */
  async prepareRecalc(user: SessionUser, q: { brandId?: string; from?: string; to?: string }) {
    const { from, to } = rangeOf(q);
    if (q.brandId && q.brandId !== "all") {
      if (!UUID.test(q.brandId)) throw badRequest("brandId invalido");
      if (!allowedBrand(user, q.brandId)) throw notFound("casa");
    }
    const brandId = q.brandId && q.brandId !== "all" ? q.brandId : null;
    await this.db.withTenant(user.tenantId, async (tx) => {
      if (brandId && !(await one(tx, sql`select 1 from brands where id = ${brandId}`))) throw notFound("casa");
    });
    return { brandId, from, to };
  }

  // ================================================================== consultas

  private async baseInfo(tx: Tx, tenantId: string) {
    const { fx, base } = await loadFx(tx, tenantId);
    void fx;
    return { base, cfg: await loadCostConfig(tx, tenantId, base) };
  }

  /** Royalty por provedor (agregado dos jogos) sob o filtro: base do cenario. */
  private async gameAggs(tx: Tx, f: { ids: string[]; country?: string; from: string; to: string }, group: "brand_country" | "all") {
    const r = await rows(tx, sql`
      select ${group === "brand_country" ? sql`g.brand_id::text as brand_id, g.country,` : sql`null::text as brand_id, null::text as country,`}
             g.provider, coalesce(bool_or(cp.is_creator_studio), false) as creator,
             coalesce(sum(g.ggr), 0)::text as ggr, coalesce(sum(g.royalty_cost), 0)::text as royalty
      from game_profit_daily g left join cost_providers cp on cp.provider = g.provider
      where ${inBrands(sql`g.brand_id`, f.ids)} and g.date between ${f.from}::date and ${f.to}::date ${f.country ? sql`and g.country = ${f.country}` : sql``}
      group by ${group === "brand_country" ? sql`g.brand_id, g.country, g.provider` : sql`g.provider`}`);
    return r.map((x) => ({ brandId: x.brand_id as string | null, country: x.country as string | null, agg: { provider: x.provider, creator: !!x.creator, ggr: Dec.of(x.ggr), royalty: Dec.of(x.royalty) } as GameAgg }));
  }

  private creatorPct(cfg: CostConfig): Dec {
    const list = [...cfg.providers.values()].filter((p) => p.creator);
    return (list.find((p) => p.prioritized) ?? list[0])?.royaltyPct ?? Dec.ZERO;
  }

  async summary(user: SessionUser, q: { brandId?: string; country?: string; from?: string; to?: string; scenario?: string; pct?: number }, includeComparison = true) {
    const { from, to } = rangeOf(q);
    const scenario = (q.scenario ?? "atual") as Scenario;
    if (!SCENARIOS.includes(scenario)) throw badRequest("scenario invalido (atual | sem_royalty | migracao_originais)");
    const pct = q.pct === undefined || Number.isNaN(q.pct) ? 0 : q.pct;
    if (pct < 0 || pct > 100) throw badRequest("pct deve estar entre 0 e 100");
    const country = q.country ? q.country.toUpperCase() : undefined;
    if (country && !/^[A-Z]{2}$/.test(country)) throw badRequest("country invalido");
    const result = await this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const { base, cfg } = await this.baseInfo(tx, user.tenantId);
      const cpct = this.creatorPct(cfg);
      const hasCreator = [...cfg.providers.values()].some((p) => p.creator);
      const led = await rows(tx, sql`
        select brand_id::text as brand_id, country, sum(stake)::text as stake, sum(payout)::text as payout, sum(ggr)::text as ggr, sum(bonus_cost)::text as bonus_cost,
               sum(royalty_cost)::text as royalty_cost, sum(payment_fees)::text as payment_fees, sum(tax)::text as tax, sum(commissions)::text as commissions
        from player_profit_daily where ${inBrands(sql`brand_id`, ids)} and date between ${from}::date and ${to}::date ${country ? sql`and country = ${country}` : sql``}
        group by brand_id, country`);
      const fixed = await rows(tx, sql`
        select brand_id::text as brand_id, country, month, tax_minimum_topup::text as t from profit_fixed_monthly
        where ${inBrands(sql`brand_id`, ids)} and month between ${from.slice(0, 7)} and ${to.slice(0, 7)} ${country ? sql`and country = ${country}` : sql``}`);
      const chargebacks = await rows(tx, sql`
        select t.brand_id::text as brand_id, coalesce(p.country, '') as country, sum(coalesce(t.amount_base, 0))::text as amount
        from transactions t join players p on p.id = t.player_id
        where ${inBrands(sql`t.brand_id`, ids)} and t.kind = 'chargeback' and t.status = 'registrado'
          and t.occurred_at >= ${from}::date and t.occurred_at < (${to}::date + 1) ${country ? sql`and p.country = ${country}` : sql``}
        group by t.brand_id, p.country`);
      const operatingCosts = await rows(tx, sql`
        select e.brand_id::text as brand_id, coalesce(e.country, '') as country, c.system_key, sum(e.amount_base)::text as amount
        from fin_entries e join fin_categories c on c.id = e.category_id
        where e.status <> 'canceled' and e.direction = 'out' and e.brand_id is not null
          and ${inBrands(sql`e.brand_id`, ids)} and e.competence_date between ${from}::date and ${to}::date
          and c.system_key in ('messages','payroll','team_commission') ${country ? sql`and e.country = ${country}` : sql``}
        group by e.brand_id, e.country, c.system_key`);
      const aiUsage = await rows(tx, sql`
        select u.brand_id::text as brand_id, coalesce(b.settings->>'country', '') as country,
          to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, sum(u.cost_usd)::text as amount
        from ai_usage u join brands b on b.id = u.brand_id
        where u.brand_id is not null and ${inBrands(sql`u.brand_id`, ids)}
          and u.created_at >= ${from}::date and u.created_at < (${to}::date + 1)
          ${country ? sql`and upper(b.settings->>'country') = ${country}` : sql``}
        group by u.brand_id, b.settings->>'country', day`);
      const gaggs = await this.gameAggs(tx, { ids, country, from, to }, "brand_country");

      type G = { brandId: string; country: string; atual: Cascade; scen: Cascade };
      const groups = new Map<string, G>();
      const get = (brandId: string, c: string) => {
        const k = `${brandId}|${c}`;
        let g = groups.get(k);
        if (!g) groups.set(k, (g = { brandId, country: c, atual: zeroCascade(), scen: zeroCascade() }));
        return g;
      };
      for (const r of led) get(r.brand_id, r.country).atual = rowCascade(r);
      for (const r of chargebacks) {
        const g = get(r.brand_id, r.country);
        g.atual.chargebacks = g.atual.chargebacks.add(Dec.of(r.amount));
      }
      for (const r of operatingCosts) {
        const g = get(r.brand_id, r.country);
        const amount = Dec.of(r.amount);
        if (r.system_key === "messages") g.atual.messagingCost = g.atual.messagingCost.add(amount);
        else if (r.system_key === "team_commission") g.atual.commissions = g.atual.commissions.add(amount);
        else g.atual.payrollCost = g.atual.payrollCost.add(amount);
      }
      const { fx } = await loadFx(tx, user.tenantId);
      for (const r of aiUsage) {
        const g = get(r.brand_id, r.country);
        g.atual.aiCost = g.atual.aiCost.add(fx.convert(r.amount, "USD", base, r.day));
      }
      for (const f of fixed) {
        const g = get(f.brand_id, f.country);
        g.atual.taxMinimumTopup = g.atual.taxMinimumTopup.add(prorateMonth(Dec.of(f.t), f.month, from, to));
      }
      for (const g of groups.values()) {
        g.atual.netProfit = netOf(g.atual);
        const aggs = gaggs.filter((x) => x.brandId === g.brandId && x.country === g.country).map((x) => x.agg);
        const sc = scenarioRoyalty(aggs, scenario, pct, cpct);
        // royalty sem by_game/ledger divergente: aplica so a diferenca do cenario sobre o royalty do ledger
        g.scen = { ...g.atual, royaltyCost: g.atual.royaltyCost.sub(sc.gain) };
        g.scen.netProfit = netOf(g.scen);
      }
      const brandName = new Map(brands.map((b) => [b.id, b.name]));
      const list = [...groups.values()];
      const totalAtual = list.reduce((a, g) => addC(a, g.atual), zeroCascade());
      const totalScen = list.reduce((a, g) => addC(a, g.scen), zeroCascade());
      totalAtual.netProfit = netOf(totalAtual);
      totalScen.netProfit = netOf(totalScen);
      const reduceBy = (key: (g: G) => string, extra: (g: G) => object) => {
        const m = new Map<string, { g: G; a: Cascade; s: Cascade }>();
        for (const g of list) {
          const k = key(g);
          const e = m.get(k) ?? { g, a: zeroCascade(), s: zeroCascade() };
          e.a = addC(e.a, g.atual); e.s = addC(e.s, g.scen);
          m.set(k, e);
        }
        return [...m.values()].map((e) => { e.a.netProfit = netOf(e.a); e.s.netProfit = netOf(e.s); return { ...extra(e.g), ...cascadeOut(e.s), baselineNetProfit: d2(e.a.netProfit) }; })
          .sort((x, y) => Dec.of(y.netProfit).cmp(x.netProfit));
      };
      const daily = await rows(tx, sql`
        with ledger as (
          select date, sum(ggr) as ggr, sum(net_profit) as net from player_profit_daily
          where ${inBrands(sql`brand_id`, ids)} and date between ${from}::date and ${to}::date ${country ? sql`and country = ${country}` : sql``} group by date
        ), chargeback as (
          select (t.occurred_at at time zone 'UTC')::date as date, sum(coalesce(t.amount_base,0)) as amount from transactions t join players p on p.id=t.player_id
          where ${inBrands(sql`t.brand_id`, ids)} and t.kind='chargeback' and t.status='registrado' and t.occurred_at >= ${from}::date and t.occurred_at < (${to}::date+1)
            ${country ? sql`and p.country=${country}` : sql``} group by 1
        ), operating as (
          select e.competence_date as date, sum(e.amount_base) as amount from fin_entries e join fin_categories c on c.id=e.category_id
          where e.status <> 'canceled' and e.direction='out' and e.brand_id is not null and ${inBrands(sql`e.brand_id`, ids)}
            and e.competence_date between ${from}::date and ${to}::date and c.system_key in ('messages','payroll','team_commission')
            ${country ? sql`and e.country=${country}` : sql``} group by e.competence_date
        ), ai as (
          select (u.created_at at time zone 'UTC')::date as date, sum(u.cost_usd * coalesce(crm_rate_to_base('USD',(u.created_at at time zone 'UTC')::date),0)) as amount
          from ai_usage u join brands b on b.id=u.brand_id where u.brand_id is not null and ${inBrands(sql`u.brand_id`, ids)
            } and u.created_at >= ${from}::date and u.created_at < (${to}::date+1)
            ${country ? sql`and upper(b.settings->>'country')=${country}` : sql``} group by 1
        ), dates as (
          select date from ledger union select date from chargeback union select date from operating union select date from ai
        )
        select to_char(d.date,'YYYY-MM-DD') as d, coalesce(l.ggr,0)::text as ggr,
          (coalesce(l.net,0)-coalesce(c.amount,0)-coalesce(o.amount,0)-coalesce(a.amount,0))::text as net
        from dates d left join ledger l using(date) left join chargeback c using(date) left join operating o using(date) left join ai a using(date) order by d.date`);
      const result = {
        currency: base, from, to, scenario, pct, hasCreatorStudio: hasCreator, creatorRoyaltyPct: cpct.toFixed(2),
        totals: cascadeOut(totalScen),
        baseline: { royaltyCost: d2(totalAtual.royaltyCost), netProfit: d2(totalAtual.netProfit) },
        gain: d2(totalScen.netProfit.sub(totalAtual.netProfit)),
        gainPerMonth: d2(totalScen.netProfit.sub(totalAtual.netProfit).mul(30).div(daysBetween(from, to) + 1)),
        cascade: netProfitWaterfall({ ggr: totalScen.ggr, bonus: totalScen.bonusCost, royalty: totalScen.royaltyCost, paymentFees: totalScen.paymentFees,
          tax: totalScen.tax.add(totalScen.taxMinimumTopup), affiliateCommissions: totalScen.commissions, chargebacks: totalScen.chargebacks,
          messaging: totalScen.messagingCost, ai: totalScen.aiCost, payroll: totalScen.payrollCost }).stages.map((s) => ({ key: s.key, value: s.amount })),
        costAlerts: [] as { key: string; currentRatio: string; previousRatio: string; increasePct: string }[],
        comparison: null as null | { from: string; to: string; totals: ReturnType<typeof cascadeOut> },
        targetNetProfit: null as string | null,
        byCountry: reduceBy((g) => g.country, (g) => ({ country: g.country })),
        byBrand: reduceBy((g) => g.brandId, (g) => ({ brandId: g.brandId, brandName: brandName.get(g.brandId) ?? "" })),
        daily: daily.map((r) => ({ date: r.d, ggr: d2(r.ggr), netProfit: d2(r.net) })),
      };
      return result;
    });
    if (includeComparison) {
      const span = daysBetween(from, to) + 1;
      const previousTo = addDaysStr(from, -1), previousFrom = addDaysStr(previousTo, -(span - 1));
      const previous = await this.summary(user, { brandId: q.brandId, country, from: previousFrom, to: previousTo, scenario, pct }, false);
      result.comparison = { from: previousFrom, to: previousTo, totals: previous.totals };
      const costKeys = ["bonus", "tax", "payment", "royalty", "commissions", "chargebacks", "messaging", "ai", "payroll"] as const;
      const amountFor = (totals: typeof result.totals, key: typeof costKeys[number]) => Math.abs(Number(key === "bonus" ? totals.bonusCost : key === "tax" ? totals.tax : key === "payment" ? totals.paymentFees : key === "royalty" ? totals.royaltyCost : key === "commissions" ? totals.commissions : key === "chargebacks" ? totals.chargebacks : key === "messaging" ? totals.messagingCost : key === "ai" ? totals.aiCost : totals.payrollCost));
      result.costAlerts = costKeys.flatMap((key) => {
        const currentRatio = amountFor(result.totals, key) / Math.max(Math.abs(Number(result.totals.ggr)), 0.01);
        const previousRatio = amountFor(previous.totals, key) / Math.max(Math.abs(Number(previous.totals.ggr)), 0.01);
        const increase = previousRatio > 0 ? ((currentRatio - previousRatio) / previousRatio) * 100 : currentRatio > 0 ? 100 : 0;
        return increase >= 20 ? [{ key, currentRatio: currentRatio.toFixed(4), previousRatio: previousRatio.toFixed(4), increasePct: increase.toFixed(1) }] : [];
      });
      if (!q.brandId && !country && from.slice(0, 7) === to.slice(0, 7)) {
        result.targetNetProfit = await this.db.withTenant(user.tenantId, async (tx) => {
          const target = await one(tx, sql`select sum(case when c.kind='revenue' then b.amount_base else -b.amount_base end)::text as net
            from fin_budgets b join fin_categories c on c.id=b.category_id where b.period=${from.slice(0, 7)}`);
          return target?.net ?? null;
        });
      }
    }
    return result;
  }

  /** Evidência de cada degrau: consulta agregada e linhas de origem, sempre sob RLS/escopo de casas do usuário. */
  async waterfallEntries(user: SessionUser, q: { stage: string; brandId?: string; country?: string; from?: string; to?: string }) {
    const allowed = ["ggr", "bonus", "ngr", "tax", "payment", "royalty", "commissions", "chargebacks", "messaging", "ai", "payroll", "net"];
    if (!allowed.includes(q.stage)) throw badRequest("degrau inválido");
    const { from, to } = rangeOf(q);
    const country = q.country?.toUpperCase();
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      let query = "";
      let items: Row[] = [];
      if (q.stage === "chargebacks") {
        query = "transactions: kind = chargeback, status = registrado, período e casas selecionados";
        items = await rows(tx, sql`select t.id::text as id, to_char(t.occurred_at at time zone 'UTC','YYYY-MM-DD') as date, t.brand_id::text as brand_id,
          coalesce(t.amount_base,0)::text as amount, coalesce(t.method,'') as description, jsonb_build_object('table','transactions','id',t.id,'transactionId',t.transaction_id) as origin
          from transactions t join players p on p.id=t.player_id where ${inBrands(sql`t.brand_id`,ids)} and t.kind='chargeback' and t.status='registrado'
          and t.occurred_at >= ${from}::date and t.occurred_at < (${to}::date + 1) ${country ? sql`and p.country=${country}` : sql``} order by t.occurred_at desc limit 100`);
      } else if (q.stage === "messaging" || q.stage === "payroll") {
        const sys = q.stage === "messaging" ? "messages" : "payroll";
        query = `fin_entries: direction = out, system_key = ${sys}, competence_date no período, não cancelados`;
        items = await rows(tx, sql`select e.id::text as id, to_char(e.competence_date,'YYYY-MM-DD') as date, e.brand_id::text as brand_id, e.amount_base::text as amount,
          e.description, jsonb_build_object('table','fin_entries','id',e.id,'source',e.source,'sourceRef',e.source_ref) as origin
          from fin_entries e join fin_categories c on c.id=e.category_id where ${inBrands(sql`e.brand_id`,ids)} and e.brand_id is not null
          and e.direction='out' and e.status <> 'canceled' and c.system_key=${sys} and e.competence_date between ${from}::date and ${to}::date
          ${country ? sql`and e.country=${country}` : sql``} order by e.competence_date desc limit 100`);
      } else if (q.stage === "ai") {
        query = "ai_usage: custo_usd por chamada, associado à casa, no período";
        items = await rows(tx, sql`select u.id::text as id, to_char(u.created_at at time zone 'UTC','YYYY-MM-DD') as date, u.brand_id::text as brand_id,
          u.cost_usd::text as amount, u.fn as description, jsonb_build_object('table','ai_usage','id',u.id,'agentId',u.agent_id,'model',u.model) as origin
          from ai_usage u join brands b on b.id=u.brand_id where ${inBrands(sql`u.brand_id`,ids)}
          and u.created_at >= ${from}::date and u.created_at < (${to}::date + 1) ${country ? sql`and upper(b.settings->>'country')=${country}` : sql``}
          order by u.created_at desc limit 100`);
      } else {
        const col = q.stage === "bonus" ? "bonus_cost" : q.stage === "royalty" ? "royalty_cost" : q.stage === "payment" ? "payment_fees" : q.stage === "tax" ? "tax" : q.stage === "commissions" ? "commissions" : q.stage === "ggr" ? "ggr" : null;
        query = q.stage === "net" ? "player_profit_daily: saldo por dia/casa/país; custos adicionais em chargebacks, fin_entries e ai_usage" : q.stage === "ngr" ? "player_profit_daily: ggr - bonus_cost" : `player_profit_daily.${col}: consulta do ledger materializado`;
        if (q.stage === "net") {
          items = await rows(tx, sql`select min(date)::text as date, brand_id::text as brand_id, coalesce(country,'') as description,
            sum(net_profit)::text as amount, jsonb_build_object('table','player_profit_daily','brandId',brand_id,'from',min(date),'to',max(date)) as origin
            from player_profit_daily where ${inBrands(sql`brand_id`,ids)} and date between ${from}::date and ${to}::date ${country ? sql`and country=${country}` : sql``}
            group by brand_id,country order by sum(net_profit) desc limit 100`);
        } else {
          const amount = q.stage === "ngr" ? sql`sum(ggr-bonus_cost)` : sql.raw(`sum(${col})`);
          items = await rows(tx, sql`select date::text as date, brand_id::text as brand_id, ${country ? sql`${country}` : sql`country`} as description, ${amount}::text as amount,
            jsonb_build_object('table','player_profit_daily','brandId',brand_id,'date',date) as origin from player_profit_daily
            where ${inBrands(sql`brand_id`,ids)} and date between ${from}::date and ${to}::date ${country ? sql`and country=${country}` : sql``}
            group by date,brand_id,country order by date desc limit 100`);
        }
      }
      return { stage: q.stage, from, to, query, items: items.map((x) => ({ id: x.id ?? `${x.brand_id}:${x.date}`, date: x.date, brandId: x.brand_id, description: x.description ?? "", amount: x.amount, origin: x.origin })) };
    });
  }

  async players(user: SessionUser, q: { brandId?: string; country?: string; from?: string; to?: string; order?: string; page?: number; pageSize?: number; lossOnly?: boolean }) {
    const { from, to } = rangeOf(q);
    const worst = (q.order ?? "worst") !== "best";
    const pageSize = Math.min(Math.max(Math.floor(q.pageSize ?? 25) || 25, 1), 100);
    const page = Math.max(Math.floor(q.page ?? 1) || 1, 1);
    const country = q.country ? q.country.toUpperCase() : undefined;
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const base = (await one(tx, sql`select base_currency from tenants where id = ${user.tenantId}`))?.base_currency ?? "USD";
      const agg = sql`
        select player_id, brand_id, sum(stake) as stake, sum(ggr) as ggr, sum(bonus_cost) as bonus_cost, sum(royalty_cost) as royalty_cost, sum(payment_fees) as payment_fees,
               sum(tax) as tax, sum(commissions) as commissions, sum(net_profit) as net_profit
        from player_profit_daily where ${inBrands(sql`brand_id`, ids)} and date between ${from}::date and ${to}::date ${country ? sql`and country = ${country}` : sql``}
        group by player_id, brand_id ${q.lossOnly ? sql`having sum(net_profit) < 0` : sql``}`;
      const total = (await one(tx, sql`select count(*)::int as n from (${agg}) a`))?.n ?? 0;
      const r = await rows(tx, sql`
        select a.player_id, a.brand_id::text as brand_id, p.external_id, p.name, p.country, p.phone_last4, p.tags, a.stake::text as stake, a.ggr::text as ggr, a.bonus_cost::text as bonus_cost,
               a.royalty_cost::text as royalty_cost, a.payment_fees::text as payment_fees, a.tax::text as tax, a.commissions::text as commissions, a.net_profit::text as net_profit
        from (${agg}) a join players p on p.id = a.player_id
        order by a.net_profit ${worst ? sql`asc` : sql`desc`}, a.player_id limit ${pageSize} offset ${(page - 1) * pageSize}`);
      const bn = new Map(brands.map((b) => [b.id, b.name]));
      return {
        currency: base, from, to, page, pageSize, total,
        items: r.map((x) => ({
          playerId: x.player_id, brandId: x.brand_id, brandName: bn.get(x.brand_id) ?? "", externalId: x.external_id, name: x.name, country: x.country,
          phoneMasked: x.phone_last4 ? `••••${x.phone_last4}` : null, tags: x.tags ?? [], semBonus: (x.tags ?? []).includes("sem_bonus"),
          stake: d2(x.stake), ggr: d2(x.ggr), bonusCost: d2(x.bonus_cost), royaltyCost: d2(x.royalty_cost), paymentFees: d2(x.payment_fees), tax: d2(x.tax),
          commissions: d2(x.commissions), netProfit: d2(x.net_profit),
        })),
      };
    });
  }

  async games(user: SessionUser, q: { brandId?: string; country?: string; from?: string; to?: string }) {
    const { from, to } = rangeOf(q);
    const country = q.country ? q.country.toUpperCase() : undefined;
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const { base, cfg } = await this.baseInfo(tx, user.tenantId);
      const r = await rows(tx, sql`
        select g.game_id, g.provider, sum(g.stake)::text as stake, sum(g.payout)::text as payout, sum(g.ggr)::text as ggr, sum(g.royalty_cost)::text as royalty, sum(g.net)::text as net, sum(g.bets_count)::int as bets
        from game_profit_daily g where ${inBrands(sql`g.brand_id`, ids)} and g.date between ${from}::date and ${to}::date ${country ? sql`and g.country = ${country}` : sql``}
        group by g.game_id, g.provider order by sum(g.royalty_cost) desc, g.game_id`);
      const provRows = await rows(tx, sql`select id::text as id, provider, name, royalty_pct::text as pct, is_creator_studio, prioritized from cost_providers`);
      const pv = new Map(provRows.map((p) => [normProvider(p.provider), p]));
      const gm = new Map((await rows(tx, sql`select game_id, name, rtp::text as rtp from cost_games`)).map((g) => [g.game_id, g]));
      const items = r.map((x) => {
        const p = pv.get(x.provider);
        const eff = p ? p.pct : cfg.defaultRoyaltyPct.toFixed(4);
        return {
          gameId: x.game_id, gameName: gm.get(x.game_id)?.name ?? null, rtp: gm.get(x.game_id)?.rtp ?? null, provider: x.provider, providerId: p?.id ?? null, providerName: p?.name ?? x.provider,
          royaltyPct: Dec.of(eff).toFixed(2), creatorStudio: !!p?.is_creator_studio, prioritized: !!p?.prioritized, knownProvider: !!p,
          stake: d2(x.stake), payout: d2(x.payout), ggr: d2(x.ggr), royaltyCost: d2(x.royalty), net: d2(x.net), betsCount: x.bets,
        };
      });
      return { currency: base, from, to, items };
    });
  }

  /** Aplica a tag `sem_bonus` (mecanismo de tags do jogador) a quem da prejuizo. */
  async tagPlayers(user: SessionUser, playerIds: string[], tag: string, ip?: string) {
    if (!can(user, "players.write")) throw forbidden("sem permissao para editar jogadores");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`select id, brand_id from players where id = any(${arr(playerIds)}::uuid[])`);
      const okIds = r.filter((p) => allowedBrand(user, p.brand_id)).map((p) => p.id);
      const upd = okIds.length
        ? await rows(tx, sql`update players set tags = array_append(tags, ${tag}), updated_at = now() where id = any(${arr(okIds)}::uuid[]) and not (${tag} = any(tags)) returning id`)
        : [];
      await this.audit.log(tx, user.tenantId, user, "profit.tag_players", { type: "player" }, { tag, requested: playerIds.length, tagged: upd.length }, ip);
      return { tag, requested: playerIds.length, tagged: upd.length, alreadyHadTag: okIds.length - upd.length };
    });
  }
}
