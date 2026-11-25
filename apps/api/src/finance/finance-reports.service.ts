import { Injectable } from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { rows, one, type Tx } from "../db/db.service.js";
import { badRequest } from "../common/http.js";
import { FinanceService, PERIOD, iso } from "./finance.service.js";
import { addDays, addPeriods, buildDre, convert, lastDayOf, parseDay, periodsBetween, remainingOf, round2, toCsv, ymd, type Dre, type DreInput } from "./fin-math.js";

export interface DreFilter { brandId?: string; country?: string; costCenterId?: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bucketOf = (d: string, g: string) => {
  if (g === "month") return d.slice(0, 7);
  if (g === "week") { const x = parseDay(d); const w = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - w); return ymd(x); }
  return d;
};

export function compareDre(cur: Dre, prev: Dre) {
  const key = (k: string, l: { categoryId: string }) => `${k}:${l.categoryId}`;
  const m = new Map<string, { kind: string; code: string; name: string; current: number; previous: number }>();
  for (const [kind, a, b] of [["revenue", cur.revenue, prev.revenue], ["cost", cur.costs, prev.costs], ["expense", cur.expenses, prev.expenses]] as const) {
    for (const l of a) m.set(key(kind, l), { kind, code: l.code, name: l.name, current: l.amount, previous: 0 });
    for (const l of b) { const x = m.get(key(kind, l)) ?? { kind, code: l.code, name: l.name, current: 0, previous: 0 }; x.previous = l.amount; m.set(key(kind, l), x); }
  }
  const fin = (x: { current: number; previous: number }) => ({ ...x, delta: round2(x.current - x.previous), deltaPct: x.previous !== 0 ? round2(((x.current - x.previous) / Math.abs(x.previous)) * 100) : null });
  const tot = (c: number, p: number) => fin({ current: c, previous: p });
  return {
    lines: [...m.values()].sort((a, b) => a.code.localeCompare(b.code)).map((x) => ({ ...x, ...fin(x) })),
    totals: { revenue: tot(cur.totals.revenue, prev.totals.revenue), costs: tot(cur.totals.costs, prev.totals.costs), grossProfit: tot(cur.totals.grossProfit, prev.totals.grossProfit),
      expenses: tot(cur.totals.expenses, prev.totals.expenses), netProfit: tot(cur.totals.netProfit, prev.totals.netProfit) },
  };
}

@Injectable()
export class FinanceReportsService {
  constructor(private readonly fin: FinanceService, private readonly moduleRef: ModuleRef) {}

  private whereDims(f: DreFilter) {
    const w = [sql`true`];
    if (f.brandId && UUID.test(f.brandId)) w.push(sql`e.brand_id = ${f.brandId}::uuid`);
    if (f.country && /^[A-Za-z]{2}$/.test(f.country)) w.push(sql`e.country = ${f.country.toUpperCase()}`);
    if (f.costCenterId && UUID.test(f.costCenterId)) w.push(sql`e.cost_center_id = ${f.costCenterId}::uuid`);
    return sql.join(w, sql` and `);
  }

  /** Linhas por mes e categoria (valor liquido com o sinal da categoria), em moeda base, por competencia. */
  private async dreRows(tx: Tx, from: string, to: string, f: DreFilter, split?: "brand" | "country"): Promise<(DreInput & { dim: string | null })[]> {
    const dim = split === "brand" ? sql`e.brand_id::text` : split === "country" ? sql`e.country` : sql`null::text`;
    const r = await rows(tx, sql`
      select to_char(e.competence_date, 'YYYY-MM') as month, ${dim} as dim, c.id as category_id, c.kind, c.code, c.name, c.sort,
        sum(case when e.direction = (case c.kind when 'revenue' then 'in' else 'out' end) then e.amount_base else -e.amount_base end)::text as net
      from fin_entries e join fin_categories c on c.id = e.category_id
      where e.status <> 'canceled' and e.competence_date >= ${from + "-01"}::date and e.competence_date <= ${lastDayOf(to)}::date and ${this.whereDims(f)}
      group by 1, 2, c.id, c.kind, c.code, c.name, c.sort`);
    return r.map((x) => ({ month: x.month, dim: x.dim, categoryId: x.category_id, kind: x.kind, code: x.code, name: x.name, sort: x.sort, net: Number(x.net) }));
  }

  async dre(user: SessionUser, q: { from?: string; to?: string; brandId?: string; country?: string; costCenterId?: string; by?: string }) {
    const to = q.to && PERIOD.test(q.to) ? q.to : this.fin.today().slice(0, 7);
    const from = q.from && PERIOD.test(q.from) ? q.from : addPeriods(to, -2);
    if (from > to) throw badRequest("periodo inicial maior que o final");
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      await this.fin.ensureDefaults(tx, user.tenantId);
      const f: DreFilter = { brandId: q.brandId, country: q.country, costCenterId: q.costCenterId };
      const all = await this.dreRows(tx, addPeriods(from, -1), to, f);
      const months = periodsBetween(from, to);
      const byMonth: Record<string, Dre> = {};
      for (const m of [addPeriods(from, -1), ...months]) byMonth[m] = buildDre(all.filter((r) => r.month === m));
      const total = buildDre(all.filter((r) => r.month >= from));
      const prevOfTo = byMonth[addPeriods(to, -1)] ?? buildDre([]);
      let split: { key: string; label: string; dre: Dre }[] | null = null;
      if (q.by === "brand" || q.by === "country") {
        const sr = (await this.dreRows(tx, from, to, f, q.by));
        const keys = [...new Set(sr.map((r) => r.dim ?? ""))];
        const names = new Map((await rows(tx, sql`select id::text as id, name from brands`)).map((b) => [b.id as string, b.name as string]));
        split = keys.map((k) => ({ key: k, label: k ? (q.by === "brand" ? names.get(k) ?? k : k) : "", dre: buildDre(sr.filter((r) => (r.dim ?? "") === k)) }));
      }
      return {
        baseCurrency: await this.fin.baseCurrency(tx, user.tenantId), from, to, months: months.map((m) => ({ month: m, dre: byMonth[m]! })), total,
        compare: { period: to, previousPeriod: addPeriods(to, -1), ...compareDre(byMonth[to]!, prevOfTo) }, split,
      };
    });
  }

  /** Orcado x realizado de um mes (moeda base). Filtros por casa/pais valem tambem para o orcamento via centro de custo. */
  async budgetVsActual(user: SessionUser, q: { period?: string; brandId?: string; country?: string; costCenterId?: string }) {
    const period = q.period && PERIOD.test(q.period) ? q.period : this.fin.today().slice(0, 7);
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      await this.fin.ensureDefaults(tx, user.tenantId);
      const f: DreFilter = { brandId: q.brandId, country: q.country, costCenterId: q.costCenterId };
      const actual = await this.dreRows(tx, period, period, f);
      const w = [sql`b.period = ${period}`];
      if (q.costCenterId && UUID.test(q.costCenterId)) w.push(sql`b.cost_center_id = ${q.costCenterId}::uuid`);
      if (q.brandId && UUID.test(q.brandId)) w.push(sql`cc.brand_id = ${q.brandId}::uuid`);
      if (q.country && /^[A-Za-z]{2}$/.test(q.country)) w.push(sql`cc.country = ${q.country.toUpperCase()}`);
      const bud = await rows(tx, sql`select b.category_id, sum(b.amount_base)::text as amount from fin_budgets b left join fin_cost_centers cc on cc.id = b.cost_center_id where ${sql.join(w, sql` and `)} group by 1`);
      const cats = await rows(tx, sql`select id, code, name, names, kind, sort from fin_categories where active order by sort, code`);
      const aMap = new Map(actual.map((r) => [r.categoryId, r.net])), bMap = new Map(bud.map((r) => [r.category_id as string, Number(r.amount)]));
      const lines = cats.filter((c) => aMap.has(c.id) || bMap.has(c.id)).map((c) => {
        const a = round2(aMap.get(c.id) ?? 0), b = round2(bMap.get(c.id) ?? 0);
        return { categoryId: c.id, code: c.code, name: c.name, names: c.names, kind: c.kind, budget: b, actual: a, diff: round2(a - b), diffPct: b !== 0 ? round2(((a - b) / b) * 100) : null };
      });
      const sum = (k: string, key: "budget" | "actual") => round2(lines.filter((l) => l.kind === k).reduce((s, l) => s + l[key], 0));
      const net = (key: "budget" | "actual") => round2(sum("revenue", key) - sum("cost", key) - sum("expense", key));
      return { period, baseCurrency: await this.fin.baseCurrency(tx, user.tenantId), lines, totals: { budgetNet: net("budget"), actualNet: net("actual") } };
    });
  }

  // ------------------------------------------------------------------ saldo por conta e fluxo de caixa
  async balances(tx: Tx, tenantId: string, asOf: string, accountId?: string) {
    const base = await this.fin.baseCurrency(tx, tenantId);
    const r = await rows(tx, sql`
      select a.id, a.name, a.kind, a.currency, a.active, a.opening_balance::text as opening, to_char(a.opening_date,'YYYY-MM-DD') as opening_date,
        coalesce(sum(case when s.direction = 'in' then s.account_amount else -s.account_amount end) filter (where s.paid_on >= a.opening_date and s.paid_on <= ${asOf}::date), 0)::text as moves
      from fin_accounts a left join fin_settlements s on s.account_id = a.id and s.voided_at is null
      ${accountId && UUID.test(accountId) ? sql`where a.id = ${accountId}::uuid` : sql``}
      group by a.id order by a.name`);
    const out = [];
    for (const a of r) {
      const balance = round2(Number(a.opening) + Number(a.moves));
      let balanceBase: number | null = null;
      try { balanceBase = convert(balance, await this.fin.rate(tx, base, a.currency, asOf)); } catch { balanceBase = null; }
      out.push({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, active: a.active, balance, balanceBase });
    }
    return { baseCurrency: base, accounts: out, totalBase: round2(out.reduce((s, x) => s + (x.balanceBase ?? 0), 0)) };
  }
  accountBalances(user: SessionUser, asOf?: string) {
    return this.fin.db.withTenant(user.tenantId, (tx) => this.balances(tx, user.tenantId, asOf ?? this.fin.today()));
  }

  private async withdrawalForecast(user: SessionUser, tx: Tx, base: string, today: string): Promise<number> {
    try {
      const { LiquidityService } = await import("../liquidity/liquidity.service.js");
      const liq = this.moduleRef.get(LiquidityService, { strict: false });
      if (!liq) return 0;
      const radar = await liq.radar(user, {}) as { channels?: { currency: string; forecast: { next7d: { expected: number } } | null }[] };
      let total = 0;
      for (const c of radar.channels ?? []) {
        if (!c.forecast) continue;
        total += convert(c.forecast.next7d.expected, await this.fin.rate(tx, base, c.currency, today));
      }
      return round2(total);
    } catch { return 0; }
  }

  async cashflow(user: SessionUser, q: { from?: string; to?: string; group?: string; accountId?: string; brandId?: string }) {
    const today = this.fin.today();
    const from = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : addDays(today, -30);
    const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : addDays(today, 60);
    if (from > to) throw badRequest("periodo inicial maior que o final");
    const g = q.group === "week" || q.group === "month" ? q.group : "day";
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const cfg = await this.fin.config(tx);
      const base = await this.fin.baseCurrency(tx, user.tenantId);
      const accSql = q.accountId && UUID.test(q.accountId) ? sql`and s.account_id = ${q.accountId}::uuid` : sql``;
      const brSql = q.brandId && UUID.test(q.brandId) ? sql`and e.brand_id = ${q.brandId}::uuid` : sql``;
      const real = await rows(tx, sql`select to_char(s.paid_on,'YYYY-MM-DD') as d, s.direction, sum(s.amount_base)::text as v from fin_settlements s join fin_entries e on e.id = s.entry_id
        where s.voided_at is null and s.paid_on between ${from}::date and ${to}::date ${accSql} ${brSql} group by 1, 2`);
      const open = await rows(tx, sql`select to_char(greatest(coalesce(e.due_date, e.competence_date), ${today}::date),'YYYY-MM-DD') as d, e.direction,
          sum(e.amount_base - round(e.paid_amount * e.fx_rate, 2))::text as v
        from fin_entries e where e.status = 'open' and e.cash and e.paid_amount < e.amount ${brSql}
          ${q.accountId && UUID.test(q.accountId) ? sql`and (e.account_id = ${q.accountId}::uuid or e.account_id is null)` : sql``}
          and greatest(coalesce(e.due_date, e.competence_date), ${today}::date) between ${from}::date and ${to}::date group by 1, 2`);
      const buckets = new Map<string, { bucket: string; realizedIn: number; realizedOut: number; forecastIn: number; forecastOut: number; withdrawals: number }>();
      const get = (d: string) => { const b = bucketOf(d, g); if (!buckets.has(b)) buckets.set(b, { bucket: b, realizedIn: 0, realizedOut: 0, forecastIn: 0, forecastOut: 0, withdrawals: 0 }); return buckets.get(b)!; };
      for (const r of real) { const b = get(r.d); if (r.direction === "in") b.realizedIn = round2(b.realizedIn + Number(r.v)); else b.realizedOut = round2(b.realizedOut + Number(r.v)); }
      for (const r of open) { const b = get(r.d); if (r.direction === "in") b.forecastIn = round2(b.forecastIn + Number(r.v)); else b.forecastOut = round2(b.forecastOut + Number(r.v)); }
      let wdTotal = 0;
      if (cfg.includeWithdrawalForecast) {
        wdTotal = await this.withdrawalForecast(user, tx, base, today);
        for (let i = 0; i < 7; i++) { const d = addDays(today, i); if (d >= from && d <= to) get(d).withdrawals = round2(get(d).withdrawals + wdTotal / 7); }
      }
      const opening = await this.balances(tx, user.tenantId, addDays(from, -1), q.accountId);
      let run = opening.totalBase;
      const series = [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket)).map((b) => {
        const net = round2(b.realizedIn - b.realizedOut + b.forecastIn - b.forecastOut - b.withdrawals);
        run = round2(run + net);
        return { ...b, net, balance: run };
      });
      const sum = (k: "realizedIn" | "realizedOut" | "forecastIn" | "forecastOut" | "withdrawals") => round2(series.reduce((s, x) => s + x[k], 0));
      return {
        baseCurrency: base, from, to, group: g, openingBalance: opening.totalBase, series, includeWithdrawalForecast: cfg.includeWithdrawalForecast, withdrawalForecast7d: wdTotal,
        totals: { realizedIn: sum("realizedIn"), realizedOut: sum("realizedOut"), forecastIn: sum("forecastIn"), forecastOut: sum("forecastOut"), withdrawals: sum("withdrawals") }, closingBalance: run,
      };
    });
  }

  // ------------------------------------------------------------------ resumo
  async summary(user: SessionUser) {
    const today = this.fin.today();
    const period = today.slice(0, 7);
    const dre = await this.dre(user, { from: addPeriods(period, -5), to: period });
    const bal = await this.accountBalances(user);
    const alerts = await this.fin.alerts(user);
    return this.fin.db.withTenant(user.tenantId, async (tx) => {
      const open = await rows(tx, sql`select direction, count(*)::int as n, coalesce(sum(amount_base - round(paid_amount * fx_rate, 2)), 0)::text as v from fin_entries
        where status = 'open' and cash and paid_amount < amount group by 1`);
      const o = (d: string) => open.find((x) => x.direction === d);
      const closed = (await rows(tx, sql`select period from fin_periods order by period desc limit 1`))[0]?.period ?? null;
      return {
        baseCurrency: dre.baseCurrency, period, month: dre.months.find((m) => m.month === period)?.dre.totals ?? buildDre([]).totals,
        trend: dre.months.map((m) => ({ month: m.month, revenue: m.dre.totals.revenue, netProfit: m.dre.totals.netProfit })),
        payables: { count: o("out")?.n ?? 0, totalBase: Number(o("out")?.v ?? 0) }, receivables: { count: o("in")?.n ?? 0, totalBase: Number(o("in")?.v ?? 0) },
        cash: { totalBase: bal.totalBase, accounts: bal.accounts }, alerts: { overdue: alerts.overdue.length, dueSoon: alerts.dueSoon.length, alertDays: alerts.alertDays }, lastClosedPeriod: closed,
      };
    });
  }

  // ------------------------------------------------------------------ CSV
  async exportCsv(user: SessionUser, q: Record<string, string | undefined>): Promise<{ name: string; csv: string }> {
    const type = q.type ?? "entries";
    if (type === "entries" || type === "payables" || type === "receivables") {
      const r = await this.fin.listEntries(user, { ...q, direction: type === "payables" ? "out" : type === "receivables" ? "in" : q.direction, limit: 2000 });
      return { name: `financeiro-${type}.csv`, csv: toCsv(["id", "direcao", "descricao", "categoria", "centro_custo", "parte", "moeda", "valor", "valor_base", "competencia", "vencimento", "pago", "saldo", "status", "origem"],
        r.items.map((e) => [e.id, e.direction, e.description, e.categoryName, e.costCenterName, e.partyName, e.currency, e.amount, e.amountBase, e.competenceDate, e.dueDate, e.paidAmount, e.remaining, e.status, e.source ?? "manual"])) };
    }
    if (type === "dre") {
      const d = await this.dre(user, q);
      const lines: unknown[][] = [];
      const add = (label: string, pick: (x: Dre) => number) => lines.push([label, ...d.months.map((m) => pick(m.dre)), pick(d.total)]);
      const cats = [...new Map([...d.total.revenue, ...d.total.costs, ...d.total.expenses].map((l) => [l.categoryId, l])).values()];
      const val = (x: Dre, id: string) => [...x.revenue, ...x.costs, ...x.expenses].find((l) => l.categoryId === id)?.amount ?? 0;
      const head = (t: string) => lines.push([t]);
      head("(+) Receita"); for (const c of d.total.revenue) add(`${c.code} ${c.name}`, (x) => val(x, c.categoryId));
      add("Receita total", (x) => x.totals.revenue);
      head("(-) Custos"); for (const c of d.total.costs) add(`${c.code} ${c.name}`, (x) => val(x, c.categoryId));
      add("Lucro bruto", (x) => x.totals.grossProfit);
      head("(-) Despesas"); for (const c of d.total.expenses) add(`${c.code} ${c.name}`, (x) => val(x, c.categoryId));
      add("Lucro liquido", (x) => x.totals.netProfit);
      void cats;
      return { name: `financeiro-dre-${d.from}-${d.to}.csv`, csv: toCsv(["linha", ...d.months.map((m) => m.month), "total"], lines) };
    }
    if (type === "cashflow") {
      const c = await this.cashflow(user, q);
      return { name: "financeiro-fluxo-caixa.csv", csv: toCsv(["periodo", "entradas_realizadas", "saidas_realizadas", "entradas_previstas", "saidas_previstas", "saques_previstos", "liquido", "saldo"],
        c.series.map((s) => [s.bucket, s.realizedIn, s.realizedOut, s.forecastIn, s.forecastOut, s.withdrawals, s.net, s.balance])) };
    }
    if (type === "budget") {
      const b = await this.budgetVsActual(user, q);
      return { name: `financeiro-orcamento-${b.period}.csv`, csv: toCsv(["codigo", "categoria", "tipo", "orcado", "realizado", "diferenca", "diferenca_pct"], b.lines.map((l) => [l.code, l.name, l.kind, l.budget, l.actual, l.diff, l.diffPct])) };
    }
    throw badRequest("tipo de exportacao invalido");
  }
}
void one; void iso; void remainingOf;
