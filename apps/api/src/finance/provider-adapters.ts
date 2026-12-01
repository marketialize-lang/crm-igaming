/** Contrato comum de normalização para webhooks e respostas de polling. */
export interface ProviderSettlement {
  eventId: string; transactionId: string; date: string; amount: string; currency: string; fee: string | null; status: string;
}
export interface ProviderAdapter { normalize(input: unknown): ProviderSettlement[] }

const ZERO_DECIMAL_CURRENCIES = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);
const THREE_DECIMAL_CURRENCIES = new Set(["bhd", "iqd", "jod", "kwd", "lyd", "omr", "tnd"]);

export function currencyMinorUnitExponent(currency: string): number {
  const code = currency.toLowerCase();
  return ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : THREE_DECIMAL_CURRENCIES.has(code) ? 3 : 2;
}

/** Stripe amounts use the currency's ISO minor unit: zero, two (default), or three decimal places. */
export function stripeMinorUnitAmount(minorAmount: number, currency: string): string {
  if (!Number.isFinite(minorAmount)) throw new Error("valor Stripe inválido");
  const exponent = currencyMinorUnitExponent(currency);
  return (minorAmount / (10 ** exponent)).toFixed(exponent);
}

/** Adaptador genérico: caminhos JSON configuráveis (ex.: data.items, id, payment.amount). */
export class JsonProviderAdapter implements ProviderAdapter {
  constructor(private readonly config: Record<string, unknown> = {}) {}
  normalize(input: unknown): ProviderSettlement[] {
    const path = typeof this.config.listPath === "string" ? this.config.listPath : "events";
    const records = path.split(".").reduce<any>((v, key) => v?.[key], input);
    if (!Array.isArray(records)) throw new Error("resposta do provedor não contém uma lista configurada");
    const field = (name: string, fallback: string) => typeof this.config[name] === "string" ? this.config[name] as string : fallback;
    const get = (obj: any, p: string) => p.split(".").reduce<any>((v, k) => v?.[k], obj);
    return records.map((r) => ({
      eventId: String(get(r, field("eventId", "eventId")) ?? ""), transactionId: String(get(r, field("transactionId", "transactionId")) ?? ""),
      date: String(get(r, field("date", "date")) ?? ""), amount: String(get(r, field("amount", "amount")) ?? ""),
      currency: String(get(r, field("currency", "currency")) ?? ""), fee: get(r, field("fee", "fee")) == null ? null : String(get(r, field("fee", "fee"))),
      status: String(get(r, field("status", "status")) ?? ""),
    }));
  }
}

/** Exemplo de adaptador dedicado: envelopa o evento Stripe-style em `data.object`. */
export class StripeExampleAdapter extends JsonProviderAdapter {
  normalize(input: unknown): ProviderSettlement[] {
    const obj = (input as any)?.data?.object;
    return super.normalize({ events: obj ? [{ eventId: (input as any)?.id, transactionId: obj.id, date: new Date((obj.created ?? 0) * 1000).toISOString(),
      amount: stripeMinorUnitAmount(Number(obj.amount), String(obj.currency ?? "")), currency: obj.currency, fee: null, status: obj.status }] : [] });
  }
}

export function providerAdapter(name: string, config: Record<string, unknown>): ProviderAdapter {
  return name.toLowerCase() === "stripe-example" ? new StripeExampleAdapter(config) : new JsonProviderAdapter(config);
}
