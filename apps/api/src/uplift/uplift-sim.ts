/**
 * Simulador de tratamento x controle com efeito realista (demo e testes). Alguns segmentos sao persuadiveis, outros compram igual,
 * nao respondem ou reagem mal ao bonus; caudas pesadas (VIPs raros com lucro 8x). Puro e reprodutivel (mesma semente = mesmos jogadores).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "../db/db.service.js";
import { arr, one } from "../db/db.service.js";
import { mulberry32, stableBucket, type SegmentClass } from "./stats.js";

export interface SimSegment {
  key: string; temperature: string; band: "baixo" | "medio" | "alto"; country: string; n: number;
  /** Lucro bruto medio (antes do bonus) por jogador na janela, SEM bonus. */
  baseline: number;
  /** Efeito do bonus sobre o lucro bruto (negativo = reage mal). */
  effect: number;
  /** Custo medio do bonus por jogador tratado. */
  cost: number;
  sd: number;
  expected: SegmentClass;
}
/** 5 segmentos: gabarito conhecido (a coluna `expected` e o que o detector deve achar com amostra suficiente). */
export const DEMO_SEGMENTS: SimSegment[] = [
  { key: "quente|alto|CO", temperature: "quente", band: "alto", country: "CO", n: 3000, baseline: 40, effect: 40, cost: 15, sd: 30, expected: "persuadivel" },
  { key: "quente|medio|CO", temperature: "quente", band: "medio", country: "CO", n: 2000, baseline: 25, effect: 0, cost: 18, sd: 30, expected: "compraria_igual" },
  { key: "morno|baixo|CO", temperature: "morno", band: "baixo", country: "CO", n: 2500, baseline: 0, effect: 0, cost: 14, sd: 30, expected: "nao_responde" },
  { key: "frio|medio|PH", temperature: "frio", band: "medio", country: "PH", n: 2000, baseline: 10, effect: -25, cost: 10, sd: 30, expected: "reage_mal" },
  { key: "novo|baixo|PH", temperature: "novo", band: "baixo", country: "PH", n: 500, baseline: 5, effect: 20, cost: 8, sd: 30, expected: "sem_dados" },
];
const PRE_BY_BAND = { baixo: -300, medio: 50, alto: 800 } as const;

export interface SimPlayer { segment: string; temperature: string; band: string; country: string; grp: "tratado" | "controle" | "holdout_global"; gross: number; bonusCost: number; pre: number; idx: number }
export interface SimOpts { seed: number; scale?: number; controlPct?: number; holdoutPct?: number; segments?: SimSegment[]; effectOverride?: number }

const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
/** Gera os jogadores do experimento. `effectOverride` troca o efeito de todos os segmentos (ex.: 0 para medir falso positivo). */
export function simulateUplift(o: SimOpts): SimPlayer[] {
  const r = mulberry32(o.seed);
  const out: SimPlayer[] = [];
  let idx = 0;
  for (const s of o.segments ?? DEMO_SEGMENTS) {
    const n = Math.max(2, Math.round(s.n * (o.scale ?? 1)));
    for (let i = 0; i < n; i++, idx++) {
      const id = `sim-${o.seed}-${idx}`;
      const holdout = stableBucket("simh", id) < (o.holdoutPct ?? 5) * 100;
      const ctl = !holdout && stableBucket("simc", id) < (o.controlPct ?? 10) * 100;
      const grp = holdout ? "holdout_global" : ctl ? "controle" : "tratado";
      // cauda pesada: 1% dos jogadores (VIPs) com 8x de variacao
      const vip = r() < 0.01 ? 8 : 1;
      const base = s.baseline + s.sd * vip * gauss(r);
      const treated = grp === "tratado";
      const gross = base + (treated ? (o.effectOverride ?? s.effect) : 0);
      out.push({ segment: s.key, temperature: s.temperature, band: s.band, country: s.country, grp, gross, bonusCost: treated ? s.cost * (0.5 + r()) : 0, pre: PRE_BY_BAND[s.band] + 5 * gauss(r), idx });
    }
  }
  return out;
}

/**
 * Grava o experimento no banco: jogadores, bracos (assignments) e o ledger de lucro real (player_profit_daily) na janela.
 * Os dias ficam no passado para as coortes ja terem maturado (assigned_on + janela <= hoje).
 */
export async function seedUpliftScenario(
  tx: Tx,
  o: { tenantId: string; brandId: string; automationId: string; kind: "journey" | "campaign"; today: string; windowDays: number; players: SimPlayer[]; prefix: string; spreadDays?: number },
): Promise<number> {
  const P = o.players;
  const CH = 2000;
  const spread = o.spreadDays ?? 14;
  for (let a = 0; a < P.length; a += CH) {
    const ch = P.slice(a, a + CH);
    const ext = ch.map((p) => `${o.prefix}-${p.idx}`);
    await tx.execute(sql`
      insert into players (tenant_id, brand_id, external_id, temperature, country)
      select ${o.tenantId}, ${o.brandId}, e, t, c from unnest(${arr(ext)}::text[], ${arr(ch.map((p) => p.temperature))}::text[], ${arr(ch.map((p) => p.country))}::text[]) as x(e, t, c)
      on conflict (brand_id, external_id) do nothing`);
    const ids = (await tx.execute(sql`select id, external_id from players where brand_id = ${o.brandId} and external_id = any(${arr(ext)}::text[])`)).rows as { id: string; external_id: string }[];
    const idOf = new Map(ids.map((x) => [x.external_id, x.id]));
    const rowsA = ch.map((p, i) => ({ p, id: idOf.get(ext[i]!)!, d: -(o.windowDays + 1 + (p.idx % spread)) }));
    const dayOf = (n: number) => new Date(Date.parse(`${o.today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    await tx.execute(sql`
      insert into automation_assignments (tenant_id, brand_id, automation_kind, automation_id, player_id, grp, assigned_on, temperature, country)
      select ${o.tenantId}, ${o.brandId}, ${o.kind}, ${o.automationId}, i, g, d::date, t, c
      from unnest(${arr(rowsA.map((x) => x.id))}::uuid[], ${arr(rowsA.map((x) => x.p.grp))}::text[], ${arr(rowsA.map((x) => dayOf(x.d)))}::text[], ${arr(rowsA.map((x) => x.p.temperature))}::text[], ${arr(rowsA.map((x) => x.p.country))}::text[]) as x(i, g, d, t, c)
      on conflict do nothing`);
    // ledger: dia da atribuicao (lucro liquido = bruto - bonus) e um dia 10 dias antes (historico que define a faixa de valor)
    await tx.execute(sql`
      insert into player_profit_daily (tenant_id, brand_id, player_id, date, country, currency, ggr, bonus_cost, net_profit)
      select ${o.tenantId}, ${o.brandId}, i, d::date, c, 'USD', gr, bc, gr - bc
      from unnest(${arr(rowsA.map((x) => x.id))}::uuid[], ${arr(rowsA.map((x) => dayOf(x.d)))}::text[], ${arr(rowsA.map((x) => x.p.country))}::text[], ${arr(rowsA.map((x) => x.p.gross.toFixed(4)))}::numeric[], ${arr(rowsA.map((x) => x.p.bonusCost.toFixed(4)))}::numeric[]) as x(i, d, c, gr, bc)
      on conflict do nothing`);
    await tx.execute(sql`
      insert into player_profit_daily (tenant_id, brand_id, player_id, date, country, currency, ggr, bonus_cost, net_profit)
      select ${o.tenantId}, ${o.brandId}, i, d::date, c, 'USD', pr, 0, pr
      from unnest(${arr(rowsA.map((x) => x.id))}::uuid[], ${arr(rowsA.map((x) => dayOf(x.d - 10)))}::text[], ${arr(rowsA.map((x) => x.p.country))}::text[], ${arr(rowsA.map((x) => x.p.pre.toFixed(4)))}::numeric[]) as x(i, d, c, pr)
      on conflict do nothing`);
  }
  return (await one(tx, sql`select count(*)::int as n from automation_assignments where automation_id = ${o.automationId}`))!.n as number;
}
