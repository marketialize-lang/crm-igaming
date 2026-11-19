import assert from "node:assert/strict";
import { Dec, type DecIn } from "../decimal.js";
import { noFx, type Fx } from "../fx.js";
import { closeStatement, computeInfluencerPeriod, type InfluencerPeriodInput, type PeriodResult } from "../statement.js";
import { addDays, lastDayOfPeriod } from "../time.js";
import { EMPTY_STATE, type Closing, type DealVersion, type MoneyFact } from "../types.js";

export const TZ = "UTC";

/** Fechamento padrao D+5 as 00:00 UTC. */
export const closeAt = (p: string) => `${addDays(lastDayOfPeriod(p), 5)}T00:00:00Z`;

export function eqMoney(actual: DecIn, expected: DecIn, msg?: string) {
  assert.ok(Dec.of(actual).eq(Dec.of(expected)), `${msg ?? "valor"}: esperado ${Dec.of(expected).toFixed(2)}, veio ${Dec.of(actual).toString()}`);
}

export const ggr = (playerId: string, day: string, amount: DecIn, currency = "USD", arrivedAt?: string): MoneyFact => ({ kind: "ggr", playerId, day, amount, currency, arrivedAt });
export const bonus = (playerId: string, day: string, amount: DecIn, currency = "USD"): MoneyFact => ({ kind: "bonus_concedido", playerId, day, amount, currency });
export const cb = (playerId: string, day: string, amount: DecIn, currency = "USD"): MoneyFact => ({ kind: "chargeback", playerId, day, amount, currency });

/** Roda periodos em sequencia, fechando cada um em closeAt(p) (ou no horario dado). */
export function runSequence(
  periods: string[],
  base: Omit<InfluencerPeriodInput, "periodo" | "asOf" | "prev" | "closings" | "fx" | "tz"> & { fx?: Fx },
  closeTimes: Record<string, string> = {},
): Map<string, PeriodResult & { hash: string }> {
  let prev = EMPTY_STATE;
  const closings: Closing[] = [];
  const out = new Map<string, PeriodResult & { hash: string }>();
  for (const p of periods) {
    const fechadoEm = closeTimes[p] ?? closeAt(p);
    const r = computeInfluencerPeriod({ ...base, fx: base.fx ?? noFx, tz: TZ, periodo: p, asOf: fechadoEm, prev, closings: [...closings] });
    out.set(p, { ...r, hash: closeStatement(r.statement, fechadoEm).hash });
    closings.push({ periodo: p, fechadoEm });
    prev = r.next;
  }
  return out;
}

export const usd = (over: Partial<DealVersion> = {}): DealVersion => ({ desde: "2026-01", moeda: "USD", ...over });
