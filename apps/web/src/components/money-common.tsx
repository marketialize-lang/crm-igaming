"use client";
import { useTranslations } from "next-intl";
import { useApp } from "./providers";
import { ApiRequestError } from "@/lib/data";
import { duration, money, percent } from "@/lib/format";

/** Permissoes da Fase 4 (queue.read, teams.manage, rg.release...) ainda nao estao no tipo compartilhado: confere pela lista da sessao. */
export function useHas() {
  const { user, readOnly } = useApp();
  return (perm: string) => (user.permissions as string[]).includes(perm) && !readOnly;
}

export function useUnits() {
  const u = useTranslations("units");
  return { d: u("d"), h: u("h"), min: u("min"), s: u("s") };
}

/** Formatadores com a moeda base, o idioma e o modo chines da sessao. */
export function useFmt() {
  const { locale, chinese, baseCurrency } = useApp();
  const units = useUnits();
  return {
    money: (v: string | number | null | undefined, compact = false) => (v === null || v === undefined ? "—" : money(v, baseCurrency, locale, { chinese, compact })),
    pct: (v: number | null | undefined, digits = 1) => percent(v ?? null, locale, digits),
    dur: (s: number | null | undefined) => duration(s, units),
  };
}

/** Texto de erro de uma chamada (codigo da API traduzido quando existe em "errors"). */
export function useErrText() {
  const t = useTranslations("moneyErrors");
  return (e: unknown) => (e instanceof ApiRequestError && t.has(e.code) ? t(e.code) : e instanceof Error ? e.message : String(e));
}
