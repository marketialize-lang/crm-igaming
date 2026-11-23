/**
 * Tabela padrao de precos da Meta (WhatsApp Business Platform), tarifas por mensagem de 1/10/2026, em USD.
 * Preenchida ao conectar uma BM; o dono pode editar (PUT wa/bms/:id/pricing). A Meta muda as tarifas: o aviso `notice` sempre acompanha.
 *
 * Regioes da tabela da Meta: Brasil, India, EUA/Canada (America do Norte), Mexico, Indonesia, "Resto da Asia-Pacifico" e "demais" ("*").
 * `APAC_REST` e a nossa lista de paises (ISO-2) da regiao "Resto da Asia-Pacifico": confira e ajuste na tabela oficial.
 */
export const DEFAULT_PRICING_EFFECTIVE = "2026-10-01";
export const DEFAULT_PRICING_NOTICE = "Valores padrão da tabela da Meta de 1/10/2026 (USD por mensagem). Confira a tabela oficial da Meta e ajuste se necessário.";

/** [marketing, utility] por regiao. */
const RATES = {
  BR: [0.0625, 0.0068], IN: [0.0118, 0.0014], NA: [0.025, 0.0034], MX: [0.0397, 0.0085], ID: [0.0411, 0.025], APAC: [0.0842, 0.0113], OTHER: [0.0604, 0.0077],
} as const;

export const NORTH_AMERICA = ["US", "CA"] as const;
export const APAC_REST = [
  "AU", "NZ", "JP", "KR", "CN", "HK", "TW", "MO", "SG", "MY", "TH", "VN", "PH", "KH", "LA", "MM", "BN", "BD", "LK", "NP", "MN", "MV", "BT", "FJ", "PG",
] as const;

export function defaultWaPricing() {
  const table = (i: 0 | 1) => {
    const t: Record<string, number> = { BR: RATES.BR[i], IN: RATES.IN[i], MX: RATES.MX[i], ID: RATES.ID[i], "*": RATES.OTHER[i] };
    for (const c of NORTH_AMERICA) t[c] = RATES.NA[i];
    for (const c of APAC_REST) t[c] = RATES.APAC[i];
    return t;
  };
  return {
    currency: "USD",
    rates: { marketing: table(0), utility: table(1) },
    isDefault: true,
    source: `meta-${DEFAULT_PRICING_EFFECTIVE}`,
    notice: DEFAULT_PRICING_NOTICE,
  };
}
