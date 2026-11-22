/**
 * Periodos fechados sao IMUTAVEIS (fase 3 §3.7): um fato que pertence a um periodo ja fechado quando chegou vira
 * linha de AJUSTE no proximo periodo aberto naquele momento, com referencia ao periodo original.
 * A regra e deterministica (so depende de datas), entao reprocessar os eventos gera o mesmo snapshot (mesmo hash).
 */
import { createHash } from "node:crypto";
import { comparePeriod, ms, nextPeriod } from "./time.js";
import type { Closing } from "./types.js";

export interface Routed {
  /** Periodo em que o fato entra. */
  periodo: string;
  /** Periodo original, quando o fato entrou como ajuste. */
  ajusteDe?: string;
}

/**
 * Periodo efetivo de um fato do periodo natural `natural`, conhecido em `knownAt`.
 * Um periodo P esta fechado para o fato se P foi fechado em `fechadoEm` <= knownAt.
 */
export function routePeriod(natural: string, knownAt: string | undefined, closings: Closing[]): Routed {
  const closedAt = new Map(closings.map((c) => [c.periodo, ms(c.fechadoEm)]));
  const known = knownAt ? ms(knownAt) : -Infinity;
  let p = natural;
  // limite de seguranca: 600 meses
  for (let i = 0; i < 600; i++) {
    const c = closedAt.get(p);
    if (c === undefined || c > known) return p === natural ? { periodo: p } : { periodo: p, ajusteDe: natural };
    p = nextPeriod(p);
  }
  throw new RangeError("periodos fechados demais em sequencia");
}

export function isClosed(periodo: string, closings: Closing[]): boolean {
  return closings.some((c) => c.periodo === periodo);
}

export function assertOpen(periodo: string, closings: Closing[]): void {
  if (isClosed(periodo, closings)) throw new Error(`periodo ${periodo} ja esta fechado (snapshot imutavel)`);
}

/** JSON canonico (chaves ordenadas) para hash do snapshot. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (typeof (v as { toJSON?: unknown }).toJSON === "function") return canonicalJson((v as { toJSON(): unknown }).toJSON());
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(",")}}`;
}

export function snapshotHash(v: unknown): string {
  return createHash("sha256").update(canonicalJson(v)).digest("hex");
}

export function sortPeriods(ps: Iterable<string>): string[] {
  return [...new Set(ps)].sort(comparePeriod);
}
