import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException, badRequest, forbidden, notFound } from "../common/http.js";
import { TeamCommissionService } from "../money/team-commission.service.js";
import { loadFx } from "../influencers/facts.js";
import { HrService, DISCLAIMER, PERIOD } from "./hr.service.js";
import { computePayroll, periodBounds, type HrConfig, type ManualEntry, type PayItem } from "./hr-math.js";
import { asLang, csv, labelOf, mirrorCsv, mirrorHtml, payslipHtml, type Lang } from "./hr-render.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const payItemSchema = z.object({
  name: z.string().trim().min(1).max(100), type: z.enum(["earning", "deduction"]), calc: z.enum(["pct_base", "pct_gross", "fixed"]),
  value: z.number().min(0).max(1e9), country: z.string().trim().length(2).toUpperCase().nullish(), active: z.boolean().default(true),
});
export const manualSchema = z.object({
  employeeId: z.string().regex(UUID), period: z.string().regex(PERIOD), kind: z.enum(["bonus", "advance", "other_earning", "other_deduction"]),
  label: z.string().trim().min(1).max(120), amount: z.number().min(0.01).max(1e12),
});
export const reopenSchema = z.object({ period: z.string().regex(PERIOD), reason: z.string().trim().min(3).max(500) });
export const periodSchema = z.object({ period: z.string().regex(PERIOD) });

@Injectable()
export class HrPayrollService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly hr: HrService, private readonly team: TeamCommissionService) {}

  // ------------------------------------------------------------------ encargos / impostos do dono
  private itemView(r: any) { return { id: r.id, name: r.name, type: r.type, calc: r.calc, value: Number(r.value), country: r.country, active: r.active }; }
  async listItems(user: SessionUser) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => ({ items: (await rows(tx, sql`select * from hr_pay_items order by type, name`)).map((r) => this.itemView(r)), disclaimer: DISCLAIMER }));
  }
  async saveItem(user: SessionUser, id: string | null, b: z.infer<typeof payItemSchema>, ip?: string) {
    this.hr.requireManage(user);
    if (b.calc !== "fixed" && b.value > 1000) throw badRequest("percentual invalido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = id
        ? await one(tx, sql`update hr_pay_items set name = ${b.name}, type = ${b.type}, calc = ${b.calc}, value = ${b.value}, country = ${b.country ?? null}, active = ${b.active} where id = ${id} returning *`)
        : await one(tx, sql`insert into hr_pay_items (tenant_id, name, type, calc, value, country, active) values (${user.tenantId}, ${b.name}, ${b.type}, ${b.calc}, ${b.value}, ${b.country ?? null}, ${b.active}) returning *`);
      if (!r) throw notFound("item");
      await this.audit.log(tx, user.tenantId, user, id ? "hr.item_update" : "hr.item_create", { type: "hr_pay_item", id: r.id }, { name: b.name, calc: b.calc, value: b.value }, ip);
      return this.itemView(r);
    });
  }
  async removeItem(user: SessionUser, id: string, ip?: string) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = UUID.test(id) ? await one(tx, sql`delete from hr_pay_items where id = ${id} returning name`) : null;
      if (!r) throw notFound("item");
      await this.audit.log(tx, user.tenantId, user, "hr.item_delete", { type: "hr_pay_item", id }, { name: r.name }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ lancamentos manuais
  async listManual(user: SessionUser, period: string) {
    this.hr.requireManage(user);
    if (!PERIOD.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => ({
      items: (await rows(tx, sql`select m.*, e.name as employee_name from hr_manual_entries m join hr_employees e on e.id = m.employee_id where m.period = ${period} order by m.created_at`))
        .map((m) => ({ id: m.id, employeeId: m.employee_id, employeeName: m.employee_name, period: m.period, kind: m.kind, label: m.label, amount: Number(m.amount) })),
    }));
  }
  private async assertOpen(tx: Tx, period: string) {
    if (await one(tx, sql`select 1 from hr_payrolls where period = ${period} and status = 'closed'`)) throw new ApiException(409, "payroll_closed", "competencia fechada e imutavel");
  }
  async addManual(user: SessionUser, b: z.infer<typeof manualSchema>, ip?: string) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.assertOpen(tx, b.period);
      if (!(await one(tx, sql`select 1 from hr_employees where id = ${b.employeeId}`))) throw notFound("funcionario");
      const r = (await one(tx, sql`insert into hr_manual_entries (tenant_id, employee_id, period, kind, label, amount, created_by) values (${user.tenantId}, ${b.employeeId}, ${b.period}, ${b.kind}, ${b.label}, ${b.amount}, ${user.id}) returning id`))!;
      await this.audit.log(tx, user.tenantId, user, "hr.manual_add", { type: "hr_employee", id: b.employeeId }, { period: b.period, kind: b.kind, amount: b.amount }, ip);
      return { id: r.id as string };
    });
  }
  async removeManual(user: SessionUser, id: string, ip?: string) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const m = UUID.test(id) ? await one(tx, sql`select * from hr_manual_entries where id = ${id}`) : null;
      if (!m) throw notFound("lancamento");
      await this.assertOpen(tx, m.period);
      await tx.execute(sql`delete from hr_manual_entries where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "hr.manual_remove", { type: "hr_employee", id: m.employee_id }, { period: m.period, kind: m.kind, amount: Number(m.amount) }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ folha
  private lineView(l: any) {
    const d = l.details as { earnings: any[]; deductions: any[]; warnings: string[]; mirror: unknown };
    return { employeeId: l.employee_id, name: l.employee_name, brandId: l.brand_id, currency: l.currency, gross: Number(l.gross), deductions: Number(l.deductions), net: Number(l.net),
      grossBase: Number(l.gross_base), netBase: Number(l.net_base), earnings: d.earnings, deductionLines: d.deductions, warnings: d.warnings, mirror: d.mirror };
  }
  async get(user: SessionUser, period: string) {
    this.hr.requireManage(user);
    if (!PERIOD.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select * from hr_payrolls where period = ${period}`);
      const lines = p ? await rows(tx, sql`select * from hr_payroll_lines where payroll_id = ${p.id} order by employee_name`) : [];
      return {
        period, disclaimer: DISCLAIMER, baseCurrency: user.baseCurrency,
        payroll: p ? { id: p.id, status: p.status, revision: p.revision, totalBase: Number(p.total_base), baseCurrency: p.base_currency, closedAt: p.closed_at ? new Date(p.closed_at).toISOString() : null } : null,
        lines: lines.map((l) => this.lineView(l)),
      };
    });
  }

  /** Calcula (ou recalcula) a folha ABERTA da competencia. Competencia fechada: 409. */
  async calculate(user: SessionUser, period: string, ip?: string) {
    this.hr.requireManage(user);
    if (!PERIOD.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    const pb = periodBounds(period);
    const warnings: string[] = [];
    // 提成 do modulo existente (valores na moeda base), calculado antes de abrir a transacao da folha.
    const commission = new Map<string, number>();
    try {
      const r = await this.team.period({ ...user, permissions: [...user.permissions, "teams.manage"] as never }, { period });
      for (const it of r.items) if (it.valor !== null && it.valor !== undefined) commission.set(it.agent.id, Number(it.valor));
    } catch (e) {
      warnings.push("commission_unavailable");
      if (!(e instanceof ApiException)) throw e;
    }
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.assertOpen(tx, period);
      const { cfg } = await this.hr.settings(tx, user.tenantId);
      const { fx, base } = await loadFx(tx, user.tenantId);
      const payroll = (await one(tx, sql`insert into hr_payrolls (tenant_id, period, base_currency) values (${user.tenantId}, ${period}, ${base})
        on conflict (tenant_id, period) do update set base_currency = excluded.base_currency returning id`))!;
      const items: (PayItem & { country: string | null })[] = (await rows(tx, sql`select * from hr_pay_items where active order by type, name`))
        .map((r) => ({ id: r.id, name: r.name, type: r.type, calc: r.calc, value: Number(r.value), country: r.country }));
      const manual = await rows(tx, sql`select * from hr_manual_entries where period = ${period}`);
      const emps = await rows(tx, sql`select * from hr_employees where status <> 'inactive' and hire_date <= ${pb.to}::date and (termination_date is null or termination_date >= ${pb.from}::date) order by name`);
      await tx.execute(sql`delete from hr_payroll_lines where payroll_id = ${payroll.id}`);
      let total = 0;
      const conv = (amount: number, from: string, to: string) => {
        try { return Number(fx.convert(amount, from, to, pb.to).toFixed(2)); }
        catch (e) { if ((e as Error).name === "MissingFxRateError") throw new ApiException(409, "missing_fx_rate", (e as Error).message); throw e; }
      };
      const toBase = (amount: number, cur: string) => conv(amount, cur, base);
      for (const e of emps) {
        const m = await this.hr.computeMirror(tx, e, period, cfg);
        const hire = String(e.hire_date).slice(0, 10), term = e.termination_date ? String(e.termination_date).slice(0, 10) : null;
        const a = hire > pb.from ? hire : pb.from, z = term && term < pb.to ? term : pb.to;
        const activeDays = Math.round((Date.parse(z) - Date.parse(a)) / 86_400_000) + 1;
        let comm = 0;
        const cb = e.user_id ? commission.get(e.user_id) ?? 0 : 0;
        if (cb > 0) comm = conv(cb, base, e.currency);
        const res = computePayroll({
          basis: e.salary_basis, salary: Number(e.salary_amount), activeDays, daysInMonth: pb.days, summary: m.summary, cfg, commission: comm,
          items: items.filter((i) => !i.country || i.country === e.country),
          manual: manual.filter((x) => x.employee_id === e.id).map((x): ManualEntry => ({ kind: x.kind, label: x.label, amount: Number(x.amount) })),
        });
        const netBase = toBase(res.net, e.currency), grossBase = toBase(res.gross, e.currency);
        total += netBase;
        const details = { earnings: res.earnings, deductions: res.deductions, warnings: [...res.warnings, ...(m.hasSchedule || e.salary_basis === "hour" ? [] : ["no_schedule"])], mirror: { ...m.summary, bankMin: m.bankMin } };
        await tx.execute(sql`insert into hr_payroll_lines (tenant_id, payroll_id, employee_id, employee_name, brand_id, currency, gross, deductions, net, net_base, gross_base, details)
          values (${user.tenantId}, ${payroll.id}, ${e.id}, ${e.name}, ${(e.brand_ids as string[]).length === 1 ? e.brand_ids[0] : null}, ${e.currency}, ${res.gross}, ${res.totalDeductions}, ${res.net}, ${netBase}, ${grossBase}, ${JSON.stringify(details)}::jsonb)`);
      }
      await tx.execute(sql`update hr_payrolls set total_base = ${total.toFixed(2)} where id = ${payroll.id}`);
      await this.audit.log(tx, user.tenantId, user, "hr.payroll_calculate", { type: "hr_payroll", id: payroll.id }, { period, employees: emps.length, totalBase: total.toFixed(2) }, ip);
      return { period, employees: emps.length, totalBase: Number(total.toFixed(2)), baseCurrency: base, warnings };
    });
  }

  /** Fecha (recalcula e congela). Gera as despesas de folha e o evento `payroll_closed` (docs/FUNCIONARIOS.md). */
  async close(user: SessionUser, period: string, ip?: string) {
    const calc = await this.calculate(user, period, ip);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = (await one(tx, sql`select * from hr_payrolls where period = ${period} for update`))!;
      if (p.status === "closed") throw new ApiException(409, "payroll_closed", "competencia ja fechada");
      const lines = await rows(tx, sql`select * from hr_payroll_lines where payroll_id = ${p.id}`);
      if (!lines.length) throw new ApiException(409, "empty_payroll", "nenhum funcionario na competencia");
      const bad = lines.find((l) => (l.details as { warnings: string[] }).warnings.includes("negative_net"));
      if (bad) throw new ApiException(409, "negative_net", `liquido negativo: ${bad.employee_name}`);
      const upd = (await one(tx, sql`update hr_payrolls set status = 'closed', closed_at = now(), closed_by = ${user.id}, total_base = ${calc.totalBase.toFixed(2)} where id = ${p.id} returning closed_at`))!;
      const expenses = [];
      for (const l of lines) {
        await tx.execute(sql`insert into hr_payroll_expenses (tenant_id, payroll_id, revision, period, employee_id, brand_id, currency, gross, net, amount_base, base_currency)
          values (${user.tenantId}, ${p.id}, ${p.revision}, ${period}, ${l.employee_id}, ${l.brand_id}, ${l.currency}, ${l.gross}, ${l.net}, ${l.gross_base}, ${p.base_currency})`);
        expenses.push({ employeeId: l.employee_id, brandId: l.brand_id, category: "payroll", currency: l.currency, gross: Number(l.gross).toFixed(2), net: Number(l.net).toFixed(2), amountBase: Number(l.gross_base).toFixed(2) });
      }
      const payload = { event: "payroll_closed", tenantId: user.tenantId, payrollId: p.id, period, revision: p.revision, baseCurrency: p.base_currency, totalBase: calc.totalBase.toFixed(2),
        closedAt: new Date(upd.closed_at).toISOString(), closedBy: user.id, expenses };
      await tx.execute(sql`insert into hr_events (tenant_id, type, payload) values (${user.tenantId}, 'payroll_closed', ${JSON.stringify(payload)}::jsonb)`);
      await this.audit.log(tx, user.tenantId, user, "hr.payroll_close", { type: "hr_payroll", id: p.id }, { period, revision: p.revision, totalBase: calc.totalBase.toFixed(2) }, ip);
      return { period, status: "closed" as const, revision: p.revision, totalBase: calc.totalBase, baseCurrency: p.base_currency, warnings: calc.warnings };
    });
  }

  async reopen(user: SessionUser, b: z.infer<typeof reopenSchema>, ip?: string) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select * from hr_payrolls where period = ${b.period} for update`);
      if (!p || p.status !== "closed") throw new ApiException(409, "not_closed", "competencia nao esta fechada");
      const voided = await rows(tx, sql`update hr_payroll_expenses set voided_at = now() where payroll_id = ${p.id} and voided_at is null returning id`);
      await tx.execute(sql`update hr_payrolls set status = 'open', revision = revision + 1, closed_at = null, closed_by = null where id = ${p.id}`);
      const payload = { event: "payroll_reopened", tenantId: user.tenantId, payrollId: p.id, period: b.period, revision: p.revision, reason: b.reason, reopenedBy: user.id, voidedExpenseIds: voided.map((v) => Number(v.id)) };
      await tx.execute(sql`insert into hr_events (tenant_id, type, payload) values (${user.tenantId}, 'payroll_reopened', ${JSON.stringify(payload)}::jsonb)`);
      await this.audit.log(tx, user.tenantId, user, "hr.payroll_reopen", { type: "hr_payroll", id: p.id }, { period: b.period, revision: p.revision, reason: b.reason }, ip);
      return { period: b.period, status: "open" as const, revision: p.revision + 1 };
    });
  }

  async events(user: SessionUser, q: { pending?: boolean }) {
    this.hr.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => ({
      items: (await rows(tx, sql`select * from hr_events where (${q.pending ?? false} = false or consumed_at is null) order by id desc limit 200`))
        .map((e) => ({ id: Number(e.id), type: e.type, payload: e.payload, createdAt: new Date(e.created_at).toISOString(), consumedAt: e.consumed_at ? new Date(e.consumed_at).toISOString() : null })),
    }));
  }

  // ------------------------------------------------------------------ exportacao e holerite
  async exportCsv(user: SessionUser, period: string, lang: Lang, ip?: string) {
    const d = await this.get(user, period);
    if (!d.payroll) throw notFound("folha");
    await this.db.withTenant(user.tenantId, (tx) => this.audit.log(tx, user.tenantId, user, "hr.payroll_export", { type: "hr_payroll", id: d.payroll!.id }, { period }, ip));
    const t = (k: string) => labelOf(lang, k);
    const head = [t("employee"), t("currency"), t("gross"), t("totalDeductions"), t("net"), `${t("net")} (${d.baseCurrency})`];
    return csv([[t("payslip"), period, d.payroll.status], head, ...d.lines.map((l) => [l.name, l.currency, l.gross.toFixed(2), l.deductions.toFixed(2), l.net.toFixed(2), l.netBase.toFixed(2)]),
      [t("total"), "", "", "", "", d.payroll.totalBase.toFixed(2)]]);
  }

  /** Holerite: dono/admin de qualquer funcionario; o funcionario so o proprio e so de competencia FECHADA. */
  async payslip(user: SessionUser, employeeId: string, period: string, langIn: unknown) {
    if (!PERIOD.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    const lang = asLang(langIn);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp, level } = await this.hr.access(tx, user, employeeId);
      if (level === "team") throw forbidden("holerite so para RH ou o proprio funcionario");
      const p = await one(tx, sql`select * from hr_payrolls where period = ${period}`);
      const l = p ? await one(tx, sql`select * from hr_payroll_lines where payroll_id = ${p.id} and employee_id = ${employeeId}`) : null;
      if (!p || !l) throw notFound("holerite");
      if (level === "self" && p.status !== "closed") throw notFound("holerite");
      const v = this.lineView(l);
      const data = {
        lang, period, status: p.status as "open" | "closed", baseCurrency: p.base_currency,
        employee: { name: emp.name, code: emp.code, jobTitle: emp.job_title, sector: emp.sector, currency: l.currency },
        earnings: v.earnings, deductions: v.deductionLines, gross: v.gross, totalDeductions: v.deductions, net: v.net, netBase: v.netBase, warnings: v.warnings,
      };
      return { data, html: payslipHtml(data, DISCLAIMER[lang]) };
    });
  }

  async mirrorExport(user: SessionUser, employeeId: string, period: string, lang: Lang, format: "csv" | "html") {
    const m = await this.hr.mirror(user, employeeId, period);
    const data = { lang, period, employee: { name: m.employee.name, code: m.employee.code, timezone: m.employee.timezone }, days: m.days, summary: m.summary, bankMin: m.bankMin, overtimeMode: m.config.overtimeMode };
    return format === "csv" ? mirrorCsv(data) : mirrorHtml(data, DISCLAIMER[lang]);
  }
}
