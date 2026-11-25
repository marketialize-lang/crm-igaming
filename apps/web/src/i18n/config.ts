import type { Locale } from "@crm/shared/browser";

export const LOCALE_COOKIE = "NEXT_LOCALE";
export const DEFAULT_LOCALE: Locale = "pt-BR";
export const LOCALE_OPTIONS: { value: Locale; label: string; short: string }[] = [
  { value: "pt-BR", label: "Português", short: "PT" },
  { value: "en", label: "English", short: "EN" },
  { value: "zh-CN", label: "中文", short: "中" },
  { value: "es", label: "Español", short: "ES" },
];
export function isLocale(v: string): v is Locale {
  return v === "pt-BR" || v === "en" || v === "zh-CN" || v === "es";
}
