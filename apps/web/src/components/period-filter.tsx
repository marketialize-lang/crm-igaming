"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";

export type PeriodPreset = "today" | "yesterday" | "last7" | "thisWeek" | "thisMonth" | "lastMonth" | "custom";
export type PeriodGrain = "day" | "week" | "month";
export interface PeriodSelection {
  from: string;
  to: string;
  timezone: string;
  grain: PeriodGrain;
  preset: PeriodPreset;
}

const DAY_MS = 86_400_000;

export function dayInZone(timezone: string, date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function shiftDay(day: string, amount: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date! + amount, 12)).toISOString().slice(0, 10);
}

export function periodFor(preset: PeriodPreset, timezone: string, now = new Date()): Pick<PeriodSelection, "from" | "to"> {
  const today = dayInZone(timezone, now);
  if (preset === "yesterday") return { from: shiftDay(today, -1), to: shiftDay(today, -1) };
  if (preset === "last7") return { from: shiftDay(today, -6), to: today };
  if (preset === "thisWeek") {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    return { from: shiftDay(today, -((weekday + 6) % 7)), to: today };
  }
  if (preset === "thisMonth") return { from: `${today.slice(0, 7)}-01`, to: today };
  if (preset === "lastMonth") {
    const first = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
    const last = new Date(first.getTime() - DAY_MS);
    return { from: last.toISOString().slice(0, 7) + "-01", to: last.toISOString().slice(0, 10) };
  }
  return { from: today, to: today };
}

/** Converte meia-noite local do período em um instante ISO, respeitando mudanças de fuso. */
export function zonedStart(day: string, timezone: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const target = Date.UTC(year!, month! - 1, date!);
  let stamp = target;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(stamp));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
    const represented = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    stamp += target - represented;
  }
  return new Date(stamp).toISOString();
}

export function zonedEnd(day: string, timezone: string): string {
  const previousSecond = new Date(new Date(zonedStart(shiftDay(day, 1), timezone)).getTime() - 1000).toISOString();
  return previousSecond.replace(/\.\d{3}Z$/, ".999999Z");
}

export function usePeriodSelection(defaultTimezone?: string) {
  const [timezone, setTimezone] = useState(() => safeTimezone(defaultTimezone));
  const [preset, setPreset] = useState<PeriodPreset>("today");
  const range = useMemo(() => periodFor(preset, timezone), [preset, timezone]);
  const [customRange, setCustomRange] = useState(range);
  const [grain, setGrain] = useState<PeriodGrain>("day");
  const appliedDefaultTimezone = useRef(defaultTimezone);
  useEffect(() => {
    if (appliedDefaultTimezone.current === defaultTimezone) return;
    appliedDefaultTimezone.current = defaultTimezone;
    const normalized = safeTimezone(defaultTimezone);
    if (normalized !== timezone) {
      setTimezone(normalized);
      if (preset !== "custom") setCustomRange(periodFor(preset, normalized));
    }
  }, [defaultTimezone, preset, timezone]);
  const current = preset === "custom" ? customRange : range;
  return {
    value: { ...current, timezone, grain, preset },
    setPreset: (next: PeriodPreset) => { if (next !== "custom") setCustomRange(periodFor(next, timezone)); setPreset(next); },
    setFrom: (from: string) => { if (!from) return; setPreset("custom"); setCustomRange((old) => ({ ...old, from, to: old.to < from ? from : old.to })); },
    setTo: (to: string) => { if (!to) return; setPreset("custom"); setCustomRange((old) => ({ ...old, to, from: old.from > to ? to : old.from })); },
    setTimezone: (next: string) => {
      setTimezone(next);
      if (preset !== "custom") setCustomRange(periodFor(preset, next));
      else {
        const today = dayInZone(next);
        setCustomRange((old) => {
          const to = old.to > today ? today : old.to;
          return { from: old.from > to ? to : old.from, to };
        });
      }
    },
    setGrain,
  };
}

function safeTimezone(candidate?: string): string {
  const isValid = (value?: string): value is string => {
    if (!value) return false;
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
  };
  if (isValid(candidate)) return candidate;
  try {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValid(local)) return local;
  } catch { /* fallback abaixo */ }
  return "UTC";
}

export function PeriodFilter({ value, onPreset, onFrom, onTo, onTimezone, onGrain, showGrain = true, compact = false }: {
  value: PeriodSelection;
  onPreset: (preset: PeriodPreset) => void;
  onFrom: (from: string) => void;
  onTo: (to: string) => void;
  onTimezone: (timezone: string) => void;
  onGrain: (grain: PeriodGrain) => void;
  showGrain?: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("periodFilter");
  const [timezoneDraft, setTimezoneDraft] = useState(value.timezone);
  useEffect(() => setTimezoneDraft(value.timezone), [value.timezone]);
  const today = dayInZone(value.timezone);
  const presets: PeriodPreset[] = ["today", "yesterday", "last7", "thisWeek", "thisMonth", "lastMonth", "custom"];
  return (
    <section className={`card flex flex-wrap items-end gap-2 ${compact ? "p-3" : "p-4"}`} aria-label={t("title")}>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("title")}>
        {presets.map((preset) => (
          <button key={preset} type="button" onClick={() => onPreset(preset)} className={`chip ${value.preset === preset ? "border-accent text-accent" : ""}`} aria-pressed={value.preset === preset}>{t(`presets.${preset}`)}</button>
        ))}
      </div>
      <label className="grid gap-1 text-[11px] text-muted">{t("from")}<input className="input w-auto py-1.5 text-xs" type="date" value={value.from} min={shiftDay(value.to, -365)} max={value.to} onChange={(event) => onFrom(event.target.value)} /></label>
      <label className="grid gap-1 text-[11px] text-muted">{t("to")}<input className="input w-auto py-1.5 text-xs" type="date" value={value.to} min={value.from} max={today} onChange={(event) => onTo(event.target.value)} /></label>
      {showGrain && <label className="grid gap-1 text-[11px] text-muted">{t("groupBy")}<select className="input w-auto py-1.5 text-xs" value={value.grain} onChange={(event) => onGrain(event.target.value as PeriodGrain)}><option value="day">{t("grains.day")}</option><option value="week">{t("grains.week")}</option><option value="month">{t("grains.month")}</option></select></label>}
      <label className="grid gap-1 text-[11px] text-muted">{t("timezone")}<input className="input w-48 py-1.5 text-xs" list="metric-timezones" value={timezoneDraft} onChange={(event) => setTimezoneDraft(event.target.value)} onBlur={() => { try { new Intl.DateTimeFormat("en", { timeZone: timezoneDraft }); onTimezone(timezoneDraft); } catch { setTimezoneDraft(value.timezone); } }} /><datalist id="metric-timezones"><option value="America/Sao_Paulo" /><option value="UTC" /><option value="Europe/Lisbon" /><option value="Asia/Manila" /><option value="Asia/Shanghai" /></datalist></label>
    </section>
  );
}
