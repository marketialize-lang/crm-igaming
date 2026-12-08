import type { Locale } from "@crm/shared/browser";

export function countryLabel(code: string | null | undefined, locale: Locale): string {
  if (!code) return locale === "pt-BR" ? "País não informado" : locale === "zh-CN" ? "未提供国家/地区" : locale === "es" ? "País no informado" : "Country not provided";
  try { return new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase()) ?? code.toUpperCase(); }
  catch { return code.toUpperCase(); }
}

export function moneyByCurrency(amount: string | number, currency: string, locale: Locale): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "—";
  try { return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(n); }
  catch { return `${currency} ${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n)}`; }
}
