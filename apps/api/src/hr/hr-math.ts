/**
 * Matematica pura do modulo FUNCIONARIOS (RH): ponto, espelho, banco de horas e folha.
 * Nao le banco nem relogio. NENHUMA lei trabalhista e embutida: todo parametro vem de HrConfig (definido pelo dono).
 * Regras de apuracao (documentadas em docs/FUNCIONARIOS.md):
 *  - o dia do turno e o dia LOCAL (fuso do funcionario) da entrada; turno noturno que vira o dia pertence ao dia em que comecou;
 *  - sem escala nao ha falta, atraso nem hora extra (so horas trabalhadas).
 */

export type PunchKind = "in" | "break_start" | "break_end" | "out";
export interface Punch { id: number | string; kind: PunchKind; at: Date }
export interface SchedDay { dow: number; start: string; end: string; breakMin: number }
export interface Occurrence { kind: string; from: string; to: string; paid: boolean }

export interface HrConfig {
  lateToleranceMin: number;          // atraso/saida antecipada ate N min nao conta
  overtimeToleranceMin: number;      // so e hora extra o que passar do esperado + N min
  minBreakMin: number;               // intervalo minimo
  breakRequiredAfterMin: number;     // jornada a partir da qual o intervalo minimo vale
  autoDeductMinBreak: boolean;       // descontar o que faltou do intervalo minimo
  adjustMaxBackDays: number;         // V15-7: ajuste de ponto por gestor (hr.team) so ate N dias para tras
  maxSessionHours: number;           // turno aberto alem disso = incompleto (esqueceu de bater a saida)
  overtimeMode: "pay" | "bank";      // extras pagas na folha ou para o banco de horas
  overtimeMultiplier: number;        // multiplicador das extras (1.5 = +50%)
  nightStart: string;                // "HH:MM"
  nightEnd: string;
  nightPct: number;                  // adicional noturno (% da hora); 0 = desligado
  absenceDeductPct: number;          // % do dia descontado por falta
  lateDeductPct: number;             // % da hora descontado por atraso
  monthDivisorDays: number;          // divisor do dia para mensalistas
  monthlyHours: number;              // divisor da hora para mensalistas
  dailyHours: number;                // horas do dia para diaristas/horistas
}
export const DEFAULT_HR_CONFIG: HrConfig = {
  lateToleranceMin: 10, overtimeToleranceMin: 10, minBreakMin: 0, breakRequiredAfterMin: 360, autoDeductMinBreak: false, maxSessionHours: 20,
  overtimeMode: "pay", overtimeMultiplier: 1, nightStart: "22:00", nightEnd: "05:00", nightPct: 0,
  absenceDeductPct: 100, lateDeductPct: 100, monthDivisorDays: 30, monthlyHours: 220, dailyHours: 8, adjustMaxBackDays: 45,
};

// ------------------------------------------------------------------ fusos
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}
export function validTz(tz: string): boolean {
  try { fmt(tz); return true; } catch { return false; }
}
/** Deslocamento do fuso (ms) no instante dado: hora local = UTC + offset. */
export function tzOffsetMs(tz: string, at: Date): number {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(at)) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - Math.floor(at.getTime() / 1000) * 1000;
}
export const localDay = (at: Date, tz: string): string => new Date(at.getTime() + tzOffsetMs(tz, at)).toISOString().slice(0, 10);
export function addDays(day: string, n: number): string {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const dowOf = (day: string): number => new Date(day + "T00:00:00Z").getUTCDay();
const hm = (s: string): number => { const [h, m] = s.split(":").map(Number); return (h ?? 0) * 60 + (m ?? 0); };
/** "YYYY-MM-DD" + "HH:MM" no fuso -> instante UTC. */
export function localToUtc(day: string, hhmm: string, tz: string): Date {
  const guess = new Date(day + "T00:00:00Z").getTime() + hm(hhmm) * 60_000;
  let utc = guess - tzOffsetMs(tz, new Date(guess));
  utc = guess - tzOffsetMs(tz, new Date(utc));
  return new Date(utc);
}
export function periodBounds(period: string): { from: string; to: string; days: number } {
  const [y, m] = period.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${period}-01`, to: `${period}-${String(days).padStart(2, "0")}`, days };
}

// ------------------------------------------------------------------ sessoes
export interface Session {
  day: string; in: Date; out: Date | null; spanMin: number; breakMin: number; autoBreakMin: number; workedMin: number; nightMin: number; incomplete: boolean;
  breaks: [Date, Date][];
}

/** Minutos de [a,b] (ms locais) dentro da janela noturna (que pode cruzar a meia-noite). */
function nightOverlapMin(aLocal: number, bLocal: number, cfg: Pick<HrConfig, "nightStart" | "nightEnd">): number {
  if (bLocal <= aLocal) return 0;
  const s = hm(cfg.nightStart) * 60_000, e = hm(cfg.nightEnd) * 60_000, D = 86_400_000;
  const day0 = Math.floor(aLocal / D) * D;
  let tot = 0;
  for (let d = day0 - D; d <= day0 + 2 * D; d += D) {
    const w0 = d + s, w1 = e > s ? d + e : d + D + e; // e <= s: vira o dia
    const lo = Math.max(aLocal, w0), hi = Math.min(bLocal, w1);
    if (hi > lo) tot += hi - lo;
  }
  return Math.round(tot / 60_000);
}

export function buildSessions(punches: Punch[], tz: string, cfg: HrConfig): { sessions: Session[]; orphans: number } {
  const list = [...punches].sort((a, b) => a.at.getTime() - b.at.getTime() || Number(a.id) - Number(b.id));
  const sessions: Session[] = [];
  let orphans = 0;
  let cur: { in: Date; bs: Date | null; breaks: [Date, Date][] } | null = null;
  const close = (out: Date | null, incomplete: boolean) => {
    if (!cur) return;
    if (cur.bs && out) { cur.breaks.push([cur.bs, out]); cur.bs = null; }
    const spanMin = out ? Math.round((out.getTime() - cur.in.getTime()) / 60_000) : 0;
    const breakMin = cur.breaks.reduce((a, [s, e]) => a + Math.round((e.getTime() - s.getTime()) / 60_000), 0);
    const auto = !incomplete && cfg.autoDeductMinBreak && spanMin >= cfg.breakRequiredAfterMin && breakMin < cfg.minBreakMin ? cfg.minBreakMin - breakMin : 0;
    const worked = incomplete ? 0 : Math.max(0, spanMin - breakMin - auto);
    let night = 0;
    if (!incomplete && out) {
      const off = tzOffsetMs(tz, cur.in);
      night = nightOverlapMin(cur.in.getTime() + off, out.getTime() + off, cfg);
      for (const [s, e] of cur.breaks) night -= nightOverlapMin(s.getTime() + off, e.getTime() + off, cfg);
      night = Math.min(worked, Math.max(0, night));
    }
    sessions.push({ day: localDay(cur.in, tz), in: cur.in, out, spanMin, breakMin, autoBreakMin: auto, workedMin: worked, nightMin: night, incomplete, breaks: cur.breaks });
    cur = null;
  };
  for (const p of list) {
    if (cur && (p.at.getTime() - cur.in.getTime()) / 3_600_000 > cfg.maxSessionHours) close(null, true);
    if (p.kind === "in") { if (cur) close(null, true); cur = { in: p.at, bs: null, breaks: [] }; }
    else if (!cur) orphans++;
    else if (p.kind === "break_start") { if (!cur.bs) cur.bs = p.at; else orphans++; }
    else if (p.kind === "break_end") { if (cur.bs) { cur.breaks.push([cur.bs, p.at]); cur.bs = null; } else orphans++; }
    else close(p.at, false);
  }
  if (cur) close(null, true); // sem saida: incompleto (a tela do relogio mostra "em andamento"; o espelho pede ajuste)
  return { sessions, orphans };
}

// ------------------------------------------------------------------ dias
export interface DayRow {
  day: string; expectedMin: number; workedMin: number; overtimeMin: number; lateMin: number; earlyMin: number; nightMin: number;
  absent: boolean; leave: string | null; leavePaid: boolean; incomplete: boolean; bankDeltaMin: number;
  firstIn: string | null; lastOut: string | null; breakMin: number;
}
export interface AnalyzeInput {
  punches: Punch[]; tz: string; schedule: SchedDay[] | null; occurrences: Occurrence[]; cfg: HrConfig;
  from: string; to: string; hire: string; termination: string | null; today: string;
}

export function analyzeDays(inp: AnalyzeInput): { days: DayRow[]; orphans: number } {
  const { sessions, orphans } = buildSessions(inp.punches, inp.tz, inp.cfg);
  const byDay = new Map<string, Session[]>();
  for (const s of sessions) byDay.set(s.day, [...(byDay.get(s.day) ?? []), s]);
  const days: DayRow[] = [];
  const bank = inp.cfg.overtimeMode === "bank";
  for (let d = inp.from < inp.hire ? inp.hire : inp.from; d <= inp.to; d = addDays(d, 1)) {
    if (inp.termination && d > inp.termination) break;
    const sch = inp.schedule?.find((x) => x.dow === dowOf(d)) ?? null;
    let expected = 0, sStart: Date | null = null, sEnd: Date | null = null;
    if (sch) {
      sStart = localToUtc(d, sch.start, inp.tz);
      sEnd = localToUtc(sch.end <= sch.start ? addDays(d, 1) : d, sch.end, inp.tz);
      expected = Math.max(0, Math.round((sEnd.getTime() - sStart.getTime()) / 60_000) - sch.breakMin);
    }
    const occ = inp.occurrences.find((o) => o.from <= d && d <= o.to) ?? null;
    const ss = (byDay.get(d) ?? []).sort((a, b) => a.in.getTime() - b.in.getTime());
    const done = ss.filter((s) => !s.incomplete);
    const worked = done.reduce((a, s) => a + s.workedMin, 0);
    const night = done.reduce((a, s) => a + s.nightMin, 0);
    const incomplete = ss.some((s) => s.incomplete);
    const row: DayRow = { day: d, expectedMin: expected, workedMin: worked, overtimeMin: 0, lateMin: 0, earlyMin: 0, nightMin: night, absent: false, leave: occ?.kind ?? null, leavePaid: false, incomplete, bankDeltaMin: 0,
      firstIn: ss[0]?.in.toISOString() ?? null, lastOut: done.at(-1)?.out?.toISOString() ?? null, breakMin: ss.reduce((a, s) => a + s.breakMin + s.autoBreakMin, 0) };
    if (occ && expected > 0) { if (occ.paid) row.leavePaid = true; else row.absent = true; }
    const covered = !!occ;
    if (sch && expected > 0 && !covered) {
      if (done.length) {
        const lateArr = Math.round((done[0]!.in.getTime() - sStart!.getTime()) / 60_000);
        if (lateArr > inp.cfg.lateToleranceMin) row.lateMin = lateArr;
        const last = done.at(-1)!;
        const earlyLv = last.out ? Math.round((sEnd!.getTime() - last.out.getTime()) / 60_000) : 0;
        if (earlyLv > inp.cfg.lateToleranceMin) row.earlyMin = earlyLv;
        row.lateMin = Math.min(row.lateMin, expected);
        row.earlyMin = Math.min(row.earlyMin, expected - row.lateMin);
        const diff = worked - expected;
        if (diff > inp.cfg.overtimeToleranceMin) row.overtimeMin = diff;
      } else if (!incomplete && d < inp.today) row.absent = true;
    } else if (sch && covered && worked > inp.cfg.overtimeToleranceMin) row.overtimeMin = worked; // trabalhou em dia de ferias/folga
    else if (sch && expected === 0 && worked > inp.cfg.overtimeToleranceMin) row.overtimeMin = worked; // folga da escala
    row.bankDeltaMin = bank ? row.overtimeMin - row.lateMin - row.earlyMin : 0;
    days.push(row);
  }
  return { days, orphans };
}

export interface Summary {
  workedMin: number; expectedMin: number; overtimeMin: number; lateMin: number; earlyMin: number; nightMin: number;
  absentDays: number; leaveDays: number; leaveMin: number; workedDays: number; incompleteDays: number; bankDeltaMin: number;
}
export function summarize(days: DayRow[], from: string, to: string): Summary {
  const s: Summary = { workedMin: 0, expectedMin: 0, overtimeMin: 0, lateMin: 0, earlyMin: 0, nightMin: 0, absentDays: 0, leaveDays: 0, leaveMin: 0, workedDays: 0, incompleteDays: 0, bankDeltaMin: 0 };
  for (const d of days) {
    if (d.day < from || d.day > to) continue;
    s.workedMin += d.workedMin; s.expectedMin += d.expectedMin; s.overtimeMin += d.overtimeMin; s.lateMin += d.lateMin; s.earlyMin += d.earlyMin;
    s.nightMin += d.nightMin; s.bankDeltaMin += d.bankDeltaMin;
    if (d.absent) s.absentDays++;
    if (d.leavePaid) { s.leaveDays++; s.leaveMin += d.expectedMin; }
    if (d.workedMin > 0 && d.expectedMin > 0) s.workedDays++;
    if (d.incomplete) s.incompleteDays++;
  }
  return s;
}

// ------------------------------------------------------------------ ajustes (nunca apaga o original)
export interface Adjustment { id: number | string; punchId: number | string | null; action: "edit" | "void" | "add"; newAt: Date | null; newKind: PunchKind | null }
/** Ponto efetivo = originais (intocados) + ajustes mais recentes por registro. */
export function effectivePunches(originals: Punch[], adjustments: Adjustment[]): Punch[] {
  const last = new Map<string, Adjustment>();
  const adds: Punch[] = [];
  for (const a of [...adjustments].sort((x, y) => Number(x.id) - Number(y.id))) {
    if (a.action === "add") adds.push({ id: "a" + a.id, kind: a.newKind!, at: a.newAt! });
    else if (a.punchId !== null) last.set(String(a.punchId), a);
  }
  const out: Punch[] = [];
  for (const p of originals) {
    const a = last.get(String(p.id));
    if (!a) out.push(p);
    else if (a.action === "edit") out.push({ id: p.id, kind: a.newKind ?? p.kind, at: a.newAt ?? p.at });
  }
  return [...out, ...adds];
}

// ------------------------------------------------------------------ folha
export interface PayItem { id: string; name: string; type: "earning" | "deduction"; calc: "pct_base" | "pct_gross" | "fixed"; value: number }
export interface ManualEntry { kind: "bonus" | "advance" | "other_earning" | "other_deduction"; label: string; amount: number }
export interface PayLine { key: string; label: string; amount: number; info?: Record<string, unknown> }
export interface PayrollInput {
  basis: "month" | "hour" | "day"; salary: number; activeDays: number; daysInMonth: number; summary: Summary; cfg: HrConfig;
  items: PayItem[]; manual: ManualEntry[]; commission: number;
}
export interface PayrollResult { earnings: PayLine[]; deductions: PayLine[]; gross: number; totalDeductions: number; net: number; warnings: string[] }
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export function computePayroll(p: PayrollInput): PayrollResult {
  const { cfg, summary: s } = p;
  const warnings: string[] = [];
  const bank = cfg.overtimeMode === "bank";
  const hv = p.basis === "month" ? p.salary / cfg.monthlyHours : p.basis === "hour" ? p.salary : p.salary / cfg.dailyHours;
  const dayValue = p.basis === "month" ? p.salary / cfg.monthDivisorDays : p.basis === "day" ? p.salary : p.salary * cfg.dailyHours;
  const earnings: PayLine[] = [];
  const deductions: PayLine[] = [];
  let base = 0;
  if (p.basis === "month") base = p.salary * (p.activeDays / p.daysInMonth);
  else if (p.basis === "hour") base = p.salary * ((s.workedMin - s.overtimeMin + s.leaveMin) / 60);
  else base = p.salary * (s.workedDays + s.leaveDays);
  base = round2(base);
  earnings.push({ key: "salary", label: "salary", amount: base, info: { basis: p.basis, rate: p.salary, activeDays: p.activeDays, daysInMonth: p.daysInMonth } });
  if (s.overtimeMin > 0 && !bank) earnings.push({ key: "overtime", label: "overtime", amount: round2((s.overtimeMin / 60) * hv * cfg.overtimeMultiplier), info: { minutes: s.overtimeMin, multiplier: cfg.overtimeMultiplier } });
  if (s.nightMin > 0 && cfg.nightPct > 0) earnings.push({ key: "night", label: "night", amount: round2((s.nightMin / 60) * hv * (cfg.nightPct / 100)), info: { minutes: s.nightMin, pct: cfg.nightPct } });
  if (p.commission > 0) earnings.push({ key: "commission", label: "commission", amount: round2(p.commission) });
  for (const m of p.manual) {
    if (m.kind === "bonus" || m.kind === "other_earning") earnings.push({ key: m.kind, label: m.label, amount: round2(m.amount) });
  }
  const sum = (l: PayLine[]) => round2(l.reduce((a, x) => a + x.amount, 0));
  const subtotal = sum(earnings);
  for (const it of p.items.filter((i) => i.type === "earning")) {
    const amt = it.calc === "fixed" ? it.value : it.calc === "pct_base" ? (base * it.value) / 100 : (subtotal * it.value) / 100;
    earnings.push({ key: "item:" + it.id, label: it.name, amount: round2(amt), info: { calc: it.calc, value: it.value } });
  }
  const gross = sum(earnings);
  if (p.basis === "month" && s.absentDays > 0 && cfg.absenceDeductPct > 0)
    deductions.push({ key: "absence", label: "absence", amount: round2(s.absentDays * dayValue * (cfg.absenceDeductPct / 100)), info: { days: s.absentDays } });
  if (p.basis !== "hour" && !bank && s.lateMin + s.earlyMin > 0 && cfg.lateDeductPct > 0)
    deductions.push({ key: "late", label: "late", amount: round2(((s.lateMin + s.earlyMin) / 60) * hv * (cfg.lateDeductPct / 100)), info: { minutes: s.lateMin + s.earlyMin } });
  for (const m of p.manual) {
    if (m.kind === "advance" || m.kind === "other_deduction") deductions.push({ key: m.kind, label: m.label, amount: round2(m.amount) });
  }
  for (const it of p.items.filter((i) => i.type === "deduction")) {
    const amt = it.calc === "fixed" ? it.value : it.calc === "pct_base" ? (base * it.value) / 100 : (gross * it.value) / 100;
    deductions.push({ key: "item:" + it.id, label: it.name, amount: round2(amt), info: { calc: it.calc, value: it.value } });
  }
  const totalDeductions = sum(deductions);
  const net = round2(gross - totalDeductions);
  if (net < 0) warnings.push("negative_net");
  if (s.incompleteDays > 0) warnings.push("incomplete_days");
  return { earnings, deductions, gross, totalDeductions, net, warnings };
}

export const fmtMin = (m: number): string => `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}:${String(Math.abs(m) % 60).padStart(2, "0")}`;
