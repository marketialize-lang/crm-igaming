/**
 * Baleia precoce (spec fase4 §2.5): nos primeiros 15 dias do jogador, a cada evento, percentis DENTRO DA CASA E DO PAIS
 * (pais com menos de `minPopulation` depositantes -> casa inteira) de: soma dos depositos nas primeiras 72h apos o FTD,
 * valor do 1o deposito, tempo ate o 2o deposito (invertido: mais rapido = maior) e stake medio (resumo_apostas/aposta).
 * Pontuacao = media ponderada dos percentis (padrao 40/25/20/15; sem stake, os pesos sao renormalizados).
 * Alerta quando a pontuacao passa do percentil 97 das pontuacoes da casa (com >= minPopulation pontuacoes; antes disso,
 * pontuacao >= fallbackScore). O alerta vai para o gerente (money_alerts) e para a Fila do dia; ofertas continuam
 * passando pela trava de risco de dano.
 */
import { sql } from "drizzle-orm";
import { one, rows, type Tx } from "../db/db.service.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";

export interface EarlyWhaleSettings {
  days: number;
  weights: { soma72h: number; primeiroDeposito: number; tempoAte2o: number; stakeMedio: number };
  thresholdPercentile: number;
  minPopulation: number;
  fallbackScore: number;
}
export const DEFAULT_EARLY_WHALE: EarlyWhaleSettings = {
  days: 15,
  weights: { soma72h: 0.4, primeiroDeposito: 0.25, tempoAte2o: 0.2, stakeMedio: 0.15 },
  thresholdPercentile: 97,
  minPopulation: 30,
  fallbackScore: 0.75,
};
export function earlyWhaleSettingsOf(s: BrandSettingsExt): EarlyWhaleSettings {
  const e = ((s as any).money?.earlyWhale ?? {}) as Partial<EarlyWhaleSettings>;
  return { ...DEFAULT_EARLY_WHALE, ...e, weights: { ...DEFAULT_EARLY_WHALE.weights, ...(e.weights ?? {}) } };
}

/** Fracao dos valores de referencia <= x (empates contam metade). Sem referencia: 0.5. */
export function percentileRank(ref: number[], x: number): number {
  if (!ref.length) return 0.5;
  let below = 0, eq = 0;
  for (const v of ref) {
    if (v < x) below++;
    else if (v === x) eq++;
  }
  return (below + eq / 2) / ref.length;
}

/** Valor no percentil p (0–100), interpolacao linear. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = (p / 100) * (s.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return s[lo]! + (s[hi]! - s[lo]!) * (idx - lo);
}

export interface EarlyWhaleInput {
  soma72h: number;
  primeiroDeposito: number;
  /** Horas entre o 1o e o 2o deposito; null = ainda sem 2o deposito (componente 0). */
  horasAte2o: number | null;
  /** null = casa sem dados de aposta (peso redistribuido). */
  stakeMedio: number | null;
}
export interface EarlyWhaleRefs {
  soma72h: number[];
  primeiroDeposito: number[];
  horasAte2o: number[];
  stakeMedio: number[];
}

export function earlyWhaleScore(x: EarlyWhaleInput, ref: EarlyWhaleRefs, w = DEFAULT_EARLY_WHALE.weights) {
  const comp = {
    soma72h: percentileRank(ref.soma72h, x.soma72h),
    primeiroDeposito: percentileRank(ref.primeiroDeposito, x.primeiroDeposito),
    tempoAte2o: x.horasAte2o === null ? 0 : 1 - percentileRank(ref.horasAte2o, x.horasAte2o),
    stakeMedio: x.stakeMedio === null || !ref.stakeMedio.length ? null : percentileRank(ref.stakeMedio, x.stakeMedio),
  };
  const parts: [number, number][] = [[comp.soma72h, w.soma72h], [comp.primeiroDeposito, w.primeiroDeposito], [comp.tempoAte2o, w.tempoAte2o]];
  if (comp.stakeMedio !== null) parts.push([comp.stakeMedio, w.stakeMedio]);
  const tw = parts.reduce((a, [, k]) => a + k, 0);
  const score = tw > 0 ? parts.reduce((a, [v, k]) => a + v * k, 0) / tw : 0;
  return { score: Math.round(score * 10_000) / 10_000, components: comp };
}

/** Metricas de baleia precoce de todos os depositantes da casa (FTD nos ultimos 365 dias), em moeda base. */
const METRICS = (brandId: string, now: Date) => sql`
  with f as (
    select p.id, p.country, p.first_deposit_at, p.second_deposit_at, coalesce(p.registered_at, p.created_at) as born
    from players p where p.brand_id = ${brandId} and p.first_deposit_at is not null
      and p.first_deposit_at > ${now}::timestamptz - interval '365 days' and p.first_deposit_at <= ${now}
  )
  select f.id, f.country, f.born,
    (select coalesce(t.amount_base, 0)::float8 from transactions t where t.player_id = f.id and t.kind = 'deposit' and t.status = 'confirmado'
       order by t.occurred_at, t.transaction_id limit 1) as primeiro,
    (select coalesce(sum(t.amount_base), 0)::float8 from transactions t where t.player_id = f.id and t.kind = 'deposit' and t.status = 'confirmado'
       and t.occurred_at <= f.first_deposit_at + interval '72 hours' and t.occurred_at <= ${now}) as soma72,
    case when f.second_deposit_at is not null and f.second_deposit_at <= ${now}
         then extract(epoch from (f.second_deposit_at - f.first_deposit_at)) / 3600.0 end as horas2,
    (select case when sum(b.bets_count) > 0 then (sum(b.stake * coalesce(crm_rate_to_base(b.currency, b.date), 0)) / sum(b.bets_count))::float8 end
       from bet_daily b where b.player_id = f.id and b.date <= (f.born + interval '15 days')::date) as stake
  from f`;

export interface EarlyWhaleOutcome {
  playerId: string;
  score: number;
  threshold: number;
  flagged: boolean;
  newlyFlagged: boolean;
}

export async function evaluateEarlyWhale(tx: Tx, tenantId: string, playerId: string, now: Date): Promise<EarlyWhaleOutcome | null> {
  const p = await one(tx, sql`
    select p.id, p.brand_id, p.country, p.first_deposit_at, p.early_whale_at, coalesce(p.registered_at, p.created_at) as born, b.settings
    from players p join brands b on b.id = p.brand_id where p.id = ${playerId}`);
  if (!p?.first_deposit_at) return null;
  const cfg = earlyWhaleSettingsOf(p.settings as BrandSettingsExt);
  if (now.getTime() - new Date(p.born).getTime() > cfg.days * 86_400_000) return null;
  const all = await rows(tx, METRICS(p.brand_id, now));
  const me = all.find((r) => r.id === playerId);
  if (!me) return null;
  const others = all.filter((r) => r.id !== playerId);
  const sameCountry = p.country ? others.filter((r) => r.country === p.country) : [];
  const ref = sameCountry.length >= cfg.minPopulation ? sameCountry : others;
  const refs: EarlyWhaleRefs = {
    soma72h: ref.map((r) => Number(r.soma72)),
    primeiroDeposito: ref.map((r) => Number(r.primeiro)),
    horasAte2o: ref.filter((r) => r.horas2 !== null).map((r) => Number(r.horas2)),
    stakeMedio: ref.filter((r) => r.stake !== null).map((r) => Number(r.stake)),
  };
  const { score, components } = earlyWhaleScore({
    soma72h: Number(me.soma72), primeiroDeposito: Number(me.primeiro), horasAte2o: me.horas2 === null ? null : Number(me.horas2), stakeMedio: me.stake === null ? null : Number(me.stake),
  }, refs, cfg.weights);
  const stored = await rows(tx, sql`select early_whale_score::float8 as s from players where brand_id = ${p.brand_id} and early_whale_score is not null and id <> ${playerId}`);
  const threshold = stored.length >= cfg.minPopulation ? percentile(stored.map((r) => Number(r.s)), cfg.thresholdPercentile)! : cfg.fallbackScore;
  // Populacao de referencia minima para comparar: sem ela nao ha "precoce" confiavel.
  const flagged = ref.length >= Math.min(cfg.minPopulation, 10) && score >= threshold && score > 0.5;
  const newlyFlagged = flagged && !p.early_whale_at;
  const details = { components, threshold: Math.round(threshold * 10_000) / 10_000, populacao: ref.length, escopo: ref === sameCountry ? "pais" : "casa" };
  await tx.execute(sql`
    update players set early_whale_score = ${score}, early_whale_details = ${JSON.stringify(details)}::jsonb,
           early_whale_at = case when ${newlyFlagged} then ${now}::timestamptz else early_whale_at end
    where id = ${playerId}`);
  if (newlyFlagged) {
    await tx.execute(sql`
      insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
      values (${tenantId}, ${p.brand_id}, 'baleia_precoce', ${playerId}, ${playerId}, ${JSON.stringify({ score, ...details })}::jsonb, ${now})
      on conflict do nothing`);
  }
  return { playerId, score, threshold, flagged, newlyFlagged };
}
