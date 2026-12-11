/** Utilitarios da camada de dinheiro (Fase 4): escopo de casas, fuso, dia local e valor por jogador. */
import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { arr, one, rows, type Tx } from "../db/db.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { forbidden } from "../common/http.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

export interface MoneySettings {
  /** SLA de saque (horas) e limite do VIP. */
  withdrawalSlaHours: number;
  vipWithdrawalHours: number;
  /** Linha do limite de chargeback da bandeira (% das transacoes em 30 dias). Padrao 1,5% (VAMP Visa desde 01/04/2026). */
  chargebackLimitPct: number;
  /** Fila do dia: hora de geracao (fuso do usuario) e tamanho maximo. */
  queueHour: number;
  queueMaxItems: number;
}
export const DEFAULT_MONEY: MoneySettings = { withdrawalSlaHours: 24, vipWithdrawalHours: 1, chargebackLimitPct: 1.5, queueHour: 8, queueMaxItems: 40 };
export function moneyOf(s: BrandSettingsExt | null | undefined): MoneySettings {
  return { ...DEFAULT_MONEY, ...(((s as any)?.money ?? {}) as Partial<MoneySettings>) };
}

/** Casas do pedido: uma (com checagem de acesso) ou todas as permitidas ao usuario. */
export async function brandScope(tx: Tx, user: SessionUser, brandId?: string | null): Promise<{ ids: string[]; brands: { id: string; name: string; settings: BrandSettingsExt }[] }> {
  if (brandId && brandId !== "all") {
    if (!UUID.test(brandId) || !allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
  }
  const all = await rows(tx, sql`select id, name, settings from brands order by created_at`);
  const brands = all.filter((b) => allowedBrand(user, b.id) && (!brandId || brandId === "all" || b.id === brandId)) as { id: string; name: string; settings: BrandSettingsExt }[];
  if (brandId && brandId !== "all" && !brands.length) throw forbidden("sem acesso a esta casa");
  return { ids: brands.map((b) => b.id), brands };
}

export const inBrands = (col: SQL, ids: string[]) => (ids.length ? sql`${col} = any(${arr(ids)}::uuid[])` : sql`false`);

/** Fuso de uma consulta: casa unica -> fuso dela; varias -> UTC (mesma regra do dashboard). */
export function scopeTz(brands: { settings: BrandSettingsExt }[], single: boolean): string {
  return single && brands[0] ? brands[0].settings.timezone || "UTC" : "UTC";
}

export function localDay(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function localHour(d: Date, tz: string): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: tz || "UTC", hour: "2-digit", hourCycle: "h23" }).format(d));
}
export function addDaysStr(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Fuso do usuario: users.timezone, senao o da 1a casa que ele ve, senao UTC. */
export async function userTimezone(tx: Tx, userId: string): Promise<string> {
  const u = await one(tx, sql`select timezone, brand_ids from users where id = ${userId}`);
  if (u?.timezone) return u.timezone;
  const brandIds = u?.brand_ids as string[] | null | undefined;
  const brandScope = brandIds == null ? sql`true` : brandIds.length ? sql`id = any(${arr(brandIds)}::uuid[])` : sql`false`;
  const b = await one(tx, sql`select settings->>'timezone' as tz from brands where ${brandScope} order by created_at limit 1`);
  return b?.tz || "UTC";
}

/**
 * Valor por jogador numa janela (moeda base): depositos, saques pagos, chargebacks, GGR (resumo_apostas/aposta), bonus e NGR.
 * NGR = GGR - bonus concedido - chargebacks. Casa sem dados de aposta na janela: NGR = depositos - saques - chargebacks
 * (`ngrFonte` = "depositos"), para a concentracao e o top 50 continuarem significativos.
 */
export function playerValueSql(brandIds: string[], from: SQL, to: SQL) {
  return sql`
    with pv as (
      select p.id, p.brand_id,
        coalesce((select sum(t.amount_base) from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at > ${from} and t.occurred_at <= ${to}), 0)::float8 as dep,
        coalesce((select sum(t.amount_base) from transactions t where t.player_id = p.id and t.kind = 'withdrawal' and t.status = 'pago' and t.occurred_at > ${from} and t.occurred_at <= ${to}), 0)::float8 as wd,
        coalesce((select sum(t.amount_base) from transactions t where t.player_id = p.id and t.kind = 'chargeback' and t.occurred_at > ${from} and t.occurred_at <= ${to}), 0)::float8 as cb,
        (select sum((b.stake - b.payout) * coalesce(crm_rate_to_base(b.currency, b.date), 0)) from bet_daily b
           where b.player_id = p.id and b.date > (${from})::date and b.date <= (${to})::date)::float8 as ggr,
        coalesce((select sum(g.amount_base) from bonus_grants g where g.player_id = p.id and g.status <> 'cancelado'
           and coalesce(g.granted_at, g.updated_at) > ${from} and coalesce(g.granted_at, g.updated_at) <= ${to}), 0)::float8 as bonus
      from players p where ${inBrands(sql`p.brand_id`, brandIds)}
    ), bb as (select brand_id, bool_or(ggr is not null) as has_bets from pv group by brand_id)
    select pv.*, bb.has_bets,
      case when bb.has_bets then coalesce(pv.ggr, 0) - pv.bonus - pv.cb else pv.dep - pv.wd - pv.cb end as ngr
    from pv join bb on bb.brand_id = pv.brand_id`;
}

export const round2 = (x: number) => Math.round(x * 100) / 100;
export const round4 = (x: number) => Math.round(x * 10_000) / 10_000;
export const money2 = (x: number | string | null | undefined) => Number(x ?? 0).toFixed(2);

/**
 * Baleias da casa: top 50 por NGR de 90 dias, limitado aos 10% maiores (com NGR > 0) — em casa pequena o top 50 seria todo mundo.
 * Devolve id, brand_id, ngr, rk (posicao na casa).
 */
/**
 * Ranking de baleias de UMA casa, com cache curto quando o calculo e caro.
 * O alerta de baleia esfriando roda a cada evento; recalcular o NGR de 90 dias de toda a casa a cada evento
 * derrubava o banco em casas grandes (consulta de segundos, varias em paralelo). Casa pequena (calculo rapido)
 * nao entra no cache, entao o resultado continua imediato. TTL: WHALES_CACHE_MS (padrao 10 min).
 */
const WHALE_CACHE = new Map<string, { at: number; asOf: number; ranks: Map<string, { rk: number; ngr: number }> }>();
const WHALE_INFLIGHT = new Map<string, Promise<Map<string, { rk: number; ngr: number }>>>();
const WHALE_TTL_MS = Number(process.env.WHALES_CACHE_MS ?? 10 * 60_000);
const WHALE_CACHE_ENABLED = Number.isFinite(WHALE_TTL_MS) && WHALE_TTL_MS > 0;
const WHALE_CACHE_MAX_BRANDS = 256;
const WHALE_SLOW_MS = 300;
export async function whaleRanks(tx: Tx, brandId: string, now: Date): Promise<Map<string, { rk: number; ngr: number }>> {
  const t0 = Date.now();
  const asOf = now.getTime();
  const hit = WHALE_CACHE.get(brandId);
  if (hit) {
    WHALE_CACHE.delete(brandId);
    const wallAge = t0 - hit.at;
    const rankAge = asOf - hit.asOf;
    if (wallAge >= 0 && wallAge < WHALE_TTL_MS && rankAge >= 0 && rankAge < WHALE_TTL_MS) {
      WHALE_CACHE.set(brandId, hit);
      return hit.ranks;
    }
  }
  const inFlight = WHALE_INFLIGHT.get(brandId);
  if (inFlight) return inFlight;

  const pending = (async () => {
    const rs = await rows(tx, whalesSql([brandId], now));
    const ranks = new Map(rs.map((r) => [r.id as string, { rk: Number(r.rk), ngr: Number(r.ngr) }]));
    const at = Date.now();
    if (WHALE_CACHE_ENABLED && at - t0 > WHALE_SLOW_MS) {
      WHALE_CACHE.delete(brandId);
      WHALE_CACHE.set(brandId, { at, asOf, ranks });
      const oldest = WHALE_CACHE.keys().next();
      if (WHALE_CACHE.size > WHALE_CACHE_MAX_BRANDS && !oldest.done) WHALE_CACHE.delete(oldest.value);
    }
    return ranks;
  })();
  WHALE_INFLIGHT.set(brandId, pending);
  try {
    return await pending;
  } finally {
    if (WHALE_INFLIGHT.get(brandId) === pending) WHALE_INFLIGHT.delete(brandId);
  }
}

export function whalesSql(brandIds: string[], now: Date) {
  const N = sql`${now.toISOString()}::timestamptz`;
  return sql`
    select id, brand_id, ngr, rk from (
      select v.id, v.brand_id, v.ngr, row_number() over (partition by v.brand_id order by v.ngr desc) as rk,
             count(*) over (partition by v.brand_id) as n
      from (${playerValueSql(brandIds, sql`${N} - interval '90 days'`, N)}) v where v.ngr > 0
    ) x where rk <= 50 and rk <= greatest(1, ceil(n * 0.10))`;
}
