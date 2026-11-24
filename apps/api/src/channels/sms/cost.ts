/** Estimativa de custo de SMS: segmentos x preco por segmento do pais (tabela editavel do dono). Funcoes puras. */
import { smsLength } from "./segments.js";

export interface SmsRate { currency: string; pricePerSegment: number }
export type SmsRateTable = Record<string, SmsRate>; // chave: ISO-2 em maiusculas ou "*" (padrao)

export function rateFor(table: SmsRateTable, country: string | null | undefined): SmsRate | null {
  const c = (country ?? "").toUpperCase();
  return table[c] ?? table["*"] ?? null;
}

export interface SmsEstimateInput {
  /** Texto final por idioma (ja com as variaveis de exemplo); usa-se o pior caso (mais segmentos). */
  texts: Record<string, string>;
  /** Destinatarios elegiveis por pais (country null = desconhecido). */
  recipients: { country: string | null; n: number }[];
  rates: SmsRateTable;
}
export interface SmsEstimate {
  upperBound: true;
  segments: number;
  encoding: string;
  billable: number;
  byCountry: { country: string; recipients: number; segments: number; rate: number | null; currency: string | null; cost: number | null }[];
  totals: { currency: string; cost: number }[];
  missingRates: string[];
}

export function estimateSms(i: SmsEstimateInput): SmsEstimate {
  const lens = Object.values(i.texts).filter((t) => t?.trim()).map((t) => smsLength(t));
  const worst = lens.sort((a, b) => b.segments - a.segments)[0] ?? { segments: 0, encoding: "GSM-7" };
  const byCountry = i.recipients.map((r) => {
    const rate = rateFor(i.rates, r.country);
    return {
      country: r.country ?? "*", recipients: r.n, segments: worst.segments, rate: rate ? rate.pricePerSegment : null, currency: rate?.currency ?? null,
      cost: rate ? Math.round(rate.pricePerSegment * worst.segments * r.n * 10_000) / 10_000 : null,
    };
  });
  const sums = new Map<string, number>();
  for (const b of byCountry) if (b.cost !== null && b.currency) sums.set(b.currency, (sums.get(b.currency) ?? 0) + b.cost);
  return {
    upperBound: true, segments: worst.segments, encoding: worst.encoding, billable: byCountry.reduce((s, b) => s + b.recipients, 0), byCountry,
    totals: [...sums].map(([currency, cost]) => ({ currency, cost: Math.round(cost * 10_000) / 10_000 })),
    missingRates: byCountry.filter((b) => b.rate === null).map((b) => b.country),
  };
}
