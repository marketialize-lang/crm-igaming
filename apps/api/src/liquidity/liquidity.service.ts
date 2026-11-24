import { Injectable, Logger } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, rows, one, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { badRequest, iso, notFound } from "../common/http.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { brandScope, inBrands, moneyOf, money2, round4, UUID } from "../money/common.js";
import {
  buildSlotTable, estimateBalance, historyDays, HORIZON_HOURS, HOUR_MS, outflowSeries, projectBalance, redistribute, round2, shouldAlert, suggestedTopup, weeklyExpected,
  type Outflow, type Projection, type SlotTable,
} from "./forecast.js";

// ------------------------------------------------------------------ esquemas
const methods = z.array(z.string().trim().toLowerCase().min(1).max(64)).max(30);
const money = z.number().min(0).max(1e13);
export const channelCreateSchema = z.object({
  brandId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  matchMethods: methods.default([]),
  country: z.string().trim().length(2).toUpperCase().nullable().optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,10}$/),
  floor: money.default(0),
  perWithdrawalLimit: money.positive().nullable().optional(),
  dailyLimit: money.positive().nullable().optional(),
  active: z.boolean().default(true),
  balance: money.nullable().optional(),
});
export const channelPatchSchema = channelCreateSchema.omit({ brandId: true, balance: true }).partial();
export const balanceSchema = z.object({ balance: money });
export const topupSchema = z.object({ amount: z.number().positive().max(1e13), at: z.string().datetime({ offset: true }).optional(), note: z.string().trim().max(500).optional() });
export const payoutSettingsSchema = z.object({
  alertHours: z.number().int().min(1).max(168), windowHours: z.number().int().min(1).max(168), weeks: z.number().int().min(4).max(8),
  minHistoryDays: z.number().int().min(14).max(90), bigwinThreshold: money, bigwinFactor: z.number().min(0).max(1),
  stressPromoPct: z.number().min(0).max(1000), notify: z.boolean(),
}).partial();

export interface PayoutSettings {
  alertHours: number; windowHours: number; weeks: number; minHistoryDays: number; bigwinThreshold: number; bigwinFactor: number; stressPromoPct: number; notify: boolean;
}
export interface Stress { promoPct: number; offline: string[] }
const NO_STRESS: Stress = { promoPct: 0, offline: [] };

/** Atribui cada saque ao canal (o 1o cadastrado) cujo metodo/gateway casa com o do evento; valor na moeda do canal (outra moeda: base). */
const CH = sql`join lateral (select c.id, c.currency, c.per_withdrawal_limit from payout_channels c where c.brand_id = t.brand_id
  and (lower(t.method) = any(c.match_methods) or lower(t.gateway) = any(c.match_methods)) order by c.created_at, c.id limit 1) c on true`;
const AMT = sql`(case when t.currency is null or t.currency = c.currency then t.amount else coalesce(t.amount_base, 0) end)::float8`;
const N = (d: Date) => sql`${d.toISOString()}::timestamptz`;

export interface ChannelView {
  id: string; brandId: string; brandName: string; name: string; matchMethods: string[]; country: string | null; currency: string; active: boolean;
  floor: number; perWithdrawalLimit: number | null; dailyLimit: number | null;
  balance: { value: number | null; kind: "informado" | "evento" | "estimado" | "sem_dado"; informed: number | null; informedAt: string | null; topupsSince: number; paidSince: number; negative: boolean };
  history: { days: number; minDays: number; sufficient: boolean };
  pending: { count: number; amount: number; oldestSeconds: number; overPerWithdrawalLimit: number };
  paid24h: number; dailyLimitUsedPct: number | null;
  offline: boolean;
  forecast: null | {
    next24h: { expected: number; p90: number }; next7d: { expected: number; p90: number };
    zeroAtExpected: string | null; zeroAtP90: string | null; floorAtExpected: string | null; floorAtP90: string | null;
    hoursToFloor: number | null; suggestedTopup: number; bigwin: { expected: number; high: number };
    series: { t: string; exp: number; p90: number }[];
  };
  alternatives: { id: string; name: string; spare: number }[];
  kpis: { medianPaySeconds: number | null; firstTrySuccess: number | null; paid: number; refused: number; redeposit: Redeposit };
  /** uso interno */
  _out?: Outflow; _proj?: Projection | null; _alert?: { crossAt: Date; hours: number } | null;
}
interface Redeposit { onTime: { n: number; redeposited: number; rate: number | null }; late: { n: number; redeposited: number; rate: number | null } }

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

@Injectable()
export class LiquidityService {
  private readonly log = new Logger("Liquidity");
  private lastRun = 0;
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  // ------------------------------------------------------------------ configuracao
  async settings(tx: Tx, tenantId: string): Promise<PayoutSettings> {
    await tx.execute(sql`insert into payout_settings (tenant_id) values (${tenantId}) on conflict do nothing`);
    const r = (await one(tx, sql`select * from payout_settings`))!;
    return {
      alertHours: r.alert_hours, windowHours: r.window_hours, weeks: r.weeks, minHistoryDays: r.min_history_days,
      bigwinThreshold: Number(r.bigwin_threshold), bigwinFactor: Number(r.bigwin_factor), stressPromoPct: Number(r.stress_promo_pct), notify: r.notify,
    };
  }
  getSettings(user: SessionUser) { return this.db.withTenant(user.tenantId, (tx) => this.settings(tx, user.tenantId)); }
  async putSettings(user: SessionUser, b: z.infer<typeof payoutSettingsSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.settings(tx, user.tenantId);
      await tx.execute(sql`update payout_settings set
        alert_hours = coalesce(${b.alertHours ?? null}, alert_hours), window_hours = coalesce(${b.windowHours ?? null}, window_hours), weeks = coalesce(${b.weeks ?? null}, weeks),
        min_history_days = coalesce(${b.minHistoryDays ?? null}, min_history_days), bigwin_threshold = coalesce(${b.bigwinThreshold ?? null}, bigwin_threshold),
        bigwin_factor = coalesce(${b.bigwinFactor ?? null}, bigwin_factor), stress_promo_pct = coalesce(${b.stressPromoPct ?? null}, stress_promo_pct),
        notify = coalesce(${b.notify ?? null}, notify), updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "payout.settings", { type: "tenant", id: user.tenantId }, b, ip);
      return this.settings(tx, user.tenantId);
    });
  }

  // ------------------------------------------------------------------ canais (CRUD)
  private async loadChannel(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("canal");
    const c = await one(tx, sql`select * from payout_channels where id = ${id}`);
    if (!c || !allowedBrand(user, c.brand_id)) throw notFound("canal");
    return c;
  }

  async createChannel(user: SessionUser, b: z.infer<typeof channelCreateSchema>, ip?: string) {
    if (!allowedBrand(user, b.brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!(await one(tx, sql`select 1 from brands where id = ${b.brandId}`))) throw notFound("casa");
      if (await one(tx, sql`select 1 from payout_channels where brand_id = ${b.brandId} and lower(name) = ${b.name.toLowerCase()}`)) throw badRequest("ja existe um canal com este nome nesta casa");
      const now = clockNow();
      const methodsList = [...new Set([...b.matchMethods])];
      const r = await one(tx, sql`
        insert into payout_channels (tenant_id, brand_id, name, match_methods, country, currency, floor_amount, per_withdrawal_limit, daily_limit, active, balance, balance_at, balance_source)
        values (${user.tenantId}, ${b.brandId}, ${b.name}, ${arr(methodsList)}::text[], ${b.country ?? null}, ${b.currency}, ${b.floor}, ${b.perWithdrawalLimit ?? null}, ${b.dailyLimit ?? null}, ${b.active},
                ${b.balance ?? null}, ${b.balance == null ? null : now}, ${b.balance == null ? null : "manual"}) returning id`);
      await this.audit.log(tx, user.tenantId, user, "payout.channel_create", { type: "payout_channel", id: r!.id }, { name: b.name, brandId: b.brandId }, ip);
      return { id: r!.id as string };
    });
  }

  /** Canais padrao (PIX, e-wallet, USDT) com os metodos mais comuns: ponto de partida para o dono ajustar. Nao repete o que ja existe. */
  async createDefaults(user: SessionUser, brandId: string, ip?: string) {
    if (!allowedBrand(user, brandId)) throw notFound("casa");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const b = await one(tx, sql`select id, settings from brands where id = ${brandId}`);
      if (!b) throw notFound("casa");
      const cur = ((b.settings as { currency?: string } | null)?.currency || "USD").toUpperCase();
      const defs = [
        { name: "PIX", m: ["pix"], currency: cur }, { name: "E-wallet", m: ["gcash", "maya", "ewallet", "paypal"], currency: cur }, { name: "USDT", m: ["usdt", "usdt-trc20", "usdt-erc20"], currency: cur },
      ];
      let created = 0;
      for (const d of defs) {
        const r = await one(tx, sql`insert into payout_channels (tenant_id, brand_id, name, match_methods, currency) values (${user.tenantId}, ${brandId}, ${d.name}, ${arr(d.m)}::text[], ${d.currency})
          on conflict (brand_id, name) do nothing returning id`);
        if (r) created++;
      }
      await this.audit.log(tx, user.tenantId, user, "payout.channel_defaults", { type: "brand", id: brandId }, { created }, ip);
      return { created };
    });
  }

  async patchChannel(user: SessionUser, id: string, b: z.infer<typeof channelPatchSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.loadChannel(tx, user, id);
      if (b.name && (await one(tx, sql`select 1 from payout_channels where brand_id = ${c.brand_id} and lower(name) = ${b.name.toLowerCase()} and id <> ${id}`))) throw badRequest("ja existe um canal com este nome nesta casa");
      const has = (k: keyof typeof b) => b[k] !== undefined;
      await tx.execute(sql`update payout_channels set
        name = ${has("name") ? b.name! : c.name},
        match_methods = ${arr(has("matchMethods") ? [...new Set(b.matchMethods!)] : c.match_methods)}::text[],
        country = ${has("country") ? b.country ?? null : c.country},
        currency = ${has("currency") ? b.currency! : c.currency},
        floor_amount = ${has("floor") ? b.floor! : c.floor_amount},
        per_withdrawal_limit = ${has("perWithdrawalLimit") ? b.perWithdrawalLimit ?? null : c.per_withdrawal_limit},
        daily_limit = ${has("dailyLimit") ? b.dailyLimit ?? null : c.daily_limit},
        active = ${has("active") ? b.active! : c.active}, updated_at = now() where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "payout.channel_update", { type: "payout_channel", id }, b, ip);
      return { id, ok: true };
    });
  }

  async deleteChannel(user: SessionUser, id: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.loadChannel(tx, user, id);
      await tx.execute(sql`delete from payout_channels where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "payout.channel_delete", { type: "payout_channel", id }, { name: c.name }, ip);
      return { id, ok: true };
    });
  }

  /** Saldo informado pelo dono: vira a nova ancora (recargas e saques pagos contam a partir de agora). */
  async setBalance(user: SessionUser, id: string, b: z.infer<typeof balanceSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadChannel(tx, user, id);
      await tx.execute(sql`update payout_channels set balance = ${b.balance.toFixed(2)}::numeric, balance_at = ${clockNow()}, balance_source = 'manual', updated_at = now() where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "payout.balance_set", { type: "payout_channel", id }, { balance: b.balance }, ip);
      return { id, ok: true };
    });
  }

  async addTopup(user: SessionUser, id: string, b: z.infer<typeof topupSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadChannel(tx, user, id);
      const now = clockNow();
      const at = b.at ? new Date(b.at) : now;
      if (at.getTime() > now.getTime() + 10 * 60_000) throw badRequest("a data da recarga nao pode estar no futuro");
      const r = await one(tx, sql`insert into payout_topups (tenant_id, channel_id, amount, at, note, created_by) values (${user.tenantId}, ${id}, ${b.amount.toFixed(2)}::numeric, ${at}, ${b.note ?? null}, ${user.id}) returning id`);
      await this.audit.log(tx, user.tenantId, user, "payout.topup", { type: "payout_channel", id }, { amount: b.amount, at: at.toISOString() }, ip);
      return { id: r!.id as string, ok: true };
    });
  }

  async listTopups(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadChannel(tx, user, id);
      const r = await rows(tx, sql`select id, amount, at, note from payout_topups where channel_id = ${id} order by at desc limit 50`);
      return { items: r.map((x) => ({ id: x.id, amount: money2(x.amount), at: iso(x.at), note: x.note })) };
    });
  }

  // ------------------------------------------------------------------ calculo
  /** Visao de todos os canais das casas pedidas (com previsao, KPIs e, se pedido, cenario de estresse). */
  async compute(tx: Tx, tenantId: string, brands: { id: string; name: string; settings: any }[], cfg: PayoutSettings, now: Date, stress: Stress = NO_STRESS, kpiDays = 30): Promise<ChannelView[]> {
    const views: ChannelView[] = [];
    const tables = new Map<string, SlotTable>();
    const inputs = new Map<string, { pending: number; drain: number; bigwin: { expected: number; high: number } }>();
    for (const b of brands) {
      const chans = await rows(tx, sql`select * from payout_channels where brand_id = ${b.id} order by created_at, id`);
      if (!chans.length) continue;
      const tz = (b.settings?.timezone as string) || "UTC";
      const sla = moneyOf(b.settings).withdrawalSlaHours;
      const since = new Date(now.getTime() - cfg.weeks * 7 * 86_400_000 - HOUR_MS);
      const hourEnd = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
      const base = sql`from transactions t ${CH} where t.brand_id = ${b.id} and t.kind = 'withdrawal'`;
      const hourly = await rows(tx, sql`
        select c.id as cid, floor(extract(epoch from t.first_seen_at) / 3600) * 3600 as ep, sum(${AMT}) as amt ${base}
          and t.status in ('solicitado','pago') and t.first_seen_at >= ${N(since)} and t.first_seen_at < ${N(hourEnd)} group by 1, 2`);
      const firsts = await rows(tx, sql`select c.id as cid, min(t.first_seen_at) as first ${base} group by 1`);
      const pend = await rows(tx, sql`
        select c.id as cid, count(*)::int as n, coalesce(sum(${AMT}), 0) as amt, coalesce(max(extract(epoch from (${N(now)} - t.first_seen_at))), 0)::float8 as oldest,
               count(*) filter (where c.per_withdrawal_limit is not null and ${AMT} > c.per_withdrawal_limit)::int as over
        ${base}
          and t.status = 'solicitado' group by 1`);
      const paid24 = await rows(tx, sql`select c.id as cid, coalesce(sum(${AMT}), 0) as amt ${base} and t.status = 'pago' and t.occurred_at > ${N(now)} - interval '24 hours' group by 1`);
      const kp = await rows(tx, sql`
        select c.id as cid, count(*) filter (where t.status = 'pago')::int as paid, count(*) filter (where t.status = 'recusado')::int as refused,
               percentile_cont(0.5) within group (order by extract(epoch from (t.occurred_at - t.first_seen_at))) filter (where t.status = 'pago') as med
        ${base} and t.first_seen_at > ${N(now)} - make_interval(days => ${kpiDays}) group by 1`);
      const rd = await rows(tx, sql`
        select c.id as cid, (extract(epoch from (t.occurred_at - t.first_seen_at)) <= ${sla * 3600}) as on_time, count(*)::int as n,
               count(*) filter (where exists (select 1 from transactions d where d.player_id = t.player_id and d.kind = 'deposit' and d.status = 'confirmado'
                   and d.occurred_at > t.occurred_at and d.occurred_at <= t.occurred_at + interval '7 days'))::int as r
        ${base} and t.status = 'pago' and t.occurred_at > ${N(now)} - make_interval(days => ${kpiDays + 7}) and t.occurred_at <= ${N(now)} - interval '7 days' group by 1, 2`);
      const big = cfg.bigwinFactor > 0 ? await rows(tx, sql`
        select c.id as cid, coalesce(sum(b.net), 0)::float8 as total from (
          select player_id, currency, sum(payout - stake) as net from bet_daily where brand_id = ${b.id} and date >= (${N(now)} at time zone 'utc')::date - 1
          group by 1, 2 having sum(payout - stake) >= ${cfg.bigwinThreshold}) b
        join lateral (select t.method, t.gateway from transactions t where t.player_id = b.player_id and t.kind = 'withdrawal' and t.status in ('pago','solicitado') order by t.first_seen_at desc limit 1) lw on true
        join lateral (select c.id, c.currency from payout_channels c where c.brand_id = ${b.id} and (lower(lw.method) = any(c.match_methods) or lower(lw.gateway) = any(c.match_methods)) order by c.created_at, c.id limit 1) c on c.currency = b.currency
        where not exists (select 1 from transactions p where p.player_id = b.player_id and p.kind = 'withdrawal' and p.status = 'solicitado')
        group by 1`) : [];

      for (const c of chans) {
        const by = <T extends Row>(l: T[]) => l.find((x) => x.cid === c.id);
        const first = by(firsts)?.first ? new Date(by(firsts)!.first) : null;
        const days = historyDays(first, now);
        const sufficient = days >= cfg.minHistoryDays;
        const p = by(pend), k = by(kp);
        const med = num(k?.med);
        const drain = med === null ? 1 : Math.min(Math.max(Math.ceil(med / 3600), 1), 24);
        const anchorAt = c.balance_at ? new Date(c.balance_at) : null;
        let topupsSince = 0, paidSince = 0, value: number | null = null, kind: ChannelView["balance"]["kind"] = "sem_dado", negative = false;
        if (c.balance !== null && anchorAt) {
          const tp = await rows(tx, sql`select amount::float8 as amount, at from payout_topups where channel_id = ${c.id} and at > ${anchorAt}`);
          const pd = await rows(tx, sql`select c.id as cid, coalesce(sum(${AMT}), 0) as amt ${base} and t.status = 'pago' and t.occurred_at > ${anchorAt} and c.id = ${c.id} group by 1`);
          topupsSince = round2(tp.reduce((s, x) => s + x.amount, 0));
          paidSince = round2(Number(pd[0]?.amt ?? 0));
          const est = estimateBalance(Number(c.balance), anchorAt, tp.map((x) => ({ amount: x.amount, at: new Date(x.at) })), [{ amount: paidSince, at: now }]);
          negative = est < 0;
          value = Math.max(0, est);
          kind = topupsSince === 0 && paidSince === 0 ? (c.balance_source === "evento" ? "evento" : "informado") : "estimado";
        }
        const rdOf = (onTime: boolean) => {
          const x = rd.find((r) => r.cid === c.id && r.on_time === onTime);
          return { n: x?.n ?? 0, redeposited: x?.r ?? 0, rate: x?.n ? round4(x.r / x.n) : null };
        };
        const bw = Number(by(big)?.total ?? 0);
        const bigwin = { expected: bw * cfg.bigwinFactor, high: bw };
        const tableKey = c.id as string;
        tables.set(tableKey, buildSlotTable(hourly.filter((h) => h.cid === c.id).map((h) => ({ at: new Date(Number(h.ep) * 1000), amount: Number(h.amt) })), now, tz, cfg.weeks));
        inputs.set(tableKey, { pending: Number(p?.amt ?? 0), drain, bigwin });
        const paid24h = round2(Number(by(paid24)?.amt ?? 0));
        views.push({
          id: c.id, brandId: b.id, brandName: b.name, name: c.name, matchMethods: c.match_methods, country: c.country, currency: c.currency, active: c.active,
          floor: Number(c.floor_amount), perWithdrawalLimit: num(c.per_withdrawal_limit), dailyLimit: num(c.daily_limit),
          balance: { value, kind, informed: num(c.balance), informedAt: iso(c.balance_at), topupsSince, paidSince, negative },
          history: { days: Math.round(days * 10) / 10, minDays: cfg.minHistoryDays, sufficient },
          pending: { count: p?.n ?? 0, amount: round2(Number(p?.amt ?? 0)), oldestSeconds: Math.round(p?.oldest ?? 0), overPerWithdrawalLimit: p?.over ?? 0 },
          paid24h, dailyLimitUsedPct: c.daily_limit ? round4(paid24h / Number(c.daily_limit)) : null,
          offline: stress.offline.includes(c.id), forecast: null, alternatives: [],
          kpis: { medianPaySeconds: med === null ? null : Math.round(med), firstTrySuccess: k && k.paid + k.refused > 0 ? round4(k.paid / (k.paid + k.refused)) : null, paid: k?.paid ?? 0, refused: k?.refused ?? 0, redeposit: { onTime: rdOf(true), late: rdOf(false) } },
        });
      }
    }

    // saida por canal (com +X% de estresse); canais fora do ar passam a saida para os outros da mesma casa e moeda
    const tzOf = new Map(brands.map((b) => [b.id, (b.settings?.timezone as string) || "UTC"]));
    const build = (v: ChannelView, extra?: { out: number[]; high: number[] }) => {
      const inp = inputs.get(v.id)!;
      return outflowSeries({ now, tz: tzOf.get(v.brandId)!, table: tables.get(v.id)!, pending: inp.pending, drainHours: inp.drain, bigwin: inp.bigwin, promoPct: stress.promoPct, extra });
    };
    const eligible = (v: ChannelView) => v.active && v.history.sufficient;
    const extras = new Map<string, { out: number[]; high: number[] }>();
    for (const off of views.filter((v) => v.offline && v.active)) {
      const o = build(off);
      const targets = views.filter((v) => !v.offline && eligible(v) && v.brandId === off.brandId && v.currency === off.currency);
      redistribute(o, targets.map((t) => weeklyExpected(tables.get(t.id)!))).forEach((part, i) => {
        const cur = extras.get(targets[i]!.id);
        extras.set(targets[i]!.id, cur ? { out: cur.out.map((x, j) => x + part.out[j]!), high: cur.high.map((x, j) => x + part.high[j]!) } : part);
      });
    }
    for (const v of views) {
      if (!v.active || v.offline || !v.history.sufficient) continue;
      const o = build(v, extras.get(v.id));
      v._out = o;
      const sum = (a: number[], n: number) => round2(a.slice(0, n).reduce((x, y) => x + y, 0));
      let proj: Projection | null = null;
      if (v.balance.value !== null) proj = projectBalance(v.balance.value, v.floor, o, now);
      v._proj = proj;
      if (v.balance.value !== null) v._alert = shouldAlert({ balance: v.balance.value, floor: v.floor, out: o.out, alertHours: cfg.alertHours, now, sufficient: true });
      const bw = inputs.get(v.id)!.bigwin;
      v.forecast = {
        next24h: { expected: sum(o.out, 24), p90: sum(o.high, 24) }, next7d: { expected: sum(o.out, HORIZON_HOURS), p90: sum(o.high, HORIZON_HOURS) },
        zeroAtExpected: iso(proj?.zeroAtExp), zeroAtP90: iso(proj?.zeroAtP90), floorAtExpected: iso(proj?.floorAtExp), floorAtP90: iso(proj?.floorAtP90),
        hoursToFloor: proj?.floorAtExp ? Math.max(0, round2((proj.floorAtExp.getTime() - now.getTime()) / HOUR_MS)) : null,
        suggestedTopup: v.balance.value === null ? 0 : suggestedTopup(v.balance.value, v.floor, o, cfg.windowHours),
        bigwin: { expected: round2(bw.expected), high: round2(bw.high) },
        series: proj?.points ?? [],
      };
    }
    // roteamento sugerido: canais da mesma casa/moeda com folga no fim da janela (so sugestao: nada e redirecionado)
    const w = Math.min(cfg.windowHours, HORIZON_HOURS) - 1;
    for (const v of views) {
      if (!v.forecast || (v.forecast.floorAtExpected === null && !v._alert)) continue;
      v.alternatives = views
        .filter((o) => o.id !== v.id && o.active && !o.offline && o.brandId === v.brandId && o.currency === v.currency && o._proj?.points[w])
        .map((o) => ({ id: o.id, name: o.name, spare: round2(o._proj!.points[w]!.p90 - o.floor) }))
        .filter((a) => a.spare > 0).sort((a, b) => b.spare - a.spare).slice(0, 3);
    }
    void tenantId;
    return views;
  }

  private strip(v: ChannelView) {
    const { _out, _proj, _alert, ...rest } = v;
    void _out; void _proj; void _alert;
    return rest;
  }

  /** Painel: cards por canal + alertas abertos. `offline` = ids de canais fora do ar (cenario); `promoPct` = +X% de saque (cenario). */
  async radar(user: SessionUser, q: { brandId?: string; promoPct?: number; offline?: string[]; days?: number }) {
    const days = Math.min(Math.max(Math.round(q.days ?? 30) || 30, 7), 90);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const cfg = await this.settings(tx, user.tenantId);
      const promoPct = q.promoPct === undefined || !Number.isFinite(q.promoPct) ? 0 : Math.min(Math.max(q.promoPct, 0), 1000);
      const offline = (q.offline ?? []).filter((x) => UUID.test(x));
      const now = clockNow();
      const views = await this.compute(tx, user.tenantId, brands, cfg, now, { promoPct, offline }, days);
      const alerts = await rows(tx, sql`select id, brand_id, details, at, ack_at from money_alerts where kind = 'liquidez_saque' and ${inBrands(sql`brand_id`, ids)} order by at desc limit 30`);
      return {
        now: now.toISOString(), settings: cfg, stress: { promoPct, offline }, kpiDays: days,
        channels: views.map((v) => this.strip(v)),
        alerts: alerts.map((a) => ({ id: String(a.id), brandId: a.brand_id, at: iso(a.at), ackAt: iso(a.ack_at), details: a.details })),
      };
    });
  }

  // ------------------------------------------------------------------ alertas (agendador)
  /** Cria o alerta de um canal cujo saldo projetado cruza o piso dentro de N horas. 1 por canal e janela de N horas. */
  async checkTenant(tx: Tx, tenantId: string, now: Date): Promise<number> {
    const cfg = await this.settings(tx, tenantId);
    if (!cfg.notify) return 0;
    const brands = (await rows(tx, sql`select id, name, settings from brands`)) as { id: string; name: string; settings: any }[];
    const views = await this.compute(tx, tenantId, brands, cfg, now);
    let n = 0;
    for (const v of views) {
      if (!v._alert || !v.forecast || v.balance.value === null) continue;
      const bucket = Math.floor(now.getTime() / (cfg.alertHours * HOUR_MS));
      const details = {
        channelId: v.id, channel: v.name, currency: v.currency, balance: v.balance.value, balanceKind: v.balance.kind, floor: v.floor,
        crossAt: v._alert.crossAt.toISOString(), hours: v._alert.hours, suggestedTopup: v.forecast.suggestedTopup, windowHours: cfg.windowHours,
        pending: v.pending.amount, alternatives: v.alternatives, zeroAtExpected: v.forecast.zeroAtExpected,
      };
      const ins = await one(tx, sql`
        insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at)
        values (${tenantId}, ${v.brandId}, 'liquidez_saque', ${`${v.id}:${bucket}`}, ${JSON.stringify(details)}::jsonb, ${now}) on conflict do nothing returning id`);
      if (ins) {
        n++;
        this.realtime.emitManagers(tenantId, v.brandId, { type: "payout.liquidity_alert", brandId: v.brandId, channelId: v.id, hours: v._alert.hours });
      }
    }
    return n;
  }

  /** Agendador: no maximo 1x a cada 5 minutos por processo. */
  async runChecks(force = false): Promise<number> {
    if (!force && Date.now() - this.lastRun < 5 * 60_000) return 0;
    this.lastRun = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let total = 0;
    const now = clockNow();
    for (const t of tenants) {
      total += await this.db.withTenant(t.id, (tx) => this.checkTenant(tx, t.id, now)).catch((e) => { this.log.warn(`radar de saque (${t.id}): ${(e as Error).message}`); return 0; });
    }
    return total;
  }
}
