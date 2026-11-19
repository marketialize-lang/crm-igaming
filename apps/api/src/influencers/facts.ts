/**
 * Banco -> entradas do motor puro @crm/commission (o motor nao le banco nem relogio).
 *
 * Fonte: os eventos brutos PROCESSADOS dos jogadores ligados (events_raw = fonte da verdade). Chegada (`arrivedAt`) =
 * max(received_at, occurred_at): define se um fato e de um periodo ja fechado (vira AJUSTE no periodo aberto seguinte).
 * `resumo_apostas` reenviado para o mesmo dia substitui o anterior: entra como DIFERENCA na chegada da correcao.
 */
import { sql } from "drizzle-orm";
import { Dec, MissingFxRateError, type CpaPlayer, type DecIn, type Fx, type MoneyFact } from "@crm/commission";
import { arr, rows, type Tx } from "../db/db.service.js";

/** Cambio do tenant: 1 unidade da moeda = rate_to_base na moeda base; usa a taxa mais recente ate o dia (igual ao resto da API). */
export async function loadFx(tx: Tx, tenantId: string): Promise<{ fx: Fx; base: string }> {
  const t = await rows(tx, sql`select base_currency from tenants where id = ${tenantId}`);
  const base: string = t[0]?.base_currency ?? "USD";
  const rs = await rows(tx, sql`select currency, to_char(date, 'YYYY-MM-DD') as day, rate_to_base::text as rate from fx_rates order by currency, date`);
  const by = new Map<string, { day: string; rate: Dec }[]>();
  for (const r of rs) {
    const list = by.get(r.currency) ?? [];
    list.push({ day: r.day, rate: Dec.of(r.rate) });
    by.set(r.currency, list);
  }
  const rateOn = (c: string, day: string): Dec => {
    if (c === base) return Dec.ONE;
    const list = by.get(c);
    if (!list?.length) throw new MissingFxRateError(c, base, day);
    let lo = 0, hi = list.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]!.day <= day) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    // Antes da primeira taxa conhecida: usa a primeira (o seed/edicao manual comecam "hoje").
    return list[found >= 0 ? found : 0]!.rate;
  };
  const fx: Fx = {
    convert(amount: DecIn, from: string, to: string, day: string) {
      const a = Dec.of(amount);
      if (from === to) return a;
      return a.mul(rateOn(from, day)).div(rateOn(to, day));
    },
  };
  return { fx, base };
}

export interface BrandFacts {
  /** fatos de NGR por influenciador */
  money: Map<string, MoneyFact[]>;
  /** jogadores (CPA) por influenciador */
  players: Map<string, CpaPlayer[]>;
}

const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());
const dec = (v: unknown): string | null => (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null);

/** Fatos de todos os jogadores ligados aos influenciadores dados, ate `until` (instante). */
export async function loadBrandFacts(tx: Tx, p: { brandId: string; tz: string; influencerIds: string[]; until: Date }): Promise<BrandFacts> {
  const money = new Map<string, MoneyFact[]>();
  const players = new Map<string, CpaPlayer[]>();
  if (!p.influencerIds.length) return { money, players };
  const pls = await rows(tx, sql`
    select p.id, p.influencer_id, p.kyc_status, p.kyc_at, f.opened_at, f.decision, f.decided_at
    from players p left join influencer_fraud_cases f on f.player_id = p.id
    where p.brand_id = ${p.brandId} and p.influencer_id = any(${arr(p.influencerIds)}::uuid[])`);
  const byPlayer = new Map<string, CpaPlayer>();
  const infOf = new Map<string, string>();
  for (const r of pls) {
    const cp: CpaPlayer = { playerId: r.id, deposits: [], stakes: [], chargebacks: [] };
    if (r.kyc_status === "aprovado" && r.kyc_at) cp.kycAprovadoEm = iso(r.kyc_at);
    if (r.opened_at) {
      cp.fraude = { abertoEm: iso(r.opened_at) };
      if (r.decision && r.decided_at) {
        cp.fraude.decisao = r.decision;
        cp.fraude.decididoEm = iso(r.decided_at);
      }
    }
    byPlayer.set(r.id, cp);
    infOf.set(r.id, r.influencer_id);
    const list = players.get(r.influencer_id) ?? [];
    list.push(cp);
    players.set(r.influencer_id, list);
  }
  const evs = await rows(tx, sql`
    select e.id, e.type, e.occurred_at, greatest(e.received_at, e.occurred_at) as arrived_at, e.payload, p.id as player_id
    from events_raw e join players p on p.brand_id = e.brand_id and p.external_id = e.player_ext_id
    where e.brand_id = ${p.brandId} and e.status = 'processed' and p.influencer_id = any(${arr(p.influencerIds)}::uuid[])
      and e.type in ('resumo_apostas','aposta','bonus_concedido','bonus_cancelado','bonus_cumprido','chargeback','deposito')
      and e.occurred_at <= ${p.until}
    order by greatest(e.received_at, e.occurred_at), e.id`);

  const push = (playerId: string, f: MoneyFact) => {
    const inf = infOf.get(playerId)!;
    const list = money.get(inf) ?? [];
    list.push(f);
    money.set(inf, list);
  };
  const localDay = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: p.tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  // dias com resumo (o resumo manda sobre as apostas individuais do mesmo dia)
  const summaryDays = new Set<string>();
  for (const e of evs) if (e.type === "resumo_apostas" && typeof e.payload?.date === "string") summaryDays.add(`${e.player_id}|${e.payload.date}`);
  const lastSummary = new Map<string, { ggr: Dec; stake: Dec }>();
  const granted = new Map<string, { amount: string; currency: string }>();
  const seenTx = new Set<string>();

  for (const e of evs) {
    const pl = byPlayer.get(e.player_id);
    if (!pl) continue;
    const pay = e.payload ?? {};
    const arrivedAt = iso(e.arrived_at);
    const at = iso(e.occurred_at);
    const cur: string | undefined = pay.currency;
    switch (e.type) {
      case "resumo_apostas": {
        const stake = dec(pay.stake), payout = dec(pay.payout);
        if (!stake || !payout || !cur || typeof pay.date !== "string") break;
        const key = `${e.player_id}|${pay.date}`;
        const ggr = Dec.of(stake).sub(payout);
        const valid = Dec.of(dec(pay.valid_stake) ?? stake);
        const prev = lastSummary.get(key) ?? { ggr: Dec.ZERO, stake: Dec.ZERO };
        lastSummary.set(key, { ggr, stake: valid });
        const dg = ggr.sub(prev.ggr);
        const ds = valid.sub(prev.stake);
        if (!dg.isZero()) push(e.player_id, { kind: "ggr", playerId: e.player_id, day: pay.date, amount: dg.toString(), currency: cur, arrivedAt, ref: String(e.id) });
        if (!ds.isZero()) pl.stakes.push({ day: pay.date, amount: ds.toString(), currency: cur, arrivedAt });
        break;
      }
      case "aposta": {
        const stake = dec(pay.stake);
        if (!stake || !cur) break;
        if (summaryDays.has(`${e.player_id}|${localDay(new Date(e.occurred_at))}`)) break;
        const ggr = Dec.of(stake).sub(dec(pay.payout) ?? "0");
        push(e.player_id, { kind: "ggr", playerId: e.player_id, day: at, amount: ggr.toString(), currency: cur, arrivedAt, ref: String(e.id) });
        pl.stakes.push({ day: at, amount: stake, currency: cur, arrivedAt });
        break;
      }
      case "bonus_concedido": {
        const a = dec(pay.amount);
        if (!a || !cur) break;
        if (typeof pay.bonus_grant_id === "string") granted.set(pay.bonus_grant_id, { amount: a, currency: cur });
        push(e.player_id, { kind: "bonus_concedido", playerId: e.player_id, day: at, amount: a, currency: cur, arrivedAt, ref: String(e.id) });
        break;
      }
      case "bonus_cancelado": {
        const g = typeof pay.bonus_grant_id === "string" ? granted.get(pay.bonus_grant_id) : undefined;
        const a = dec(pay.amount) ?? g?.amount;
        const c = cur ?? g?.currency;
        if (!a || !c) break;
        push(e.player_id, { kind: "bonus_cancelado", playerId: e.player_id, day: at, amount: a, currency: c, arrivedAt, ref: String(e.id) });
        break;
      }
      case "bonus_cumprido": {
        const g = typeof pay.bonus_grant_id === "string" ? granted.get(pay.bonus_grant_id) : undefined;
        const a = dec(pay.converted_amount) ?? dec(pay.amount);
        const c = cur ?? g?.currency;
        if (!a || !c) break;
        push(e.player_id, { kind: "bonus_cumprido", playerId: e.player_id, day: at, amount: a, currency: c, arrivedAt, ref: String(e.id) });
        break;
      }
      case "chargeback": {
        pl.chargebacks.push({ at, arrivedAt });
        const a = dec(pay.amount);
        if (a && cur) push(e.player_id, { kind: "chargeback", playerId: e.player_id, day: at, amount: a, currency: cur, arrivedAt, ref: String(e.id) });
        break;
      }
      case "deposito": {
        const a = dec(pay.amount);
        const key = `${e.player_id}|${pay.transaction_id}`;
        if (!a || !cur || seenTx.has(key)) break;
        seenTx.add(key);
        pl.deposits.push({ at, amount: a, currency: cur, arrivedAt });
        break;
      }
    }
  }
  return { money, players };
}
