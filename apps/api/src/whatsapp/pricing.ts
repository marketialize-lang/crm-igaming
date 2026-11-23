import { sql } from "drizzle-orm";
import { one, type Row, type Tx } from "../db/db.service.js";
import { SEED_RATES_USD } from "../fx/fx.controller.js";

/** Preco por mensagem: pais especifico, senao "*". null = sem preco configurado. */
export function priceFor(pricing: Row | null | undefined, category: "marketing" | "utility", country: string | null): number | null {
  const rates = (pricing?.rates?.[category] ?? {}) as Record<string, number>;
  const c = country ? country.toUpperCase() : "*";
  const v = rates[c] ?? rates["*"];
  return typeof v === "number" ? v : null;
}

/** Tabela de precos que vale para a mensagem: BM do numero, BM do modelo, ou a primeira BM da casa com precos. */
export async function loadPricing(tx: Tx, brandId: string, o: { accountId?: string | null; bmTemplateId?: string | null; bmId?: string | null }): Promise<Row | null> {
  const pick = async (q: ReturnType<typeof sql>) => {
    const r = await one(tx, q);
    return r && r.pricing && Object.keys(r.pricing.rates ?? {}).length ? (r.pricing as Row) : null;
  };
  if (o.bmId) { const r = await pick(sql`select pricing from wa_business_accounts where id = ${o.bmId} and brand_id = ${brandId}`); if (r) return r; }
  if (o.bmTemplateId) { const r = await pick(sql`select b.pricing from wa_bm_templates t join wa_business_accounts b on b.id = t.bm_id where t.id = ${o.bmTemplateId} and t.brand_id = ${brandId}`); if (r) return r; }
  if (o.accountId) { const r = await pick(sql`select b.pricing from wa_accounts a join wa_business_accounts b on b.id = a.bm_id where a.id = ${o.accountId} and a.brand_id = ${brandId}`); if (r) return r; }
  return pick(sql`select pricing from wa_business_accounts where brand_id = ${brandId} and removed_at is null and pricing <> '{}'::jsonb order by created_at limit 1`);
}

/** Converte um valor para USD (taxas do tenant; sem taxa, a tabela padrao). null = moeda desconhecida. */
export async function toUsd(tx: Tx, amount: number, currency: string | null | undefined): Promise<number | null> {
  const cur = (currency ?? "USD").toUpperCase();
  if (cur === "USD" || cur === "USDT" || cur === "USDC") return amount;
  const r = await one(tx, sql`
    select (select rate_to_base from fx_rates where currency = ${cur} order by date desc limit 1)::float8 as c,
           (select rate_to_base from fx_rates where currency = 'USD' order by date desc limit 1)::float8 as u`);
  if (r?.c && r?.u) return (amount * r.c) / r.u;
  const seed = SEED_RATES_USD[cur];
  return seed ? amount * Number(seed) : null;
}
