/**
 * Cambio pela taxa do DIA do evento (fase 3 §3.2). Taxa = quantas unidades de `quote` valem 1 `base`
 * (ex.: { base: "USD", quote: "BRL", rate: "5.00" } => 1 USD = 5 BRL).
 * Sem taxa para o dia exato => erro (nunca chuta taxa de outro dia: a API grava a taxa diaria).
 */
import { Dec, type DecIn } from "./decimal.js";

export interface FxRate {
  day: string; // YYYY-MM-DD
  base: string;
  quote: string;
  rate: DecIn;
}

export class MissingFxRateError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
    readonly day: string,
  ) {
    super(`sem taxa de cambio ${from}->${to} em ${day}`);
    this.name = "MissingFxRateError";
  }
}

export interface Fx {
  /** Converte `amount` de `from` para `to` pela taxa do dia `day`. */
  convert(amount: DecIn, from: string, to: string, day: string): Dec;
}

/** Tabela de taxas em memoria; converte direto, pelo inverso ou cruzando por uma moeda comum. */
export function fxTable(rates: FxRate[]): Fx {
  const direct = new Map<string, Dec>(); // `${day}|${from}|${to}` -> multiplicador
  const byDay = new Map<string, Set<string>>();
  for (const r of rates) {
    const rate = Dec.of(r.rate);
    if (!rate.isPos()) throw new RangeError(`taxa de cambio invalida: ${r.base}/${r.quote} ${r.day}`);
    direct.set(`${r.day}|${r.base}|${r.quote}`, rate);
    direct.set(`${r.day}|${r.quote}|${r.base}`, Dec.ONE.div(rate));
    const s = byDay.get(r.day) ?? new Set<string>();
    s.add(r.base).add(r.quote);
    byDay.set(r.day, s);
  }
  return {
    convert(amount, from, to, day) {
      const a = Dec.of(amount);
      if (from === to) return a;
      const m = direct.get(`${day}|${from}|${to}`);
      if (m) return a.mul(m);
      for (const via of byDay.get(day) ?? []) {
        const m1 = direct.get(`${day}|${from}|${via}`);
        const m2 = direct.get(`${day}|${via}|${to}`);
        if (m1 && m2) return a.mul(m1).mul(m2);
      }
      throw new MissingFxRateError(from, to, day);
    },
  };
}

/** Sem cambio: so aceita valores ja na moeda do acordo. */
export const noFx: Fx = {
  convert(amount, from, to, day) {
    if (from === to) return Dec.of(amount);
    throw new MissingFxRateError(from, to, day);
  },
};
