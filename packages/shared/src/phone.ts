/**
 * Normalizacao e mascaramento de celular (qualquer pais).
 * Normalizacao simples para E.164; a API pode trocar por libphonenumber-js para validacao completa.
 */

/** Codigos de discagem dos paises mais comuns dos clientes. Lista ampliavel; fallback: exige "+". */
export const DIAL_CODES: Record<string, string> = {
  BR: "55", US: "1", CA: "1", MX: "52", AR: "54", CL: "56", CO: "57", PE: "51",
  IN: "91", PH: "63", ID: "62", VN: "84", TH: "66", MY: "60", SG: "65", BD: "880", PK: "92",
  CN: "86", HK: "852", TW: "886", JP: "81", KR: "82",
  NG: "234", KE: "254", ZA: "27", GH: "233",
  GB: "44", PT: "351", ES: "34", DE: "49", FR: "33", IT: "39", TR: "90", RU: "7", UA: "380",
};

/** Maior quantidade de digitos de um numero NACIONAL (sem codigo do pais). Padrao: 10. */
export const NATIONAL_MAX_DIGITS: Record<string, number> = {
  BR: 11, CN: 11, ID: 12, VN: 10, IN: 10, PH: 10, MX: 10, AR: 11, CO: 10, KR: 11, JP: 11, NG: 11, DE: 11, IT: 11, AT: 13,
};

export function normalizePhone(raw: string | undefined | null, countryIso2?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, "");
  if (digits.length < 6 || digits.length > 15) return null;
  if (trimmed.startsWith("+")) return "+" + digits;
  if (trimmed.startsWith("00")) return "+" + digits.slice(2);
  const cc = countryIso2 ? DIAL_CODES[countryIso2.toUpperCase()] : undefined;
  if (!cc) return null;
  const local = digits.replace(/^0+/, "");
  // So considera que o numero ja traz o codigo do pais se for MAIS LONGO que o maior numero nacional daquele pais.
  // Ex.: BR celular nacional tem ate 11 digitos (DDD 55 + 9 digitos = "55999998888" e nacional, nao "+55").
  const nationalMax = NATIONAL_MAX_DIGITS[countryIso2!.toUpperCase()] ?? 10;
  return local.startsWith(cc) && local.length > nationalMax ? "+" + local : "+" + cc + local;
}

/** "+5511999998888" -> "+55 ••••••8888" (mostra so os 4 ultimos digitos). */
export function maskPhone(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const digits = e164.replace(/[^\d]/g, "");
  if (digits.length <= 4) return "••••";
  const last4 = digits.slice(-4);
  // Detecta o codigo do pais pelo maior prefixo conhecido (ex.: 880 antes de 88).
  const codes = [...new Set(Object.values(DIAL_CODES))].sort((a, b) => b.length - a.length);
  const cc = codes.find((c) => digits.startsWith(c) && digits.length - c.length >= 6);
  return `${cc ? "+" + cc + " " : ""}••••••${last4}`;
}
