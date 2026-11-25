/** Matematica pura do FINANCEIRO (gestao gerencial): centavos, parcelas, recorrencia, conversao, status e montagem da DRE. Sem I/O. */

export const toCents = (v: number | string): number => Math.round(Number(v) * 100 + (Number(v) < 0 ? -1e-9 : 1e-9));
export const fromCents = (c: number): string => (c / 100).toFixed(2);
export const round2 = (v: number): number => Math.round((v + (v < 0 ? -1e-9 : 1e-9)) * 100) / 100;

const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseDay = (s: string) => new Date(`${s}T00:00:00Z`);
export const periodOf = (day: string) => day.slice(0, 7);
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const lastDayOf = (period: string) => `${period}-${pad(daysInMonth(Number(period.slice(0, 4)), Number(period.slice(5, 7))))}`;
export const firstDayOf = (period: string) => `${period}-01`;
export function addDays(day: string, n: number): string {
  const d = parseDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}
/** Soma meses preservando o dia pretendido (31/jan + 1 mes = 28/fev; depois volta a 31/mar). */
export function addMonthsClamped(day: string, months: number, anchorDay?: number): string {
  const y = Number(day.slice(0, 4));
  const m0 = Number(day.slice(5, 7)) - 1 + months;
  const yy = y + Math.floor(m0 / 12);
  const mm = ((m0 % 12) + 12) % 12 + 1;
  const dd = Math.min(anchorDay ?? Number(day.slice(8, 10)), daysInMonth(yy, mm));
  return `${yy}-${pad(mm)}-${pad(dd)}`;
}
export function addPeriods(period: string, n: number): string {
  return addMonthsClamped(`${period}-01`, n).slice(0, 7);
}
export function periodsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let p = from; p <= to && out.length < 120; p = addPeriods(p, 1)) out.push(p);
  return out;
}

/** Divide `total` em `n` parcelas em centavos; a sobra vai para a ultima (soma sempre exata). */
export function splitInstallments(total: number | string, n: number): string[] {
  const c = toCents(total);
  const base = Math.floor(c / n);
  const out = Array.from({ length: n }, () => base);
  out[n - 1]! += c - base * n;
  return out.map(fromCents);
}
/** Vencimentos mensais das parcelas a partir do primeiro (mantem o dia do mes). */
export function installmentDates(first: string, n: number): string[] {
  const anchor = Number(first.slice(8, 10));
  return Array.from({ length: n }, (_, i) => addMonthsClamped(first, i, anchor));
}

export interface RecurrenceRule { frequency: "weekly" | "monthly" | "yearly"; intervalN: number; startDate: string; endDate?: string | null }
/** Datas da recorrencia dentro de [from, to] (limitada pelo fim da regra). */
export function recurrenceDates(r: RecurrenceRule, from: string, to: string, cap = 400): string[] {
  const out: string[] = [];
  const anchor = Number(r.startDate.slice(8, 10));
  const end = r.endDate && r.endDate < to ? r.endDate : to;
  for (let i = 0; i < 5000 && out.length < cap; i++) {
    const d = r.frequency === "weekly" ? addDays(r.startDate, 7 * r.intervalN * i)
      : r.frequency === "monthly" ? addMonthsClamped(r.startDate, r.intervalN * i, anchor)
      : addMonthsClamped(r.startDate, 12 * r.intervalN * i, anchor);
    if (d > end) break;
    if (d >= from) out.push(d);
  }
  return out;
}

export const convert = (amount: number | string, rate: number | string): number => round2(Number(amount) * Number(rate));

export type EntryStatus = "open" | "paid" | "canceled";
/** Estado exibido: aberto vencido vira "overdue"; baixa parcial vira "partial". */
export function displayStatus(e: { status: EntryStatus; amount: number | string; paidAmount: number | string; dueDate: string | null }, today: string): "open" | "partial" | "overdue" | "paid" | "canceled" {
  if (e.status === "canceled") return "canceled";
  if (e.status === "paid" || toCents(e.paidAmount) >= toCents(e.amount)) return "paid";
  if (e.dueDate && e.dueDate < today) return "overdue";
  return toCents(e.paidAmount) > 0 ? "partial" : "open";
}
export const remainingOf = (amount: number | string, paid: number | string): string => fromCents(Math.max(0, toCents(amount) - toCents(paid)));

// ------------------------------------------------------------------ DRE
export interface DreInput { month: string; categoryId: string; kind: "revenue" | "cost" | "expense"; code: string; name: string; sort: number; net: number }
export interface DreLine { categoryId: string; code: string; name: string; amount: number }
export interface Dre {
  revenue: DreLine[]; costs: DreLine[]; expenses: DreLine[];
  totals: { revenue: number; costs: number; grossProfit: number; expenses: number; netProfit: number; marginPct: number | null };
}
/** `net` ja vem com o sinal da categoria (receita: entradas - saidas; custo/despesa: saidas - entradas). */
export function buildDre(rows: Omit<DreInput, "month">[]): Dre {
  const by = new Map<string, DreLine & { kind: DreInput["kind"]; sort: number }>();
  for (const r of rows) {
    const cur = by.get(r.categoryId) ?? { categoryId: r.categoryId, code: r.code, name: r.name, amount: 0, kind: r.kind, sort: r.sort };
    cur.amount = round2(cur.amount + r.net);
    by.set(r.categoryId, cur);
  }
  const pick = (k: DreInput["kind"]) => [...by.values()].filter((x) => x.kind === k).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code)).map(({ categoryId, code, name, amount }) => ({ categoryId, code, name, amount }));
  const revenue = pick("revenue"), costs = pick("cost"), expenses = pick("expense");
  const sum = (l: DreLine[]) => round2(l.reduce((a, x) => a + x.amount, 0));
  const r = sum(revenue), c = sum(costs), e = sum(expenses);
  return { revenue, costs, expenses, totals: { revenue: r, costs: c, grossProfit: round2(r - c), expenses: e, netProfit: round2(r - c - e), marginPct: r !== 0 ? round2(((r - c - e) / r) * 100) : null } };
}

export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) ? `'${s}` : s; // injecao de formula em planilhas
  return /[",;\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const toCsv = (header: string[], lines: unknown[][]): string => "﻿" + [header, ...lines].map((l) => l.map(csvEscape).join(";")).join("\r\n") + "\r\n";
