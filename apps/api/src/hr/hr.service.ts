import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { sharedHit } from "../common/shared-counter.js";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { ApiException, badRequest, forbidden, notFound } from "../common/http.js";
import { can, hasAllBrands } from "../auth/permissions.js";
import { now } from "../common/clock.js";
import {
  DEFAULT_HR_CONFIG, analyzeDays, addDays, effectivePunches, localDay, periodBounds, summarize, validTz,
  type Adjustment, type DayRow, type HrConfig, type Occurrence, type Punch, type PunchKind, type SchedDay, type Summary,
} from "./hr-math.js";

export const DISCLAIMER = {
  "pt-BR": "Regras configuráveis; confirme com seu contador. O sistema não embute lei trabalhista de nenhum país.",
  en: "Configurable rules; confirm with your accountant. The system embeds no country's labor law.",
  "zh-CN": "规则可自行配置;请与您的会计师确认。系统不内置任何国家的劳动法规。",
  es: "Reglas configurables; confirme con su contador. El sistema no incorpora la legislación laboral de ningún país.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const KINDS = ["in", "break_start", "break_end", "out"] as const;
const num = (min: number, max: number) => z.number().min(min).max(max);

export const configSchema = z.object({
  lateToleranceMin: num(0, 240), overtimeToleranceMin: num(0, 240), minBreakMin: num(0, 480), breakRequiredAfterMin: num(0, 1440),
  autoDeductMinBreak: z.boolean(), maxSessionHours: num(1, 48), overtimeMode: z.enum(["pay", "bank"]), overtimeMultiplier: num(0, 10),
  nightStart: z.string().regex(HHMM), nightEnd: z.string().regex(HHMM), nightPct: num(0, 500),
  absenceDeductPct: num(0, 100), lateDeductPct: num(0, 100), monthDivisorDays: num(1, 31), monthlyHours: num(1, 744), dailyHours: num(1, 24),
  adjustMaxBackDays: num(0, 3650),
}).partial().strict();

export const employeeSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(160),
  document: z.string().trim().max(60).nullish(),
  jobTitle: z.string().trim().max(120).nullish(),
  sector: z.string().trim().max(120).nullish(),
  brandIds: z.array(z.string().regex(UUID)).max(100).default([]),
  country: z.string().trim().length(2).toUpperCase().nullish(),
  currency: z.string().trim().length(3).toUpperCase(),
  contractType: z.string().trim().max(80).nullish(),
  hireDate: z.string().regex(DAY),
  terminationDate: z.string().regex(DAY).nullish(),
  salaryAmount: z.number().min(0).max(1e12).default(0),
  salaryBasis: z.enum(["month", "hour", "day"]).default("month"),
  timezone: z.string().trim().min(1).max(60).default("UTC"),
  scheduleId: z.string().regex(UUID).nullish(),
  userId: z.string().regex(UUID).nullish(),
  bankOpeningMin: z.number().int().min(-1e6).max(1e6).default(0),
  status: z.enum(["active", "inactive", "terminated"]).default("active"),
});
export const scheduleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  days: z.array(z.object({ dow: z.number().int().min(0).max(6), start: z.string().regex(HHMM), end: z.string().regex(HHMM), breakMin: z.number().int().min(0).max(480).default(0) })).max(14),
  active: z.boolean().default(true),
});
export const occurrenceSchema = z.object({
  employeeId: z.string().regex(UUID), kind: z.enum(["falta", "atestado", "ferias", "folga", "outro"]),
  from: z.string().regex(DAY), to: z.string().regex(DAY), paid: z.boolean().default(true), note: z.string().trim().max(500).nullish(),
}).refine((o) => o.to >= o.from, "to < from");
export const adjustSchema = z.object({
  action: z.enum(["edit", "void", "add"]), punchId: z.number().int().positive().optional(),
  newAt: z.string().datetime({ offset: true }).optional(), newKind: z.enum(KINDS).optional(),
  reason: z.string().trim().min(3).max(500),
});
export const punchSchema = z.object({ kind: z.enum(KINDS) });
export const publicPunchSchema = z.object({ key: z.string().min(8).max(64), code: z.string().trim().min(1).max(40), pin: z.string().regex(/^\d{4,8}$/), kind: z.enum(KINDS).optional() });

export type Level = "manage" | "team" | "self";
export interface Access { emp: any; level: Level }

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return salt.toString("hex") + ":" + scryptSync(pin, salt, 32).toString("hex");
}
/** Hash de mentira (PIN aleatorio): faz o scrypt rodar mesmo quando a matricula nao existe (V15-12). */
const DUMMY_PIN_HASH = hashPin(randomBytes(8).toString("hex"));
/** Serializacao com chaves ordenadas (o jsonb do banco reordena as chaves). */
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x));
const nextMonth = (m: string): string => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y! + 1}-01` : `${y}-${String(mo! + 1).padStart(2, "0")}`; };
export function checkPin(pin: string, stored: string | null): boolean {
  if (!stored) return false;
  const [s, h] = stored.split(":");
  if (!s || !h) return false;
  const got = scryptSync(pin, Buffer.from(s, "hex"), 32);
  const want = Buffer.from(h, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Proximo registro permitido a partir do ultimo ponto efetivo (maquina de estados do relogio). */
export function allowedKinds(last: { kind: PunchKind; at: Date } | null, cfg: HrConfig, at: Date): PunchKind[] {
  if (!last || last.kind === "out" || (at.getTime() - last.at.getTime()) / 3_600_000 > cfg.maxSessionHours) return ["in"];
  if (last.kind === "in" || last.kind === "break_end") return ["break_start", "out"];
  return ["break_end"];
}

@Injectable()
export class HrService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly crypto: CryptoService) {}

  // ------------------------------------------------------------------ acesso
  /** V15-8: RH completo (salario, folha, documentos) so para quem enxerga TODAS as casas; administrador limitado a casas cai no nivel de equipe (so as suas casas). */
  isManage(user: SessionUser): boolean { return can(user, "hr.manage") && hasAllBrands(user); }
  levelOf(user: SessionUser): "manage" | "team" | null {
    return this.isManage(user) ? "manage" : can(user, "hr.team") ? "team" : null;
  }
  requireStaff(user: SessionUser): "manage" | "team" {
    const l = this.levelOf(user);
    if (!l) throw forbidden("permissao necessaria: hr.team");
    return l;
  }
  requireManage(user: SessionUser): void {
    if (!this.isManage(user)) throw forbidden("permissao necessaria: hr.manage (todas as casas)");
  }
  private inScope(user: SessionUser, e: any): boolean {
    if (user.brandIds === "all") return true;
    const b: string[] = e.brand_ids ?? [];
    return b.length === 0 || b.some((x) => (user.brandIds as string[]).includes(x));
  }
  /** Funcionario e visivel para: hr.manage (todos), hr.team (das suas casas) ou o proprio usuario vinculado. */
  async access(tx: Tx, user: SessionUser, employeeId: string): Promise<Access> {
    if (!UUID.test(employeeId)) throw notFound("funcionario");
    const emp = await one(tx, sql`select * from hr_employees where id = ${employeeId}`);
    if (!emp) throw notFound("funcionario");
    const own = emp.user_id === user.id;
    const staff = this.levelOf(user);
    if (staff === "manage") return { emp, level: "manage" };
    if (staff === "team" && this.inScope(user, emp)) return { emp, level: "team" };
    if (own) return { emp, level: "self" };
    throw forbidden("sem acesso a este funcionario");
  }
  async myEmployee(tx: Tx, user: SessionUser): Promise<any | null> {
    return (await one(tx, sql`select * from hr_employees where user_id = ${user.id}`)) ?? null;
  }

  view(e: any, level: Level) {
    const base = {
      id: e.id, code: e.code, name: e.name, jobTitle: e.job_title, sector: e.sector, brandIds: e.brand_ids, country: e.country, currency: e.currency,
      contractType: e.contract_type, hireDate: String(e.hire_date).slice(0, 10), terminationDate: e.termination_date ? String(e.termination_date).slice(0, 10) : null,
      timezone: e.timezone, scheduleId: e.schedule_id, userId: e.user_id, status: e.status, hasPin: !!e.pin_hash,
    };
    if (level === "team") return base; // sem salario nem documento
    return { ...base, salaryAmount: Number(e.salary_amount), salaryBasis: e.salary_basis, bankOpeningMin: e.bank_opening_min, documentLast4: e.doc_last4 };
  }

  // ------------------------------------------------------------------ configuracao
  async settings(tx: Tx, tenantId: string): Promise<{ cfg: HrConfig; punchKey: string }> {
    await tx.execute(sql`insert into hr_settings (tenant_id) values (${tenantId}) on conflict do nothing`);
    await tx.execute(sql`insert into hr_punch_keys (tenant_id) values (${tenantId}) on conflict do nothing`);
    const r = (await one(tx, sql`select s.config, k.punch_key from hr_settings s join hr_punch_keys k on k.tenant_id = s.tenant_id where s.tenant_id = ${tenantId}`))!;
    return { cfg: { ...DEFAULT_HR_CONFIG, ...(r.config as Partial<HrConfig>) }, punchKey: r.punch_key };
  }
  async getConfig(user: SessionUser) {
    const level = this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await this.settings(tx, user.tenantId);
      return { config: s.cfg, defaults: DEFAULT_HR_CONFIG, punchKey: level === "manage" ? s.punchKey : null, baseCurrency: user.baseCurrency, disclaimer: DISCLAIMER };
    });
  }
  async setConfig(user: SessionUser, body: z.infer<typeof configSchema>, ip?: string) {
    this.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.settings(tx, user.tenantId);
      const next = { ...cur.cfg, ...body };
      await tx.execute(sql`update hr_settings set config = ${JSON.stringify(next)}::jsonb, updated_at = now() where tenant_id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "hr.config_update", { type: "hr_settings" }, { before: cur.cfg, after: next }, ip);
      return { config: next };
    });
  }
  async rotatePunchKey(user: SessionUser, ip?: string) {
    this.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.settings(tx, user.tenantId);
      const r = await one(tx, sql`update hr_punch_keys set punch_key = replace(gen_random_uuid()::text, '-', '') where tenant_id = ${user.tenantId} returning punch_key`);
      await this.audit.log(tx, user.tenantId, user, "hr.punch_key_rotate", { type: "hr_settings" }, {}, ip);
      return { punchKey: r!.punch_key as string };
    });
  }

  // ------------------------------------------------------------------ funcionarios
  async listEmployees(user: SessionUser) {
    const level = this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const all = await rows(tx, sql`select * from hr_employees order by name`);
      return { items: all.filter((e) => level === "manage" || this.inScope(user, e)).map((e) => this.view(e, level)), disclaimer: DISCLAIMER };
    });
  }
  async getEmployee(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await this.access(tx, user, id);
      const v: Record<string, unknown> = this.view(a.emp, a.level);
      if (a.level === "manage" && a.emp.doc_enc) v.document = this.crypto.decrypt(a.emp.doc_enc);
      return v;
    });
  }
  async me(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const e = await this.myEmployee(tx, user);
      return e ? this.view(e, "self") : null;
    });
  }

  private async validateEmployee(tx: Tx, b: z.infer<typeof employeeSchema>, exceptId?: string) {
    if (!validTz(b.timezone)) throw badRequest("fuso horario invalido");
    if (b.terminationDate && b.terminationDate < b.hireDate) throw badRequest("desligamento antes da admissao");
    if (b.userId && !(await one(tx, sql`select 1 from users where id = ${b.userId}`))) throw badRequest("usuario inexistente");
    if (b.scheduleId && !(await one(tx, sql`select 1 from hr_schedules where id = ${b.scheduleId}`))) throw badRequest("escala inexistente");
    if (b.brandIds.length) {
      const ok = await rows(tx, sql`select id from brands where id = any(${arr(b.brandIds)}::uuid[])`);
      if (ok.length !== new Set(b.brandIds).size) throw badRequest("casa inexistente");
    }
    if (await one(tx, sql`select 1 from hr_employees where lower(code) = lower(${b.code}) and (${exceptId ?? null}::uuid is null or id <> ${exceptId ?? null}::uuid)`))
      throw new ApiException(409, "duplicate_code", "matricula ja usada");
    if (b.userId && (await one(tx, sql`select 1 from hr_employees where user_id = ${b.userId} and (${exceptId ?? null}::uuid is null or id <> ${exceptId ?? null}::uuid)`)))
      throw new ApiException(409, "duplicate_user", "usuario ja vinculado a outro funcionario");
  }

  async createEmployee(user: SessionUser, b: z.infer<typeof employeeSchema>, ip?: string) {
    this.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.validateEmployee(tx, b);
      const doc = b.document ? this.crypto.encrypt(b.document) : null;
      const r = (await one(tx, sql`
        insert into hr_employees (tenant_id, user_id, code, name, doc_enc, doc_last4, job_title, sector, brand_ids, country, currency, contract_type, hire_date, termination_date,
          salary_amount, salary_basis, timezone, schedule_id, bank_opening_min, status)
        values (${user.tenantId}, ${b.userId ?? null}, ${b.code}, ${b.name}, ${doc}, ${b.document ? b.document.slice(-4) : null}, ${b.jobTitle ?? null}, ${b.sector ?? null},
          ${arr(b.brandIds)}::uuid[], ${b.country ?? null}, ${b.currency}, ${b.contractType ?? null}, ${b.hireDate}, ${b.terminationDate ?? null},
          ${b.salaryAmount}, ${b.salaryBasis}, ${b.timezone}, ${b.scheduleId ?? null}, ${b.bankOpeningMin}, ${b.status})
        returning *`))!;
      await this.audit.log(tx, user.tenantId, user, "hr.employee_create", { type: "hr_employee", id: r.id }, { code: b.code, name: b.name }, ip);
      return this.view(r, "manage");
    });
  }
  async updateEmployee(user: SessionUser, id: string, b: z.infer<typeof employeeSchema>, ip?: string) {
    this.requireManage(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp } = await this.access(tx, user, id);
      await this.validateEmployee(tx, b, id);
      // documento: ausente (undefined) = manter; vazio/null = apagar
      const keepDoc = b.document === undefined;
      const doc = keepDoc ? emp.doc_enc : b.document ? this.crypto.encrypt(b.document) : null;
      const last4 = keepDoc ? emp.doc_last4 : b.document ? b.document.slice(-4) : null;
      const r = (await one(tx, sql`
        update hr_employees set user_id = ${b.userId ?? null}, code = ${b.code}, name = ${b.name}, doc_enc = ${doc}, doc_last4 = ${last4}, job_title = ${b.jobTitle ?? null},
          sector = ${b.sector ?? null}, brand_ids = ${arr(b.brandIds)}::uuid[], country = ${b.country ?? null}, currency = ${b.currency}, contract_type = ${b.contractType ?? null},
          hire_date = ${b.hireDate}, termination_date = ${b.terminationDate ?? null}, salary_amount = ${b.salaryAmount}, salary_basis = ${b.salaryBasis}, timezone = ${b.timezone},
          schedule_id = ${b.scheduleId ?? null}, bank_opening_min = ${b.bankOpeningMin}, status = ${b.status}
        where id = ${id} returning *`))!;
      const changed = (k: string, a: unknown, c: unknown) => (String(a ?? "") !== String(c ?? "") ? { [k]: { de: a, para: c } } : {});
      await this.audit.log(tx, user.tenantId, user, "hr.employee_update", { type: "hr_employee", id }, {
        ...changed("salary", emp.salary_amount, r.salary_amount), ...changed("status", emp.status, r.status), ...changed("currency", emp.currency, r.currency), documentChanged: !keepDoc,
      }, ip);
      return this.view(r, "manage");
    });
  }
  async setPin(user: SessionUser, id: string, pin: string | undefined, ip?: string) {
    this.requireManage(user);
    if (pin !== undefined && !/^\d{6,8}$/.test(pin)) throw badRequest("PIN deve ter de 6 a 8 digitos");
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.access(tx, user, id);
      const p = pin ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
      await tx.execute(sql`update hr_employees set pin_hash = ${hashPin(p)}, pin_failed = 0, pin_locked_until = null where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "hr.pin_set", { type: "hr_employee", id }, {}, ip);
      return { pin: p }; // exibido uma unica vez
    });
  }

  // ------------------------------------------------------------------ escalas
  private sched(r: any) { return { id: r.id, name: r.name, days: r.days as SchedDay[], active: r.active }; }
  async listSchedules(user: SessionUser) {
    this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => ({ items: (await rows(tx, sql`select * from hr_schedules order by name`)).map((r) => this.sched(r)) }));
  }
  async saveSchedule(user: SessionUser, id: string | null, b: z.infer<typeof scheduleSchema>, ip?: string) {
    this.requireStaff(user);
    if (new Set(b.days.map((d) => d.dow)).size !== b.days.length) throw badRequest("dia da semana repetido na escala");
    return this.db.withTenant(user.tenantId, async (tx) => {
      // V15-6: escala usada por funcionario com folha fechada nao muda no lugar (o espelho recalcula ao vivo): crie outra escala e vincule.
      if (id && UUID.test(id)) {
        const cur = await one(tx, sql`select days from hr_schedules where id = ${id}`);
        if (cur && stable(cur.days) !== stable(b.days) &&
          await one(tx, sql`select 1 from hr_payroll_lines l join hr_payrolls p on p.id = l.payroll_id join hr_employees e on e.id = l.employee_id where p.status = 'closed' and e.schedule_id = ${id} limit 1`)) {
          throw new ApiException(409, "period_closed", "escala usada em folha fechada: crie uma nova escala e vincule aos funcionarios (ou reabra a folha)");
        }
      }
      const r = id
        ? await one(tx, sql`update hr_schedules set name = ${b.name}, days = ${JSON.stringify(b.days)}::jsonb, active = ${b.active} where id = ${id} returning *`)
        : await one(tx, sql`insert into hr_schedules (tenant_id, name, days, active) values (${user.tenantId}, ${b.name}, ${JSON.stringify(b.days)}::jsonb, ${b.active}) returning *`);
      if (!r) throw notFound("escala");
      await this.audit.log(tx, user.tenantId, user, id ? "hr.schedule_update" : "hr.schedule_create", { type: "hr_schedule", id: r.id }, { name: b.name }, ip);
      return this.sched(r);
    });
  }

  // ------------------------------------------------------------------ ocorrencias
  async listOccurrences(user: SessionUser, q: { employeeId?: string; from?: string; to?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      let empIds: string[];
      if (q.employeeId) { await this.access(tx, user, q.employeeId); empIds = [q.employeeId]; }
      else {
        this.requireStaff(user);
        empIds = (await rows(tx, sql`select * from hr_employees`)).filter((e) => this.levelOf(user) === "manage" || this.inScope(user, e)).map((e) => e.id);
      }
      const r = await rows(tx, sql`
        select o.*, e.name as employee_name from hr_occurrences o join hr_employees e on e.id = o.employee_id
        where o.employee_id = any(${arr(empIds)}::uuid[]) and (${q.to ?? null}::date is null or o.from_date <= ${q.to ?? null}::date) and (${q.from ?? null}::date is null or o.to_date >= ${q.from ?? null}::date)
        order by o.from_date desc limit 500`);
      return { items: r.map((o) => ({ id: o.id, employeeId: o.employee_id, employeeName: o.employee_name, kind: o.kind, from: String(o.from_date).slice(0, 10), to: String(o.to_date).slice(0, 10), paid: o.paid, note: o.note })) };
    });
  }
  /** V15-6: competencias (YYYY-MM) tocadas por um intervalo que ja estao fechadas. */
  private async closedMonthIn(tx: Tx, from: string, to: string): Promise<boolean> {
    const months: string[] = [];
    for (let m = from.slice(0, 7); m <= to.slice(0, 7) && months.length < 600; m = nextMonth(m)) months.push(m);
    return !!(await one(tx, sql`select 1 from hr_payrolls where status = 'closed' and period = any(${arr(months)}::text[])`));
  }
  /** V15-7: quem tem so hr.team nao mexe no proprio vinculo (ponto, ocorrencia). */
  private noSelfEdit(user: SessionUser, emp: any): void {
    if (emp.user_id === user.id && !this.isManage(user)) throw forbidden("segregacao: voce nao pode alterar o proprio ponto/ocorrencias; peca a outro gestor ou ao RH");
  }
  async addOccurrence(user: SessionUser, b: z.infer<typeof occurrenceSchema>, ip?: string) {
    this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp } = await this.access(tx, user, b.employeeId);
      this.noSelfEdit(user, emp);
      if (await this.closedMonthIn(tx, b.from, b.to)) throw new ApiException(409, "period_closed", "competencia fechada: reabra a folha para lancar ocorrencia");
      const r = (await one(tx, sql`insert into hr_occurrences (tenant_id, employee_id, kind, from_date, to_date, paid, note, created_by)
        values (${user.tenantId}, ${b.employeeId}, ${b.kind}, ${b.from}, ${b.to}, ${b.paid}, ${b.note ?? null}, ${user.id}) returning id`))!;
      await this.audit.log(tx, user.tenantId, user, "hr.occurrence_add", { type: "hr_employee", id: b.employeeId }, { kind: b.kind, from: b.from, to: b.to, paid: b.paid }, ip);
      return { id: r.id as string };
    });
  }
  async removeOccurrence(user: SessionUser, id: string, ip?: string) {
    this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const o = UUID.test(id) ? await one(tx, sql`select * from hr_occurrences where id = ${id}`) : null;
      if (!o) throw notFound("ocorrencia");
      const { emp } = await this.access(tx, user, o.employee_id);
      this.noSelfEdit(user, emp);
      if (await this.closedMonthIn(tx, String(o.from_date).slice(0, 10), String(o.to_date).slice(0, 10))) throw new ApiException(409, "period_closed", "competencia fechada: reabra a folha para remover a ocorrencia");
      await tx.execute(sql`delete from hr_occurrences where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "hr.occurrence_remove", { type: "hr_employee", id: o.employee_id }, { kind: o.kind, from: String(o.from_date).slice(0, 10), to: String(o.to_date).slice(0, 10) }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ ponto
  async loadPunches(tx: Tx, employeeId: string, from?: Date, to?: Date): Promise<{ punches: Punch[]; adjustments: Adjustment[]; raw: any[] }> {
    const raw = await rows(tx, sql`select * from hr_punches where employee_id = ${employeeId}
      and (${from ?? null}::timestamptz is null or at >= ${from ?? null}::timestamptz) and (${to ?? null}::timestamptz is null or at < ${to ?? null}::timestamptz) order by at, id`);
    const adj = await rows(tx, sql`select * from hr_punch_adjustments where employee_id = ${employeeId} order by id`);
    const punches: Punch[] = raw.map((p) => ({ id: Number(p.id), kind: p.kind, at: new Date(p.at) }));
    const adjustments: Adjustment[] = adj.map((a) => ({ id: Number(a.id), punchId: a.punch_id === null ? null : Number(a.punch_id), action: a.action, newAt: a.new_at ? new Date(a.new_at) : null, newKind: a.new_kind }));
    return { punches: effectivePunches(punches, adjustments), adjustments, raw: raw.map((p) => ({ ...p, _adj: adj.filter((a) => String(a.punch_id) === String(p.id)) })) };
  }

  private async lastPunch(tx: Tx, employeeId: string): Promise<Punch | null> {
    const { punches } = await this.loadPunches(tx, employeeId, new Date(now().getTime() - 3 * 86_400_000));
    return punches.sort((a, b) => a.at.getTime() - b.at.getTime()).at(-1) ?? null;
  }

  private async clockState(tx: Tx, emp: any, cfg: HrConfig) {
    const t = now();
    const last = await this.lastPunch(tx, emp.id);
    const { punches } = await this.loadPunches(tx, emp.id, new Date(t.getTime() - 2 * 86_400_000));
    const today = localDay(t, emp.timezone);
    return {
      employee: { id: emp.id, name: emp.name, timezone: emp.timezone },
      serverTime: t.toISOString(), today,
      last: last ? { kind: last.kind, at: last.at.toISOString() } : null,
      allowed: emp.status === "active" ? allowedKinds(last ? { kind: last.kind, at: last.at } : null, cfg, t) : [],
      todayPunches: punches.filter((p) => localDay(p.at, emp.timezone) === today).sort((a, b) => a.at.getTime() - b.at.getTime()).map((p) => ({ id: p.id, kind: p.kind, at: p.at.toISOString() })),
    };
  }

  async clock(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const emp = await this.myEmployee(tx, user);
      if (!emp) return { employee: null };
      return this.clockState(tx, emp, (await this.settings(tx, user.tenantId)).cfg);
    });
  }

  private async register(tx: Tx, tenantId: string, emp: any, kind: PunchKind, source: "self" | "pin", ip?: string, device?: string) {
    const { cfg } = await this.settings(tx, tenantId);
    const t = now();
    if (emp.status !== "active" || (emp.termination_date && localDay(t, emp.timezone) > String(emp.termination_date).slice(0, 10))) throw new ApiException(409, "employee_inactive", "funcionario inativo");
    const last = await this.lastPunch(tx, emp.id);
    const ok = allowedKinds(last ? { kind: last.kind, at: last.at } : null, cfg, t);
    if (!ok.includes(kind)) throw new ApiException(409, "invalid_punch_sequence", "sequencia de ponto invalida", { allowed: ok });
    // Horario do SERVIDOR (now() do banco). O relogio do aparelho nunca e usado.
    const r = (await one(tx, sql`insert into hr_punches (tenant_id, employee_id, kind, tz, ip, device, source)
      values (${tenantId}, ${emp.id}, ${kind}, ${emp.timezone}, ${ip ?? null}, ${(device ?? "").slice(0, 300) || null}, ${source}) returning id, at`))!;
    return { id: Number(r.id), at: new Date(r.at).toISOString() };
  }

  async punch(user: SessionUser, kind: PunchKind, ip?: string, device?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const emp = await this.myEmployee(tx, user);
      if (!emp) throw new ApiException(409, "no_employee", "seu usuario nao esta vinculado a um funcionario");
      const p = await this.register(tx, user.tenantId, emp, kind, "self", ip, device);
      return { punch: p, ...(await this.clockState(tx, emp, (await this.settings(tx, user.tenantId)).cfg)) };
    });
  }

  /** Ponto com PIN (sem login). Erro generico para nao revelar se a matricula existe; bloqueio apos 5 erros. */
  async publicPunch(b: z.infer<typeof publicPunchSchema>, ip?: string, device?: string) {
    const t = (await this.db.rawRows(sql`select hr_tenant_by_punch_key(${b.key}) as t`))[0]?.t as string | null | undefined;
    const bad = () => new ApiException(401, "invalid_credentials", "matricula ou PIN invalidos");
    // V15-12: limite por chave+matricula (Redis; vale com varios processos), igual exista ou nao a matricula.
    const rl = createHash("sha256").update(`${b.key}|${b.code.toLowerCase()}`).digest("hex").slice(0, 32);
    if ((await sharedHit(`punch:${rl}`, 900)) > 30) throw new ApiException(429, "too_many_attempts", "muitas tentativas; aguarde alguns minutos");
    if (!t) { checkPin(b.pin, DUMMY_PIN_HASH); throw bad(); }
    return this.db.withTenant(t, async (tx) => {
      const emp = await one(tx, sql`select * from hr_employees where lower(code) = lower(${b.code})`);
      // resposta e custo (scrypt) iguais para matricula inexistente, sem PIN ou bloqueada: nao ha oraculo de existencia
      if (!emp || !emp.pin_hash) { checkPin(b.pin, DUMMY_PIN_HASH); throw bad(); }
      if (emp.pin_locked_until && new Date(emp.pin_locked_until) > now()) { checkPin(b.pin, DUMMY_PIN_HASH); throw bad(); }
      if (!checkPin(b.pin, emp.pin_hash)) {
        await tx.execute(sql`update hr_employees set pin_failed = pin_failed + 1, pin_locked_until = case when pin_failed + 1 >= 5 then now() + interval '15 minutes' else pin_locked_until end where id = ${emp.id}`);
        // a transacao precisa confirmar o contador: devolvemos o erro depois do commit
        return { __error: bad() } as never;
      }
      if (emp.pin_failed) await tx.execute(sql`update hr_employees set pin_failed = 0, pin_locked_until = null where id = ${emp.id}`);
      const cfg = (await this.settings(tx, t)).cfg;
      const p = b.kind ? await this.register(tx, t, emp, b.kind, "pin", ip, device) : null;
      return { punch: p, ...(await this.clockState(tx, emp, cfg)) };
    }).then((r: any) => { if (r?.__error) throw r.__error; return r; });
  }

  async punchesOf(user: SessionUser, employeeId: string, q: { from?: string; to?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp } = await this.access(tx, user, employeeId);
      const from = q.from && DAY.test(q.from) ? new Date(q.from + "T00:00:00Z") : new Date(now().getTime() - 7 * 86_400_000);
      const to = q.to && DAY.test(q.to) ? new Date(addDays(q.to, 2) + "T00:00:00Z") : new Date(now().getTime() + 86_400_000);
      const r = await this.loadPunches(tx, employeeId, new Date(from.getTime() - 86_400_000), to);
      return {
        employeeId, timezone: emp.timezone,
        punches: r.raw.map((p) => {
          const adjs = p._adj as any[];
          const last = adjs.at(-1);
          return {
            id: Number(p.id), kind: p.kind, at: new Date(p.at).toISOString(), tz: p.tz, ip: p.ip, device: p.device, source: p.source,
            adjusted: last ? { action: last.action, newAt: last.new_at ? new Date(last.new_at).toISOString() : null, newKind: last.new_kind, reason: last.reason, by: last.by_name, at: new Date(last.created_at).toISOString() } : null,
          };
        }),
        added: (await rows(tx, sql`select * from hr_punch_adjustments where employee_id = ${employeeId} and action = 'add' order by id`)).map((a) => ({ id: Number(a.id), kind: a.new_kind, at: new Date(a.new_at).toISOString(), reason: a.reason, by: a.by_name })),
      };
    });
  }

  /** Ajuste manual: so gestor (hr.team/hr.manage), com justificativa; o registro original NUNCA e alterado nem apagado. */
  async adjust(user: SessionUser, employeeId: string, b: z.infer<typeof adjustSchema>, ip?: string) {
    this.requireStaff(user);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp } = await this.access(tx, user, employeeId);
      this.noSelfEdit(user, emp); // V15-7
      if (b.action === "add") {
        if (!b.newAt || !b.newKind) throw badRequest("add exige newAt e newKind");
      } else {
        if (!b.punchId) throw badRequest("punchId obrigatorio");
        const p = await one(tx, sql`select * from hr_punches where id = ${b.punchId} and employee_id = ${employeeId}`);
        if (!p) throw notFound("registro de ponto");
        if (b.action === "edit" && !b.newAt && !b.newKind) throw badRequest("edit exige newAt ou newKind");
      }
      if (b.newAt && new Date(b.newAt).getTime() > now().getTime() + 5 * 60_000) throw badRequest("horario no futuro");
      // V15-7: limite de retroatividade (so hr.manage passa dele).
      if (!this.isManage(user)) {
        const maxBack = (await this.settings(tx, user.tenantId)).cfg.adjustMaxBackDays;
        const refs: number[] = [];
        if (b.newAt) refs.push(new Date(b.newAt).getTime());
        if (b.punchId) { const p = await one(tx, sql`select at from hr_punches where id = ${b.punchId}`); if (p) refs.push(new Date(p.at).getTime()); }
        if (refs.some((t) => now().getTime() - t > maxBack * 86_400_000)) throw new ApiException(403, "retroactive_limit", `ajuste retroativo alem de ${maxBack} dias exige RH (hr.manage)`);
      }
      if (await this.periodClosed(tx, b.newAt ? localDay(new Date(b.newAt), emp.timezone) : null, emp, b.punchId)) throw new ApiException(409, "period_closed", "competencia fechada: reabra a folha para ajustar");
      const r = (await one(tx, sql`insert into hr_punch_adjustments (tenant_id, employee_id, punch_id, action, new_at, new_kind, reason, by_user, by_name)
        values (${user.tenantId}, ${employeeId}, ${b.punchId ?? null}, ${b.action}, ${b.newAt ?? null}, ${b.newKind ?? null}, ${b.reason}, ${user.id}, ${user.name}) returning id`))!;
      await this.audit.log(tx, user.tenantId, user, "hr.punch_adjust", { type: "hr_employee", id: employeeId }, { adjustmentId: Number(r.id), action: b.action, punchId: b.punchId ?? null, newAt: b.newAt ?? null, newKind: b.newKind ?? null, reason: b.reason }, ip);
      return { id: Number(r.id) };
    });
  }

  /** Impede mexer no ponto de competencia ja fechada (a reabertura e auditada e libera). */
  private async periodClosed(tx: Tx, newDay: string | null, emp: any, punchId?: number): Promise<boolean> {
    const days: string[] = [];
    if (newDay) days.push(newDay);
    if (punchId) {
      const p = await one(tx, sql`select at from hr_punches where id = ${punchId}`);
      if (p) days.push(localDay(new Date(p.at), emp.timezone));
    }
    for (const d of days) if (await one(tx, sql`select 1 from hr_payrolls where status = 'closed' and period = ${d.slice(0, 7)}`)) return true;
    return false;
  }

  // ------------------------------------------------------------------ espelho
  /** Dias + resumo do periodo (e saldo do banco) de um funcionario. */
  async computeMirror(tx: Tx, emp: any, period: string, cfg: HrConfig) {
    const pb = periodBounds(period);
    const hire = String(emp.hire_date).slice(0, 10);
    const term = emp.termination_date ? String(emp.termination_date).slice(0, 10) : null;
    const bankFrom = cfg.overtimeMode === "bank" ? (addDays(pb.from, -730) > hire ? addDays(pb.from, -730) : hire) : pb.from;
    const from = new Date(addDays(bankFrom, -2) + "T00:00:00Z");
    const to = new Date(addDays(pb.to, 3) + "T00:00:00Z");
    const { punches } = await this.loadPunches(tx, emp.id, from, to);
    const sch = emp.schedule_id ? await one(tx, sql`select days from hr_schedules where id = ${emp.schedule_id}`) : null;
    const occ: Occurrence[] = (await rows(tx, sql`select * from hr_occurrences where employee_id = ${emp.id} and to_date >= ${bankFrom}::date and from_date <= ${pb.to}::date`))
      .map((o) => ({ kind: o.kind, from: String(o.from_date).slice(0, 10), to: String(o.to_date).slice(0, 10), paid: o.paid }));
    const { days, orphans } = analyzeDays({ punches, tz: emp.timezone, schedule: (sch?.days as SchedDay[]) ?? null, occurrences: occ, cfg, from: bankFrom, to: pb.to, hire, termination: term, today: localDay(now(), emp.timezone) });
    const summary: Summary = summarize(days, pb.from, pb.to);
    const bankMin = cfg.overtimeMode === "bank" ? emp.bank_opening_min + days.reduce((a, d) => a + d.bankDeltaMin, 0) : null;
    const periodDays: DayRow[] = days.filter((d) => d.day >= pb.from && d.day <= pb.to);
    return { period, days: periodDays, summary, bankMin, orphans, hasSchedule: !!sch, hire, termination: term };
  }

  async mirror(user: SessionUser, employeeId: string, period: string) {
    if (!PERIOD.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { emp, level } = await this.access(tx, user, employeeId);
      const cfg = (await this.settings(tx, user.tenantId)).cfg;
      const m = await this.computeMirror(tx, emp, period, cfg);
      return { employee: this.view(emp, level === "self" ? "self" : "team"), config: { overtimeMode: cfg.overtimeMode }, ...m, disclaimer: DISCLAIMER };
    });
  }
}
