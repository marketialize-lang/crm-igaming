/** Holerite e espelho de ponto em HTML (pt-BR/en/zh-CN/es, pronto para imprimir/"salvar como PDF" no navegador) e CSV. */
import { fmtMin, type DayRow, type Summary } from "./hr-math.js";

export type Lang = "pt-BR" | "en" | "zh-CN" | "es";
export const asLang = (v: unknown): Lang => (v === "en" || v === "zh-CN" || v === "es" || v === "pt-BR" ? v : "pt-BR");

const L = {
  "pt-BR": {
    payslip: "Holerite", mirror: "Espelho de ponto", period: "Competência", employee: "Funcionário", code: "Matrícula", jobTitle: "Cargo", sector: "Setor", currency: "Moeda",
    earnings: "Proventos", deductions: "Descontos", gross: "Total de proventos", totalDeductions: "Total de descontos", net: "Líquido", netBase: "Líquido na moeda base", fxNote: "Câmbio do fim da competência",
    salary: "Salário", overtime: "Horas extras", night: "Adicional noturno", commission: "Comissão (提成)", bonus: "Bônus", other_earning: "Outro provento", absence: "Faltas", late: "Atrasos e saídas antecipadas",
    advance: "Adiantamento", other_deduction: "Outro desconto", status: "Situação", closed: "Fechada", open: "Prévia (competência aberta)",
    day: "Dia", firstIn: "Entrada", lastOut: "Saída", breaks: "Intervalo", worked: "Trabalhado", expected: "Previsto", extra: "Extras", lateH: "Atraso", earlyH: "Saída antec.", nightH: "Noturno", occurrence: "Ocorrência", absent: "Falta",
    workedTotal: "Horas trabalhadas", expectedTotal: "Horas previstas", overtimeTotal: "Horas extras", lateTotal: "Atrasos", absentDays: "Faltas (dias)", bank: "Saldo do banco de horas", incomplete: "Registro incompleto",
    disclaimer: "Regras configuráveis; confirme com seu contador.", print: "Imprimir / salvar como PDF", total: "Total",
  },
} as unknown as Record<Lang, Record<string, string>>;
L.en = {
  payslip: "Payslip", mirror: "Timesheet", period: "Period", employee: "Employee", code: "Employee ID", jobTitle: "Job title", sector: "Department", currency: "Currency",
  earnings: "Earnings", deductions: "Deductions", gross: "Total earnings", totalDeductions: "Total deductions", net: "Net pay", netBase: "Net in base currency", fxNote: "Exchange rate at period end",
  salary: "Salary", overtime: "Overtime", night: "Night differential", commission: "Commission (提成)", bonus: "Bonus", other_earning: "Other earning", absence: "Absences", late: "Late arrivals / early leaves",
  advance: "Advance", other_deduction: "Other deduction", status: "Status", closed: "Closed", open: "Preview (open period)",
  day: "Day", firstIn: "In", lastOut: "Out", breaks: "Break", worked: "Worked", expected: "Expected", extra: "Overtime", lateH: "Late", earlyH: "Early leave", nightH: "Night", occurrence: "Occurrence", absent: "Absent",
  workedTotal: "Hours worked", expectedTotal: "Expected hours", overtimeTotal: "Overtime", lateTotal: "Lateness", absentDays: "Absences (days)", bank: "Time-bank balance", incomplete: "Incomplete record",
  disclaimer: "Configurable rules; confirm with your accountant.", print: "Print / save as PDF", total: "Total",
};
L["zh-CN"] = {
  payslip: "工资条", mirror: "考勤表", period: "薪资月份", employee: "员工", code: "工号", jobTitle: "职位", sector: "部门", currency: "币种",
  earnings: "应发项目", deductions: "扣除项目", gross: "应发合计", totalDeductions: "扣除合计", net: "实发工资", netBase: "折合本位币实发", fxNote: "月末汇率",
  salary: "基本工资", overtime: "加班费", night: "夜班津贴", commission: "提成", bonus: "奖金", other_earning: "其他应发", absence: "缺勤扣款", late: "迟到/早退扣款",
  advance: "预支", other_deduction: "其他扣除", status: "状态", closed: "已结账", open: "预览(本月未结账)",
  day: "日期", firstIn: "上班", lastOut: "下班", breaks: "休息", worked: "工时", expected: "应出勤", extra: "加班", lateH: "迟到", earlyH: "早退", nightH: "夜班", occurrence: "假勤", absent: "缺勤",
  workedTotal: "实际工时", expectedTotal: "应出勤工时", overtimeTotal: "加班工时", lateTotal: "迟到/早退", absentDays: "缺勤(天)", bank: "调休余额", incomplete: "记录不完整",
  disclaimer: "规则可配置;请与您的会计师确认。", print: "打印 / 另存为PDF", total: "合计",
};
L.es = {
  payslip: "Recibo de pago", mirror: "Hoja de asistencia", period: "Período", employee: "Empleado", code: "N.º de empleado", jobTitle: "Cargo", sector: "Área", currency: "Moneda",
  earnings: "Haberes", deductions: "Descuentos", gross: "Total de haberes", totalDeductions: "Total de descuentos", net: "Neto", netBase: "Neto en moneda base", fxNote: "Tipo de cambio al cierre del período",
  salary: "Salario", overtime: "Horas extra", night: "Adicional nocturno", commission: "Comisión (提成)", bonus: "Bono", other_earning: "Otro haber", absence: "Faltas", late: "Retrasos y salidas anticipadas",
  advance: "Adelanto", other_deduction: "Otro descuento", status: "Situación", closed: "Cerrado", open: "Vista previa (período abierto)",
  day: "Día", firstIn: "Entrada", lastOut: "Salida", breaks: "Descanso", worked: "Trabajado", expected: "Previsto", extra: "Extras", lateH: "Retraso", earlyH: "Salida antic.", nightH: "Nocturno", occurrence: "Incidencia", absent: "Falta",
  workedTotal: "Horas trabajadas", expectedTotal: "Horas previstas", overtimeTotal: "Horas extra", lateTotal: "Retrasos", absentDays: "Faltas (días)", bank: "Saldo de la bolsa de horas", incomplete: "Registro incompleto",
  disclaimer: "Reglas configurables; confirme con su contador.", print: "Imprimir / guardar como PDF", total: "Total",
};

export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const csvCell = (v: unknown): string => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injecao de formula em planilhas
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (lines: unknown[][]): string => "﻿" + lines.map((r) => r.map(csvCell).join(",")).join("\n");
export const labelOf = (lang: Lang, key: string, fallback?: string): string => L[lang][key] ?? fallback ?? key;
const money = (n: number | string, cur: string) => `${Number(n).toFixed(2)} ${cur}`;

const CSS = `body{font-family:Inter,"Noto Sans SC","PingFang SC","Microsoft YaHei",Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #ddd;padding:5px 6px;text-align:left}td.n,th.n{text-align:right}.meta{font-size:12px;color:#444;margin:2px 0}
.tot td{font-weight:700;border-top:2px solid #111}.warn{font-size:11px;color:#a60;margin-top:14px}button{margin-bottom:12px;padding:6px 12px}@media print{button{display:none}body{margin:8mm}}`;

export interface PayslipData {
  lang: Lang; period: string; status: "open" | "closed"; baseCurrency: string;
  employee: { name: string; code: string; jobTitle: string | null; sector: string | null; currency: string };
  earnings: { key: string; label: string; amount: number }[]; deductions: { key: string; label: string; amount: number }[];
  gross: number; totalDeductions: number; net: number; netBase: number; warnings: string[];
}
const STD = new Set(["salary", "overtime", "night", "commission", "absence", "late"]);
const lineLabel = (lang: Lang, l: { key: string; label: string }) => (STD.has(l.key) ? labelOf(lang, l.key, l.label) : l.label);

export function payslipHtml(d: PayslipData, disclaimer: string): string {
  const t = (k: string) => esc(L[d.lang][k] ?? k);
  const rows = (ls: PayslipData["earnings"]) => ls.map((l) => `<tr><td>${esc(lineLabel(d.lang, l))}</td><td class="n">${esc(money(l.amount, d.employee.currency))}</td></tr>`).join("");
  return `<!doctype html><html lang="${d.lang}"><head><meta charset="utf-8"><title>${t("payslip")} ${esc(d.employee.name)} ${esc(d.period)}</title><style>${CSS}</style></head><body>
<button onclick="window.print()">${t("print")}</button>
<h1>${t("payslip")} — ${esc(d.period)}</h1>
<div class="meta"><b>${t("employee")}:</b> ${esc(d.employee.name)} · <b>${t("code")}:</b> ${esc(d.employee.code)} · <b>${t("jobTitle")}:</b> ${esc(d.employee.jobTitle ?? "—")} · <b>${t("sector")}:</b> ${esc(d.employee.sector ?? "—")}</div>
<div class="meta"><b>${t("currency")}:</b> ${esc(d.employee.currency)} · <b>${t("status")}:</b> ${t(d.status)}</div>
<h2>${t("earnings")}</h2><table>${rows(d.earnings)}<tr class="tot"><td>${t("gross")}</td><td class="n">${esc(money(d.gross, d.employee.currency))}</td></tr></table>
<h2>${t("deductions")}</h2><table>${rows(d.deductions)}<tr class="tot"><td>${t("totalDeductions")}</td><td class="n">${esc(money(d.totalDeductions, d.employee.currency))}</td></tr></table>
<h2>${t("net")}</h2><table><tr class="tot"><td>${t("net")}</td><td class="n">${esc(money(d.net, d.employee.currency))}</td></tr>
${d.employee.currency !== d.baseCurrency ? `<tr><td>${t("netBase")} (${t("fxNote")})</td><td class="n">${esc(money(d.netBase, d.baseCurrency))}</td></tr>` : ""}</table>
<p class="warn">${esc(disclaimer)}</p></body></html>`;
}

export interface MirrorData {
  lang: Lang; period: string; employee: { name: string; code: string; timezone: string }; days: DayRow[]; summary: Summary; bankMin: number | null; overtimeMode: string;
}
const hhmm = (iso: string | null, tz: string) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "");

export function mirrorCsv(d: MirrorData): string {
  const t = (k: string) => L[d.lang][k] ?? k;
  const head = [t("day"), t("firstIn"), t("lastOut"), t("breaks"), t("expected"), t("worked"), t("extra"), t("lateH"), t("earlyH"), t("nightH"), t("occurrence")];
  const body = d.days.map((x) => [x.day, hhmm(x.firstIn, d.employee.timezone), hhmm(x.lastOut, d.employee.timezone), fmtMin(x.breakMin), fmtMin(x.expectedMin), fmtMin(x.workedMin), fmtMin(x.overtimeMin), fmtMin(x.lateMin), fmtMin(x.earlyMin), fmtMin(x.nightMin),
    x.absent ? t("absent") : x.leave ?? (x.incomplete ? t("incomplete") : "")]);
  const s = d.summary;
  return csv([[t("mirror"), d.employee.name, d.employee.code, d.period], head, ...body,
    [t("total"), "", "", "", fmtMin(s.expectedMin), fmtMin(s.workedMin), fmtMin(s.overtimeMin), fmtMin(s.lateMin), fmtMin(s.earlyMin), fmtMin(s.nightMin), `${t("absentDays")}: ${s.absentDays}`],
    ...(d.bankMin !== null ? [[t("bank"), fmtMin(d.bankMin)]] : [])]);
}

export function mirrorHtml(d: MirrorData, disclaimer: string): string {
  const t = (k: string) => esc(L[d.lang][k] ?? k);
  const s = d.summary;
  const tz = d.employee.timezone;
  const body = d.days.map((x) => `<tr><td>${esc(x.day)}</td><td>${hhmm(x.firstIn, tz)}</td><td>${hhmm(x.lastOut, tz)}</td><td class="n">${fmtMin(x.breakMin)}</td><td class="n">${fmtMin(x.expectedMin)}</td><td class="n">${fmtMin(x.workedMin)}</td><td class="n">${fmtMin(x.overtimeMin)}</td><td class="n">${fmtMin(x.lateMin + x.earlyMin)}</td><td class="n">${fmtMin(x.nightMin)}</td><td>${esc(x.absent ? L[d.lang].absent : x.leave ?? (x.incomplete ? L[d.lang].incomplete : ""))}</td></tr>`).join("");
  return `<!doctype html><html lang="${d.lang}"><head><meta charset="utf-8"><title>${t("mirror")} ${esc(d.employee.name)} ${esc(d.period)}</title><style>${CSS}</style></head><body>
<button onclick="window.print()">${t("print")}</button>
<h1>${t("mirror")} — ${esc(d.period)}</h1><div class="meta"><b>${t("employee")}:</b> ${esc(d.employee.name)} · <b>${t("code")}:</b> ${esc(d.employee.code)} · ${esc(tz)}</div>
<table><tr><th>${t("day")}</th><th>${t("firstIn")}</th><th>${t("lastOut")}</th><th class="n">${t("breaks")}</th><th class="n">${t("expected")}</th><th class="n">${t("worked")}</th><th class="n">${t("extra")}</th><th class="n">${t("lateH")}</th><th class="n">${t("nightH")}</th><th>${t("occurrence")}</th></tr>${body}
<tr class="tot"><td colspan="4">${t("total")}</td><td class="n">${fmtMin(s.expectedMin)}</td><td class="n">${fmtMin(s.workedMin)}</td><td class="n">${fmtMin(s.overtimeMin)}</td><td class="n">${fmtMin(s.lateMin + s.earlyMin)}</td><td class="n">${fmtMin(s.nightMin)}</td><td>${t("absentDays")}: ${s.absentDays}</td></tr></table>
${d.bankMin !== null ? `<p class="meta"><b>${t("bank")}:</b> ${fmtMin(d.bankMin)}</p>` : ""}<p class="warn">${esc(disclaimer)}</p></body></html>`;
}
