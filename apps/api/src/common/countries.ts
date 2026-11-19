/** Moeda e fuso padrao da casa pelo pais (o formulario pode mandar outros). */
export const COUNTRY_DEFAULTS: Record<string, { currency: string; timezone: string }> = {
  BR: { currency: "BRL", timezone: "America/Sao_Paulo" }, PH: { currency: "PHP", timezone: "Asia/Manila" },
  IN: { currency: "INR", timezone: "Asia/Kolkata" }, US: { currency: "USD", timezone: "America/New_York" },
  MX: { currency: "MXN", timezone: "America/Mexico_City" }, VN: { currency: "VND", timezone: "Asia/Ho_Chi_Minh" },
  TH: { currency: "THB", timezone: "Asia/Bangkok" }, ID: { currency: "IDR", timezone: "Asia/Jakarta" },
  MY: { currency: "MYR", timezone: "Asia/Kuala_Lumpur" }, CN: { currency: "CNY", timezone: "Asia/Shanghai" },
  HK: { currency: "HKD", timezone: "Asia/Hong_Kong" }, KH: { currency: "USD", timezone: "Asia/Phnom_Penh" },
  NG: { currency: "NGN", timezone: "Africa/Lagos" }, KE: { currency: "KES", timezone: "Africa/Nairobi" },
  AR: { currency: "ARS", timezone: "America/Argentina/Buenos_Aires" }, CO: { currency: "COP", timezone: "America/Bogota" },
  PE: { currency: "PEN", timezone: "America/Lima" }, CL: { currency: "CLP", timezone: "America/Santiago" },
  PT: { currency: "EUR", timezone: "Europe/Lisbon" }, ES: { currency: "EUR", timezone: "Europe/Madrid" },
  GB: { currency: "GBP", timezone: "Europe/London" }, BD: { currency: "BDT", timezone: "Asia/Dhaka" },
  PK: { currency: "PKR", timezone: "Asia/Karachi" }, JP: { currency: "JPY", timezone: "Asia/Tokyo" }, KR: { currency: "KRW", timezone: "Asia/Seoul" },
};

/**
 * Fuso do JOGADOR (silencio e limite diario usam o dia local dele): sem pais ou pais da propria casa -> fuso da casa;
 * pais diferente -> fuso padrao do pais (quando conhecido).
 */
export function playerTimezone(country: string | null | undefined, brand: { timezone?: string; countries?: string[] }): string {
  const brandTz = brand.timezone || "UTC";
  if (!country) return brandTz;
  const c = country.toUpperCase();
  if (brand.countries?.map((x) => x.toUpperCase()).includes(c)) return brandTz;
  return COUNTRY_DEFAULTS[c]?.timezone ?? brandTz;
}
