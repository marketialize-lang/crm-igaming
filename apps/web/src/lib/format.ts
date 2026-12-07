import type { Locale } from "@crm/shared/browser";

const intlLocale = (l: Locale) => (l === "pt-BR" ? "pt-BR" : l === "zh-CN" ? "zh-CN" : l === "es" ? "es-MX" : "en-US");

/** Valor em dinheiro. Em modo metricas chinesas usa notacao compacta (万) para valores grandes. */
export function money(value: string | number, currency: string, locale: Locale, opts: { compact?: boolean; chinese?: boolean } = {}) {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "—";
  const compact = opts.compact || (opts.chinese && Math.abs(n) >= 10000);
  const loc = opts.chinese ? "zh-CN" : intlLocale(locale);
  try {
    return new Intl.NumberFormat(loc, {
      style: "currency",
      currency: /^[A-Z]{3}$/.test(currency) && currency !== "USDT" ? currency : "USD",
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: compact ? 1 : n >= 1000 ? 0 : 2,
      minimumFractionDigits: 0,
    }).format(n).replace("US$", currency === "USDT" ? "₮" : "US$");
  } catch {
    return `${n.toFixed(2)} ${currency}`;
  }
}

export function num(n: number, locale: Locale, chinese = false) {
  const loc = chinese ? "zh-CN" : intlLocale(locale);
  return new Intl.NumberFormat(loc, { notation: chinese && Math.abs(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);
}

export function percent(n: number | null | undefined, locale: Locale, digits = 1) {
  if (n === null || n === undefined) return "—";
  return new Intl.NumberFormat(intlLocale(locale), { style: "percent", maximumFractionDigits: digits }).format(n);
}

export type DurationUnits = { d: string; h: string; min: string; s: string };
/** Duracao curta: "2d 4h", "3h 10min", "45min". */
export function duration(seconds: number | null | undefined, u: DurationUnits) {
  if (seconds === null || seconds === undefined) return "—";
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return h ? `${d}${u.d} ${h}${u.h}` : `${d}${u.d}`;
  if (h > 0) return m ? `${h}${u.h} ${m}${u.min}` : `${h}${u.h}`;
  if (m > 0) return `${m}${u.min}`;
  return `${s}${u.s}`;
}

export function sinceSeconds(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return null;
  return (now - new Date(iso).getTime()) / 1000;
}

export function dateTime(iso: string | null | undefined, locale: Locale) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}
export function dateTimeInZone(iso: string | null | undefined, locale: Locale, timezone: string) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(new Date(iso));
}
export function dateShort(iso: string, locale: Locale) {
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit" }).format(new Date(iso + (iso.length === 10 ? "T12:00:00" : "")));
}

/** Data de calendario (aaaa-mm-dd ou ISO) no formato do idioma: pt-BR dd/mm/aaaa, en mm/dd/yyyy, es dd/mm/aaaa, zh-CN 年月日. */
export function dateDay(iso: string | null | undefined, locale: Locale) {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T12:00:00" : ""));
  if (Number.isNaN(d.getTime())) return iso;
  if (locale === "zh-CN") {
    const p = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}年${p.month}月${p.day}日`;
  }
  return new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}
