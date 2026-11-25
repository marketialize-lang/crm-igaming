/** Cliente do modulo FUNCIONARIOS (RH). Formatos em docs/FUNCIONARIOS.md. */
import { req, qs, BASE } from "@/lib/data/http";

export type PunchKind = "in" | "break_start" | "break_end" | "out";
export interface HrEmployee {
  id: string; code: string; name: string; jobTitle: string | null; sector: string | null; brandIds: string[]; country: string | null; currency: string;
  contractType: string | null; hireDate: string; terminationDate: string | null; timezone: string; scheduleId: string | null; userId: string | null;
  status: "active" | "inactive" | "terminated"; hasPin: boolean; salaryAmount?: number; salaryBasis?: "month" | "hour" | "day"; bankOpeningMin?: number; documentLast4?: string | null; document?: string;
}
export interface HrConfig {
  lateToleranceMin: number; overtimeToleranceMin: number; minBreakMin: number; breakRequiredAfterMin: number; autoDeductMinBreak: boolean; maxSessionHours: number;
  overtimeMode: "pay" | "bank"; overtimeMultiplier: number; nightStart: string; nightEnd: string; nightPct: number; absenceDeductPct: number; lateDeductPct: number;
  monthDivisorDays: number; monthlyHours: number; dailyHours: number;
}
export interface SchedDay { dow: number; start: string; end: string; breakMin: number }
export interface Schedule { id: string; name: string; days: SchedDay[]; active: boolean }
export interface ClockState {
  employee: { id: string; name: string; timezone: string } | null; serverTime?: string; today?: string;
  last?: { kind: PunchKind; at: string } | null; allowed?: PunchKind[]; todayPunches?: { id: number | string; kind: PunchKind; at: string }[];
}
export interface DayRow { day: string; expectedMin: number; workedMin: number; overtimeMin: number; lateMin: number; earlyMin: number; nightMin: number; absent: boolean; leave: string | null; leavePaid: boolean; incomplete: boolean; firstIn: string | null; lastOut: string | null; breakMin: number }
export interface Mirror {
  employee: HrEmployee; period: string; days: DayRow[]; bankMin: number | null; hasSchedule: boolean;
  summary: { workedMin: number; expectedMin: number; overtimeMin: number; lateMin: number; earlyMin: number; nightMin: number; absentDays: number; leaveDays: number; incompleteDays: number };
}
export interface PayLine { key: string; label: string; amount: number }
export interface PayrollLine { employeeId: string; name: string; currency: string; gross: number; deductions: number; net: number; grossBase: number; netBase: number; earnings: PayLine[]; deductionLines: PayLine[]; warnings: string[] }
export interface Payroll {
  period: string; baseCurrency: string; disclaimer: Record<string, string>;
  payroll: { id: string; status: "open" | "closed"; revision: number; totalBase: number; baseCurrency: string; closedAt: string | null } | null; lines: PayrollLine[];
}
export interface PayItem { id: string; name: string; type: "earning" | "deduction"; calc: "pct_base" | "pct_gross" | "fixed"; value: number; country: string | null; active: boolean }
export interface Occurrence { id: string; employeeId: string; employeeName: string; kind: string; from: string; to: string; paid: boolean; note: string | null }
export interface PunchRow { id: number; kind: PunchKind; at: string; ip: string | null; device: string | null; source: string; adjusted: { action: string; newAt: string | null; newKind: PunchKind | null; reason: string; by: string | null; at: string } | null }

export const hr = {
  config: () => req<{ config: HrConfig; punchKey: string | null; baseCurrency: string; disclaimer: Record<string, string> }>("GET", "/hr/config"),
  setConfig: (b: Partial<HrConfig>) => req<{ config: HrConfig }>("PUT", "/hr/config", b),
  rotateKey: () => req<{ punchKey: string }>("POST", "/hr/config/punch-key", {}),
  items: () => req<{ items: PayItem[] }>("GET", "/hr/pay-items"),
  saveItem: (id: string | null, b: Omit<PayItem, "id">) => (id ? req<PayItem>("PUT", `/hr/pay-items/${id}`, b) : req<PayItem>("POST", "/hr/pay-items", b)),
  delItem: (id: string) => req("DELETE", `/hr/pay-items/${id}`),
  employees: () => req<{ items: HrEmployee[] }>("GET", "/hr/employees"),
  employee: (id: string) => req<HrEmployee>("GET", `/hr/employees/${id}`),
  me: () => req<HrEmployee | null>("GET", "/hr/me"),
  saveEmployee: (id: string | null, b: Record<string, unknown>) => (id ? req<HrEmployee>("PUT", `/hr/employees/${id}`, b) : req<HrEmployee>("POST", "/hr/employees", b)),
  setPin: (id: string, pin?: string) => req<{ pin: string }>("POST", `/hr/employees/${id}/pin`, { pin }),
  schedules: () => req<{ items: Schedule[] }>("GET", "/hr/schedules"),
  saveSchedule: (id: string | null, b: Omit<Schedule, "id">) => (id ? req<Schedule>("PUT", `/hr/schedules/${id}`, b) : req<Schedule>("POST", "/hr/schedules", b)),
  occurrences: (q: { employeeId?: string; from?: string; to?: string }) => req<{ items: Occurrence[] }>("GET", `/hr/occurrences${qs(q)}`),
  addOccurrence: (b: Record<string, unknown>) => req("POST", "/hr/occurrences", b),
  delOccurrence: (id: string) => req("DELETE", `/hr/occurrences/${id}`),
  clock: () => req<ClockState>("GET", "/hr/clock"),
  punch: (kind: PunchKind) => req<ClockState>("POST", "/hr/punch", { kind }),
  publicClock: (b: { key: string; code: string; pin: string; kind?: PunchKind }) => req<ClockState>("POST", "/hr/public/clock", b),
  punches: (id: string, q: { from?: string; to?: string }) => req<{ punches: PunchRow[]; added: { id: number; kind: PunchKind; at: string; reason: string; by: string | null }[]; timezone: string }>("GET", `/hr/employees/${id}/punches${qs(q)}`),
  adjust: (id: string, b: Record<string, unknown>) => req("POST", `/hr/employees/${id}/adjust`, b),
  mirror: (employeeId: string, period: string) => req<Mirror>("GET", `/hr/mirror${qs({ employeeId, period })}`),
  payroll: (period: string) => req<Payroll>("GET", `/hr/payroll${qs({ period })}`),
  calculate: (period: string) => req<{ employees: number; warnings: string[] }>("POST", "/hr/payroll/calculate", { period }),
  close: (period: string) => req("POST", "/hr/payroll/close", { period }),
  reopen: (period: string, reason: string) => req("POST", "/hr/payroll/reopen", { period, reason }),
  manual: (period: string) => req<{ items: { id: string; employeeId: string; employeeName: string; kind: string; label: string; amount: number }[] }>("GET", `/hr/payroll/manual${qs({ period })}`),
  addManual: (b: Record<string, unknown>) => req("POST", "/hr/payroll/manual", b),
  delManual: (id: string) => req("DELETE", `/hr/payroll/manual/${id}`),
};

/** Links de download/impressao (GET com cookie de sessao). */
export const hrLinks = {
  mirror: (employeeId: string, period: string, format: "csv" | "html", lang: string) => `${BASE}/hr/mirror/export${qs({ employeeId, period, format, lang })}`,
  payroll: (period: string, lang: string) => `${BASE}/hr/payroll/export${qs({ period, lang })}`,
  payslip: (employeeId: string, period: string, lang: string) => `${BASE}/hr/payroll/payslip/${employeeId}${qs({ period, lang })}`,
};

export const fmtMin = (m: number): string => `${m < 0 ? "-" : ""}${Math.floor(Math.abs(m) / 60)}:${String(Math.abs(m) % 60).padStart(2, "0")}`;
export const hhmm = (iso: string | null | undefined, tz: string): string => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "—");
export const num2 = (n: number, cur?: string): string => `${n.toFixed(2)}${cur ? " " + cur : ""}`;
export const thisMonth = (): string => new Date().toISOString().slice(0, 7);
