import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { ApiException, badRequest, notFound } from "../common/http.js";
import { now } from "../common/clock.js";
import {
  addDays, convert, displayStatus, installmentDates, lastDayOf, periodOf, recurrenceDates, remainingOf, round2, splitInstallments, toCents,
} from "./fin-math.js";

export const DISCLAIMER = {
  "pt-BR": "Gestão gerencial; não substitui contabilidade oficial.",
  en: "Management accounting; does not replace official accounting.",
  "zh-CN": "管理性财务;不能替代正式会计。",
  es: "Gestión gerencial; no sustituye la contabilidad oficial.",
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const id = z.string().regex(UUID);
const cur = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,10}$/);
const money = z.union([z.number(), z.string()]).transform(Number).pipe(z.number().positive().max(1e13));

export const SOURCES = ["game", "payroll", "influencers", "team", "messages"] as const;
export const DEFAULT_CONFIG = {
  sources: { game: true, payroll: true, influencers: true, team: false, messages: true } as Record<(typeof SOURCES)[number], boolean>,
  alertDays: 3, payrollDueDays: 5, influencerDueDays: 5, horizonDays: 90, includeWithdrawalForecast: false,
};
export type FinConfig = typeof DEFAULT_CONFIG;

export const configSchema = z.object({
  sources: z.object({ game: z.boolean(), payroll: z.boolean(), influencers: z.boolean(), team: z.boolean(), messages: z.boolean() }).partial(),
  alertDays: z.number().int().min(0).max(60), payrollDueDays: z.number().int().min(0).max(60), influencerDueDays: z.number().int().min(0).max(90),
  horizonDays: z.number().int().min(7).max(365), includeWithdrawalForecast: z.boolean(),
}).partial().strict();
export const categorySchema = z.object({
  code: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(120), names: z.record(z.string(), z.string().max(120)).default({}),
  kind: z.enum(["revenue", "cost", "expense"]), active: z.boolean().default(true), sort: z.number().int().min(0).max(9999).default(0), systemKey: z.string().max(40).nullish(),
});
export const costCenterSchema = z.object({
  name: z.string().trim().min(1).max(120), kind: z.enum(["brand", "country", "sector"]).default("sector"), brandId: id.nullish(),
  country: z.string().trim().length(2).toUpperCase().nullish(), active: z.boolean().default(true),
});
export const accountSchema = z.object({
  name: z.string().trim().min(1).max(120), kind: z.enum(["bank", "wallet", "payment_channel", "crypto", "cash"]).default("bank"), currency: cur,
  openingBalance: z.number().min(-1e13).max(1e13).default(0), openingDate: z.string().regex(DAY).optional(), brandId: id.nullish(), active: z.boolean().default(true),
});
export const partySchema = z.object({
  name: z.string().trim().min(1).max(160), kind: z.enum(["supplier", "customer", "both"]).default("supplier"),
  document: z.string().trim().max(60).nullish(), note: z.string().max(500).nullish(), active: z.boolean().default(true),
});
const entryBase = {
  direction: z.enum(["in", "out"]), description: z.string().trim().min(1).max(300), categoryId: id, costCenterId: id.nullish(), accountId: id.nullish(), partyId: id.nullish(),
  brandId: id.nullish(), country: z.string().trim().length(2).toUpperCase().nullish(), currency: cur.optional(), amount: money,
  competenceDate: z.string().regex(DAY).optional(), dueDate: z.string().regex(DAY).nullish(), attachmentUrl: z.string().trim().url().max(1000).refine((v) => /^https:\/\//i.test(v), "anexo: so links https").nullish(), notes: z.string().max(1000).nullish(),
};
export const entrySchema = z.object({
  ...entryBase, installments: z.number().int().min(1).max(120).default(1),
  paidOn: z.string().regex(DAY).nullish(), // lancamento ja realizado: baixa total nesta data (exige conta)
});
export const entryPatchSchema = z.object({
  description: entryBase.description, categoryId: id, costCenterId: id.nullable(), accountId: id.nullable(), partyId: id.nullable(), brandId: id.nullable(),
  country: entryBase.country, dueDate: z.string().regex(DAY).nullable(), attachmentUrl: entryBase.attachmentUrl, notes: z.string().max(1000).nullable(), amount: money,
}).partial().strict();
export const settleSchema = z.object({ amount: money.optional(), paidOn: z.string().regex(DAY).optional(), accountId: id.nullish(), note: z.string().max(300).nullish() });
export const recurrenceSchema = z.object({
  direction: z.enum(["in", "out"]), description: entryBase.description, categoryId: id, costCenterId: id.nullish(), accountId: id.nullish(), partyId: id.nullish(),
  brandId: id.nullish(), country: entryBase.country, currency: cur.optional(), amount: money,
  frequency: z.enum(["weekly", "monthly", "yearly"]), intervalN: z.number().int().min(1).max(52).default(1), startDate: z.string().regex(DAY), endDate: z.string().regex(DAY).nullish(),
});
export const recurrencePatchSchema = z.object({ active: z.boolean(), endDate: z.string().regex(DAY).nullable() }).partial().strict();
export const budgetSchema = z.object({
  period: z.string().regex(PERIOD),
  items: z.array(z.object({ categoryId: id, costCenterId: id.nullish(), amountBase: z.number().min(0).max(1e13) })).min(1).max(500),
});

const DEFAULTS: { code: string; pt: string; en: string; zh: string; es: string; kind: "revenue" | "cost" | "expense"; key: string | null }[] = [
  { code: "1.01", pt: "Receita de jogo (GGR)", en: "Gaming revenue (GGR)", zh: "游戏收入(GGR)", es: "Ingresos de juego (GGR)", kind: "revenue", key: "game_ggr" },
  { code: "1.02", pt: "Outras receitas", en: "Other revenue", zh: "其他收入", es: "Otros ingresos", kind: "revenue", key: null },
  { code: "2.01", pt: "Royalties de provedores", en: "Provider royalties", zh: "供应商版税", es: "Regalías de proveedores", kind: "cost", key: "game_royalty" },
  { code: "2.02", pt: "Taxas de pagamento", en: "Payment fees", zh: "支付手续费", es: "Comisiones de pago", kind: "cost", key: "game_payment_fees" },
  { code: "2.03", pt: "Impostos sobre jogo", en: "Gaming taxes", zh: "博彩税", es: "Impuestos sobre juego", kind: "cost", key: "game_tax" },
  { code: "2.04", pt: "Bônus", en: "Bonuses", zh: "红利", es: "Bonos", kind: "cost", key: "game_bonus" },
  { code: "3.01", pt: "Marketing e mídia", en: "Marketing and media", zh: "营销与媒体", es: "Marketing y medios", kind: "expense", key: "marketing" },
  { code: "3.02", pt: "Influenciadores", en: "Influencers", zh: "网红", es: "Influencers", kind: "expense", key: "influencers" },
  { code: "3.03", pt: "Folha de pagamento", en: "Payroll", zh: "工资", es: "Nómina", kind: "expense", key: "payroll" },
  { code: "3.04", pt: "Comissões (提成)", en: "Commissions (提成)", zh: "提成", es: "Comisiones (提成)", kind: "expense", key: "team_commission" },
  { code: "3.05", pt: "Servidores e software", en: "Servers and software", zh: "服务器与软件", es: "Servidores y software", kind: "expense", key: null },
  { code: "3.06", pt: "Aluguel", en: "Rent", zh: "租金", es: "Alquiler", kind: "expense", key: null },
  { code: "3.07", pt: "Mensagens (BM/SMS)", en: "Messaging (BM/SMS)", zh: "消息(BM/SMS)", es: "Mensajes (BM/SMS)", kind: "expense", key: "messages" },
  { code: "3.99", pt: "Outros", en: "Other", zh: "其他", es: "Otros", kind: "expense", key: null },
];

export const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);
const day = (d: unknown) => iso(d);

@Injectable()
export class FinanceService {
  constructor(readonly db: DbService, readonly audit: AuditService) {}

  today(): string { return now().toISOString().slice(0, 10); }

  // ------------------------------------------------------------------ base: configuracao, cambio, periodos
  async ensureDefaults(tx: Tx, tenantId: string): Promise<void> {
    await tx.execute(sql`insert into fin_settings (tenant_id, config) values (${tenantId}, '{}') on conflict do nothing`);
    const has = await one(tx, sql`select 1 from fin_categories limit 1`);
    if (has) return;
    let i = 0;
    for (const d of DEFAULTS) {
      await tx.execute(sql`insert into fin_categories (tenant_id, code, name, names, kind, system_key, sort)
        values (${tenantId}, ${d.code}, ${d.pt}, ${JSON.stringify({ en: d.en, "zh-CN": d.zh, es: d.es })}::jsonb, ${d.kind}, ${d.key}, ${i++}) on conflict do nothing`);
    }
  }
  async config(tx: Tx): Promise<FinConfig> {
    const r = await one(tx, sql`select config from fin_settings`);
    const c = (r?.config ?? {}) as Partial<FinConfig>;
    return { ...DEFAULT_CONFIG, ...c, sources: { ...DEFAULT_CONFIG.sources, ...(c.sources ?? {}) } };
  }
  async baseCurrency(tx: Tx, tenantId: string): Promise<string> {
    return (await one(tx, sql`select base_currency from tenants where id = ${tenantId}`))?.base_currency ?? "USD";
  }
  /** Cambio moeda -> base na data (taxa mais recente ate o dia). Sem taxa: 409 (o dono cadastra em Cambio). */
  async rate(tx: Tx, base: string, currency: string, d: string): Promise<number> {
    if (currency === base) return 1;
    const r = await one(tx, sql`select crm_rate_to_base(${currency}, ${d}::date)::text as r`);
    if (!r?.r) throw new ApiException(HttpStatus.CONFLICT, "missing_fx_rate", `sem cambio para ${currency}; cadastre em Cambio`);
    return Number(r.r);
  }
  async closedPeriods(tx: Tx): Promise<Set<string>> {
    return new Set((await rows(tx, sql`select period from fin_periods`)).map((r) => r.period as string));
  }
  private async lockPeriod(tx: Tx, tenantId: string, period: string): Promise<void> {
    await tx.execute(sql`select finance_lock_period(${tenantId}::uuid, ${period})`);
  }
  private async periodIsOpen(tx: Tx, tenantId: string, period: string): Promise<boolean> {
    await this.lockPeriod(tx, tenantId, period);
    return !(await one(tx, sql`select 1 from fin_periods where period = ${period}`));
  }
  async assertOpen(tx: Tx, tenantId: string, d: string): Promise<void> {
    const period = periodOf(d);
    if (!(await this.periodIsOpen(tx, tenantId, period))) throw new ApiException(HttpStatus.CONFLICT, "period_closed", `periodo ${period} fechado: reabra com justificativa para alterar`);
  }

  getConfig(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      return { config: await this.config(tx), baseCurrency: await this.baseCurrency(tx, user.tenantId), disclaimer: DISCLAIMER };
    });
  }
  setConfig(user: SessionUser, b: z.infer<typeof configSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      const cur0 = await this.config(tx);
      const next = { ...cur0, ...b, sources: { ...cur0.sources, ...(b.sources ?? {}) } };
      await tx.execute(sql`update fin_settings set config = ${JSON.stringify(next)}::jsonb, updated_at = now() where tenant_id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "finance.config", { type: "fin_settings" }, { before: cur0, after: next }, ip);
      return { config: next };
    });
  }

  // ------------------------------------------------------------------ cadastros
  async lists(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      // All queries use the same transaction client; pg queues concurrent client.query calls.
      const categories = await rows(tx, sql`select id, code, name, names, kind, system_key, active, sort from fin_categories order by sort, code`);
      const costCenters = await rows(tx, sql`select c.id, c.name, c.kind, c.brand_id, c.country, c.active, b.name as brand_name from fin_cost_centers c left join brands b on b.id = c.brand_id order by c.name`);
      const accounts = await rows(tx, sql`select id, name, kind, currency, opening_balance::text as opening_balance, to_char(opening_date, 'YYYY-MM-DD') as opening_date, brand_id, active from fin_accounts order by name`);
      const parties = await rows(tx, sql`select id, name, kind, document, note, active from fin_parties order by name`);
      return {
        categories: categories.map((c) => ({ id: c.id, code: c.code, name: c.name, names: c.names, kind: c.kind, systemKey: c.system_key, active: c.active, sort: c.sort })),
        costCenters: costCenters.map((c) => ({ id: c.id, name: c.name, kind: c.kind, brandId: c.brand_id, brandName: c.brand_name, country: c.country, active: c.active })),
        accounts: accounts.map((a) => ({ id: a.id, name: a.name, kind: a.kind, currency: a.currency, openingBalance: a.opening_balance, openingDate: a.opening_date, brandId: a.brand_id, active: a.active })),
        parties: parties.map((p) => ({ id: p.id, name: p.name, kind: p.kind, document: p.document, note: p.note, active: p.active })),
      };
    });
  }

  private async upsertSimple(user: SessionUser, table: "cat" | "cc" | "acc" | "party", idv: string | null, ip: string | undefined, run: (tx: Tx) => Promise<Row>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      let r: Row;
      try { r = await run(tx); } catch (e) {
        if (/unique|duplicate/i.test((e as Error).message) || (e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505") throw new ApiException(HttpStatus.CONFLICT, "duplicate", "ja existe um registro com esse nome/codigo");
        throw e;
      }
      if (!r) throw notFound();
      await this.audit.log(tx, user.tenantId, user, `finance.${table}.${idv ? "update" : "create"}`, { type: `fin_${table}`, id: r.id }, {}, ip);
      return { id: r.id as string };
    });
  }
  saveCategory(user: SessionUser, idv: string | null, b: z.infer<typeof categorySchema>, ip?: string) {
    return this.upsertSimple(user, "cat", idv, ip, async (tx) => {
      if (b.systemKey) await tx.execute(sql`update fin_categories set system_key = null where system_key = ${b.systemKey} and id <> ${idv ?? randomUUID()}`);
      if (idv) {
        const cur0 = await one(tx, sql`select kind from fin_categories where id = ${idv}`);
        if (cur0 && cur0.kind !== b.kind && (await one(tx, sql`select 1 from fin_entries where category_id = ${idv} limit 1`))) throw badRequest("categoria com lancamentos nao pode mudar de tipo");
        return (await one(tx, sql`update fin_categories set code = ${b.code}, name = ${b.name}, names = ${JSON.stringify(b.names)}::jsonb, kind = ${b.kind}, active = ${b.active}, sort = ${b.sort},
          system_key = ${b.systemKey ?? null} where id = ${idv} returning id`))!;
      }
      return (await one(tx, sql`insert into fin_categories (tenant_id, code, name, names, kind, active, sort, system_key) values (${user.tenantId}, ${b.code}, ${b.name},
        ${JSON.stringify(b.names)}::jsonb, ${b.kind}, ${b.active}, ${b.sort}, ${b.systemKey ?? null}) returning id`))!;
    });
  }
  saveCostCenter(user: SessionUser, idv: string | null, b: z.infer<typeof costCenterSchema>, ip?: string) {
    return this.upsertSimple(user, "cc", idv, ip, async (tx) => idv
      ? (await one(tx, sql`update fin_cost_centers set name = ${b.name}, kind = ${b.kind}, brand_id = ${b.brandId ?? null}, country = ${b.country ?? null}, active = ${b.active} where id = ${idv} returning id`))!
      : (await one(tx, sql`insert into fin_cost_centers (tenant_id, name, kind, brand_id, country, active) values (${user.tenantId}, ${b.name}, ${b.kind}, ${b.brandId ?? null}, ${b.country ?? null}, ${b.active}) returning id`))!);
  }
  saveAccount(user: SessionUser, idv: string | null, b: z.infer<typeof accountSchema>, ip?: string) {
    return this.upsertSimple(user, "acc", idv, ip, async (tx) => {
      const od = b.openingDate ?? this.today();
      if (idv) {
        const used = await one(tx, sql`select currency from fin_accounts where id = ${idv}`);
        if (used && used.currency !== b.currency && (await one(tx, sql`select 1 from fin_settlements where account_id = ${idv} limit 1`))) throw badRequest("conta com baixas nao pode mudar de moeda");
        return (await one(tx, sql`update fin_accounts set name = ${b.name}, kind = ${b.kind}, currency = ${b.currency}, opening_balance = ${b.openingBalance}, opening_date = ${od}::date,
          brand_id = ${b.brandId ?? null}, active = ${b.active} where id = ${idv} returning id`))!;
      }
      return (await one(tx, sql`insert into fin_accounts (tenant_id, name, kind, currency, opening_balance, opening_date, brand_id, active) values (${user.tenantId}, ${b.name}, ${b.kind},
        ${b.currency}, ${b.openingBalance}, ${od}::date, ${b.brandId ?? null}, ${b.active}) returning id`))!;
    });
  }
  saveParty(user: SessionUser, idv: string | null, b: z.infer<typeof partySchema>, ip?: string) {
    return this.upsertSimple(user, "party", idv, ip, async (tx) => idv
      ? (await one(tx, sql`update fin_parties set name = ${b.name}, kind = ${b.kind}, document = ${b.document ?? null}, note = ${b.note ?? null}, active = ${b.active} where id = ${idv} returning id`))!
      : (await one(tx, sql`insert into fin_parties (tenant_id, name, kind, document, note, active) values (${user.tenantId}, ${b.name}, ${b.kind}, ${b.document ?? null}, ${b.note ?? null}, ${b.active}) returning id`))!);
  }

  // ------------------------------------------------------------------ lancamentos
  mapEntry(r: Row, today: string) {
    const paid = r.paid_amount as string;
    return {
      id: r.id, direction: r.direction, description: r.description, categoryId: r.category_id, categoryName: r.category_name, categoryNames: r.category_names, categoryKind: r.category_kind,
      costCenterId: r.cost_center_id, costCenterName: r.cost_center_name, accountId: r.account_id, partyId: r.party_id, partyName: r.party_name, brandId: r.brand_id, country: r.country,
      currency: r.currency, amount: r.amount, fxRate: r.fx_rate, amountBase: r.amount_base, competenceDate: r.competence_s, dueDate: r.due_s, paidAmount: paid,
      remaining: remainingOf(r.amount, paid), status: displayStatus({ status: r.status, amount: r.amount, paidAmount: paid, dueDate: r.due_s }, today),
      cash: r.cash, source: r.source, sourceRef: r.source_ref, groupId: r.group_id, installmentNo: r.installment_no, installmentsTotal: r.installments_total,
      recurrenceId: r.recurrence_id, attachmentUrl: r.attachment_url, notes: r.notes, lastPaidOn: r.last_paid_s,
    };
  }
  static readonly ENTRY_SELECT = sql`
    select e.*, e.amount::text as amount, e.paid_amount::text as paid_amount, e.amount_base::text as amount_base, e.fx_rate::text as fx_rate,
      c.name as category_name, c.names as category_names, c.kind as category_kind, cc.name as cost_center_name, p.name as party_name,
      to_char(e.competence_date,'YYYY-MM-DD') as competence_s, to_char(e.due_date,'YYYY-MM-DD') as due_s,
      (select to_char(max(s.paid_on),'YYYY-MM-DD') from fin_settlements s where s.entry_id = e.id and s.voided_at is null) as last_paid_s
    from fin_entries e join fin_categories c on c.id = e.category_id
    left join fin_cost_centers cc on cc.id = e.cost_center_id left join fin_parties p on p.id = e.party_id`;

  /** Lista com filtros. `status`: open|partial|overdue|paid|canceled (derivado). `dateField`: due (padrao para pagar/receber) ou competence. */
  async listEntries(user: SessionUser, q: { direction?: string; status?: string; from?: string; to?: string; dateField?: string; categoryId?: string; costCenterId?: string; brandId?: string;
    accountId?: string; partyId?: string; source?: string; q?: string; limit?: number; offset?: number; cash?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const today = this.today();
      const col = q.dateField === "competence" ? sql`e.competence_date` : sql`coalesce(e.due_date, e.competence_date)`;
      const w = [sql`true`];
      if (q.direction === "in" || q.direction === "out") w.push(sql`e.direction = ${q.direction}`);
      if (q.from && DAY.test(q.from)) w.push(sql`${col} >= ${q.from}::date`);
      if (q.to && DAY.test(q.to)) w.push(sql`${col} <= ${q.to}::date`);
      for (const [k, v] of [["e.category_id", q.categoryId], ["e.cost_center_id", q.costCenterId], ["e.brand_id", q.brandId], ["e.account_id", q.accountId], ["e.party_id", q.partyId]] as const) {
        if (v && UUID.test(v)) w.push(sql`${sql.raw(k)} = ${v}::uuid`);
      }
      if (q.source) w.push(q.source === "manual" ? sql`e.source is null` : sql`e.source = ${q.source}`);
      if (q.cash === "1") w.push(sql`e.cash`);
      if (q.q) w.push(sql`(e.description ilike ${"%" + q.q.replace(/[%_]/g, "") + "%"} or p.name ilike ${"%" + q.q.replace(/[%_]/g, "") + "%"})`);
      const st = q.status;
      if (st === "canceled") w.push(sql`e.status = 'canceled'`);
      else if (st === "paid") w.push(sql`e.status <> 'canceled' and (e.status = 'paid' or e.paid_amount >= e.amount)`);
      else if (st === "overdue") w.push(sql`e.status = 'open' and e.paid_amount < e.amount and e.due_date < ${today}::date`);
      else if (st === "partial") w.push(sql`e.status = 'open' and e.paid_amount > 0 and e.paid_amount < e.amount and (e.due_date is null or e.due_date >= ${today}::date)`);
      else if (st === "open") w.push(sql`e.status = 'open' and e.paid_amount < e.amount`); // em aberto = ainda a pagar/receber (inclui atrasados)
      const lim = Math.min(Math.max(q.limit ?? 200, 1), 2000), off = Math.max(q.offset ?? 0, 0);
      const where = sql.join(w, sql` and `);
      const items = await rows(tx, sql`${FinanceService.ENTRY_SELECT} where ${where} order by ${col}, e.created_at limit ${lim} offset ${off}`);
      const tot = await one(tx, sql`select count(*)::int as n,
          coalesce(sum(e.amount_base - round(e.paid_amount * e.fx_rate, 2)), 0)::text as remaining_base,
          coalesce(sum(e.amount_base), 0)::text as total_base
        from fin_entries e left join fin_parties p on p.id = e.party_id where ${where}`);
      return { items: items.map((r) => this.mapEntry(r, today)), total: tot?.n ?? 0, totalBase: tot?.total_base ?? "0", remainingBase: tot?.remaining_base ?? "0", baseCurrency: await this.baseCurrency(tx, user.tenantId) };
    });
  }

  private async resolveDims(tx: Tx, b: { costCenterId?: string | null; brandId?: string | null; country?: string | null }) {
    let brandId = b.brandId ?? null, country = b.country ?? null;
    if (b.costCenterId) {
      const cc = await one(tx, sql`select brand_id, country from fin_cost_centers where id = ${b.costCenterId}`);
      if (!cc) throw badRequest("centro de custo invalido");
      brandId ??= cc.brand_id ?? null;
      country ??= cc.country ?? null;
    }
    return { brandId, country };
  }

  async createEntry(user: SessionUser, b: z.infer<typeof entrySchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      const base = await this.baseCurrency(tx, user.tenantId);
      const currency = b.currency ?? base;
      const comp = b.competenceDate ?? b.dueDate ?? this.today();
      const due = b.dueDate ?? (b.installments > 1 || !b.paidOn ? comp : null);
      if (!(await one(tx, sql`select 1 from fin_categories where id = ${b.categoryId} and active`))) throw badRequest("categoria invalida ou inativa");
      if (b.paidOn && !b.accountId) throw badRequest("lancamento ja realizado exige a conta");
      if (b.paidOn && b.installments > 1) throw badRequest("parcelamento nao combina com lancamento ja realizado");
      const dims = await this.resolveDims(tx, b);
      const n = b.installments;
      const amounts = splitInstallments(b.amount, n);
      const dues = n > 1 ? installmentDates(due ?? comp, n) : [due];
      const groupId = n > 1 ? randomUUID() : null;
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const cd = n > 1 ? dues[i]! : comp;
        await this.assertOpen(tx, user.tenantId, cd);
        const rate = await this.rate(tx, base, currency, cd);
        const r = await one(tx, sql`insert into fin_entries (tenant_id, direction, description, category_id, cost_center_id, account_id, party_id, brand_id, country, currency, amount, fx_rate, amount_base,
            competence_date, due_date, group_id, installment_no, installments_total, attachment_url, notes, created_by)
          values (${user.tenantId}, ${b.direction}, ${n > 1 ? `${b.description} (${i + 1}/${n})` : b.description}, ${b.categoryId}, ${b.costCenterId ?? null}, ${b.accountId ?? null}, ${b.partyId ?? null},
            ${dims.brandId}, ${dims.country}, ${currency}, ${amounts[i]!}, ${rate}, ${convert(amounts[i]!, rate)}, ${cd}::date, ${dues[i] ?? null}::date, ${groupId}, ${n > 1 ? i + 1 : null}, ${n > 1 ? n : null},
            ${b.attachmentUrl ?? null}, ${b.notes ?? null}, ${user.id}) returning id`);
        ids.push(r!.id);
      }
      if (b.paidOn) await this.settleTx(tx, user, ids[0]!, { paidOn: b.paidOn, accountId: b.accountId ?? null }, ip);
      await this.audit.log(tx, user.tenantId, user, "finance.entry.create", { type: "fin_entry", id: ids[0] }, { count: n, amount: b.amount, currency, direction: b.direction }, ip);
      return { ids };
    });
  }

  private async loadEntry(tx: Tx, entryId: string): Promise<Row> {
    const e = await one(tx, sql`select *, amount::text as amount, paid_amount::text as paid_amount, to_char(competence_date,'YYYY-MM-DD') as comp_s, to_char(due_date,'YYYY-MM-DD') as due_s from fin_entries where id = ${entryId} for update`);
    if (!e) throw notFound("lancamento");
    return e;
  }

  async updateEntry(user: SessionUser, entryId: string, b: z.infer<typeof entryPatchSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const e = await this.loadEntry(tx, entryId);
      if (e.status === "canceled") throw badRequest("lancamento cancelado nao pode ser editado");
      const comp = e.comp_s as string;
      const identity = b.categoryId !== undefined || b.amount !== undefined || b.costCenterId !== undefined || b.brandId !== undefined || b.country !== undefined
        || b.dueDate !== undefined || b.partyId !== undefined || b.accountId !== undefined || b.description !== undefined || b.attachmentUrl !== undefined; // V15-9: campos contabeis tambem
      if (identity) await this.assertOpen(tx, user.tenantId, comp);
      if (e.source && (b.amount !== undefined || b.categoryId !== undefined || b.brandId !== undefined || b.country !== undefined)) throw badRequest("lancamento automatico: so e possivel mudar centro de custo, parte e observacao (valor e categoria seguem a origem)");
      if (b.amount !== undefined && toCents(e.paid_amount) > 0) throw badRequest("lancamento com baixa nao pode mudar o valor: estorne a baixa antes");
      if (b.categoryId && !(await one(tx, sql`select 1 from fin_categories where id = ${b.categoryId}`))) throw badRequest("categoria invalida");
      const dims = b.costCenterId !== undefined ? await this.resolveDims(tx, { costCenterId: b.costCenterId, brandId: b.brandId ?? null, country: b.country ?? null }) : null;
      const amount = b.amount ?? Number(e.amount);
      const rate = Number(e.fx_rate);
      await tx.execute(sql`update fin_entries set
        description = ${b.description ?? e.description}, category_id = ${b.categoryId ?? e.category_id},
        cost_center_id = ${b.costCenterId === undefined ? e.cost_center_id : b.costCenterId}, account_id = ${b.accountId === undefined ? e.account_id : b.accountId},
        party_id = ${b.partyId === undefined ? e.party_id : b.partyId},
        brand_id = ${dims ? dims.brandId : b.brandId === undefined ? e.brand_id : b.brandId}, country = ${dims ? dims.country : b.country === undefined ? e.country : b.country},
        due_date = ${b.dueDate === undefined ? e.due_s : b.dueDate}::date, attachment_url = ${b.attachmentUrl === undefined ? e.attachment_url : b.attachmentUrl},
        notes = ${b.notes === undefined ? e.notes : b.notes}, amount = ${amount}, amount_base = ${convert(amount, rate)}, updated_at = now() where id = ${entryId}`);
      await this.audit.log(tx, user.tenantId, user, "finance.entry.update", { type: "fin_entry", id: entryId }, { before: { amount: e.amount, categoryId: e.category_id, dueDate: e.due_s }, after: b }, ip);
      return { ok: true };
    });
  }

  async cancelEntry(user: SessionUser, entryId: string, reason: string | undefined, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const e = await this.loadEntry(tx, entryId);
      if (toCents(e.paid_amount) > 0) throw badRequest("lancamento com baixa: estorne as baixas antes de cancelar");
      await this.assertOpen(tx, user.tenantId, e.comp_s);
      await tx.execute(sql`update fin_entries set status = 'canceled', notes = coalesce(${reason ?? null}, notes), updated_at = now() where id = ${entryId}`);
      await this.audit.log(tx, user.tenantId, user, "finance.entry.cancel", { type: "fin_entry", id: entryId }, { reason: reason ?? null, source: e.source }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ baixas
  settle(user: SessionUser, entryId: string, b: z.infer<typeof settleSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, (tx) => this.settleTx(tx, user, entryId, b, ip));
  }
  /** Baixa total ou parcial (valor na moeda do lancamento). O saldo da conta usa a moeda da conta (conversao pela base). */
  async settleTx(tx: Tx, user: Pick<SessionUser, "id" | "name" | "tenantId"> | null, entryId: string, b: z.infer<typeof settleSchema>, ip?: string, tenantId?: string) {
    const tid = user?.tenantId ?? tenantId!;
    const e = await this.loadEntry(tx, entryId);
    if (e.status === "canceled") throw badRequest("lancamento cancelado");
    const remaining = toCents(e.amount) - toCents(e.paid_amount);
    if (remaining <= 0) throw badRequest("lancamento ja quitado");
    const amountC = b.amount !== undefined ? toCents(b.amount) : remaining;
    if (amountC <= 0 || amountC > remaining) throw badRequest("valor da baixa maior que o saldo em aberto");
    const paidOn = b.paidOn ?? this.today();
    await this.assertOpen(tx, tid, paidOn);
    const accountId = b.accountId ?? e.account_id ?? null;
    const base = await this.baseCurrency(tx, tid);
    const rate = await this.rate(tx, base, e.currency, paidOn);
    const amount = amountC / 100;
    const amountBase = convert(amount, rate);
    let accountAmount: number | null = null;
    if (accountId) {
      const acc = await one(tx, sql`select currency, active from fin_accounts where id = ${accountId}`);
      if (!acc) throw badRequest("conta financeira invalida");
      accountAmount = acc.currency === e.currency ? amount : round2(amountBase / (await this.rate(tx, base, acc.currency, paidOn)));
    }
    const s = await one(tx, sql`insert into fin_settlements (tenant_id, entry_id, direction, account_id, paid_on, amount, fx_rate, amount_base, account_amount, note, created_by)
      values (${tid}, ${entryId}, ${e.direction}, ${accountId}, ${paidOn}::date, ${amount}, ${rate}, ${amountBase}, ${accountAmount}, ${b.note ?? null}, ${user?.id ?? null}) returning id`);
    await this.refreshPaid(tx, entryId);
    await this.audit.log(tx, tid, user, "finance.settle", { type: "fin_entry", id: entryId }, { settlementId: s!.id, amount, paidOn, accountId }, ip);
    return { settlementId: s!.id as string, remaining: ((remaining - amountC) / 100).toFixed(2) };
  }
  async refreshPaid(tx: Tx, entryId: string) {
    await tx.execute(sql`update fin_entries e set
      paid_amount = coalesce((select sum(amount) from fin_settlements where entry_id = e.id and voided_at is null), 0),
      status = case when coalesce((select sum(amount) from fin_settlements where entry_id = e.id and voided_at is null), 0) >= e.amount then 'paid' else 'open' end, updated_at = now()
      where e.id = ${entryId} and e.status <> 'canceled'`);
  }
  unsettle(user: SessionUser, settlementId: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await one(tx, sql`select *, to_char(paid_on,'YYYY-MM-DD') as paid_s from fin_settlements where id = ${settlementId} and voided_at is null for update`);
      if (!s) throw notFound("baixa");
      await this.assertOpen(tx, user.tenantId, s.paid_s);
      await tx.execute(sql`update fin_settlements set voided_at = now() where id = ${settlementId}`);
      await tx.execute(sql`update fin_bank_lines set status = 'pending', settlement_id = null where settlement_id = ${settlementId}`);
      await this.refreshPaid(tx, s.entry_id);
      await this.audit.log(tx, user.tenantId, user, "finance.unsettle", { type: "fin_entry", id: s.entry_id }, { settlementId, amount: s.amount, paidOn: s.paid_s }, ip);
      return { ok: true };
    });
  }
  settlements(user: SessionUser, entryId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`select id, to_char(paid_on,'YYYY-MM-DD') as paid_on, amount::text as amount, amount_base::text as amount_base, account_id, note, voided_at
      from fin_settlements where entry_id = ${entryId} order by paid_on, created_at`)).map((r) => ({ id: r.id, paidOn: r.paid_on, amount: r.amount, amountBase: r.amount_base, accountId: r.account_id, note: r.note, voided: !!r.voided_at })));
  }

  // ------------------------------------------------------------------ recorrencias
  /** Gera as ocorrencias ate o horizonte (idempotente por regra+data). Datas em periodo fechado sao puladas. */
  async generateRecurrences(tx: Tx, tenantId: string, recurrenceId?: string): Promise<number> {
    const cfg = await this.config(tx);
    const base = await this.baseCurrency(tx, tenantId);
    const today = this.today();
    const horizon = addDays(today, cfg.horizonDays);
    const recs = await rows(tx, sql`select *, amount::text as amount, to_char(start_date,'YYYY-MM-DD') as start_s, to_char(end_date,'YYYY-MM-DD') as end_s from fin_recurrences where active ${recurrenceId ? sql`and id = ${recurrenceId}` : sql``}`);
    const occurrences = recs.map((r) => ({
      recurrence: r,
      dates: recurrenceDates({ frequency: r.frequency, intervalN: r.interval_n, startDate: r.start_s, endDate: r.end_s }, r.start_s, horizon),
    }));
    // Adquire todos os locks em ordem estavel para evitar deadlocks quando um job
    // gera ocorrencias em varios meses enquanto outro fecha algum deles.
    const periods = [...new Set(occurrences.flatMap((x) => x.dates.map(periodOf)))].sort();
    for (const period of periods) await this.lockPeriod(tx, tenantId, period);
    const closed = await this.closedPeriods(tx);
    let n = 0;
    for (const { recurrence: r, dates } of occurrences) {
      for (const d of dates) {
        if (closed.has(periodOf(d))) continue;
        const rate = await this.rate(tx, base, r.currency, d);
        const ins = await one(tx, sql`insert into fin_entries (tenant_id, direction, description, category_id, cost_center_id, account_id, party_id, brand_id, country, currency, amount, fx_rate, amount_base,
            competence_date, due_date, source, source_key, source_ref, recurrence_id)
          values (${tenantId}, ${r.direction}, ${r.description}, ${r.category_id}, ${r.cost_center_id}, ${r.account_id}, ${r.party_id}, ${r.brand_id}, ${r.country}, ${r.currency}, ${r.amount}, ${rate},
            ${convert(r.amount, rate)}, ${d}::date, ${d}::date, 'recurrence', ${`rec:${r.id}:${d}`}, ${JSON.stringify({ recurrenceId: r.id })}::jsonb, ${r.id})
          on conflict (tenant_id, source_key) do nothing returning id`);
        if (ins) n++;
      }
    }
    return n;
  }
  async listRecurrences(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`select r.id, r.direction, r.description, r.category_id, r.currency, r.amount::text as amount, r.frequency, r.interval_n,
        to_char(r.start_date,'YYYY-MM-DD') as start_date, to_char(r.end_date,'YYYY-MM-DD') as end_date, r.active, c.name as category_name from fin_recurrences r join fin_categories c on c.id = r.category_id order by r.created_at desc`))
      .map((r) => ({ id: r.id, direction: r.direction, description: r.description, categoryId: r.category_id, categoryName: r.category_name, currency: r.currency, amount: r.amount, frequency: r.frequency, intervalN: r.interval_n, startDate: r.start_date, endDate: r.end_date, active: r.active })));
  }
  createRecurrence(user: SessionUser, b: z.infer<typeof recurrenceSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaults(tx, user.tenantId);
      const base = await this.baseCurrency(tx, user.tenantId);
      const dims = await this.resolveDims(tx, b);
      const r = await one(tx, sql`insert into fin_recurrences (tenant_id, direction, description, category_id, cost_center_id, party_id, account_id, brand_id, country, currency, amount, frequency, interval_n, start_date, end_date)
        values (${user.tenantId}, ${b.direction}, ${b.description}, ${b.categoryId}, ${b.costCenterId ?? null}, ${b.partyId ?? null}, ${b.accountId ?? null}, ${dims.brandId}, ${dims.country}, ${b.currency ?? base},
          ${b.amount}, ${b.frequency}, ${b.intervalN}, ${b.startDate}::date, ${b.endDate ?? null}::date) returning id`);
      const generated = await this.generateRecurrences(tx, user.tenantId, r!.id);
      await this.audit.log(tx, user.tenantId, user, "finance.recurrence.create", { type: "fin_recurrence", id: r!.id }, { generated }, ip);
      return { id: r!.id as string, generated };
    });
  }
  patchRecurrence(user: SessionUser, rid: string, b: z.infer<typeof recurrencePatchSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await one(tx, sql`select *, to_char(end_date,'YYYY-MM-DD') as end_s from fin_recurrences where id = ${rid}`);
      if (!r) throw notFound("recorrencia");
      const endDate = b.endDate === undefined ? (r.end_s as string | null) : b.endDate;
      await tx.execute(sql`update fin_recurrences set active = ${b.active ?? r.active}, end_date = ${endDate}::date where id = ${rid}`);
      // ao encerrar/desativar, cancela as ocorrencias futuras ainda abertas e sem baixa (periodos fechados ficam intactos)
      if (b.active === false || (endDate && b.endDate !== undefined)) {
        const closed = [...(await this.closedPeriods(tx))];
        await tx.execute(sql`update fin_entries set status = 'canceled', updated_at = now() where recurrence_id = ${rid} and status = 'open' and paid_amount = 0
          and competence_date > ${b.active === false ? this.today() : endDate ?? this.today()}::date and to_char(competence_date,'YYYY-MM') <> all(${sql.param(closed)}::text[])`);
      }
      await this.audit.log(tx, user.tenantId, user, "finance.recurrence.update", { type: "fin_recurrence", id: rid }, b, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ periodos e orcamento
  periods(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => ({
      closed: (await rows(tx, sql`select period, closed_at, closed_by from fin_periods order by period desc`)).map((r) => ({ period: r.period, closedAt: r.closed_at })),
      events: (await rows(tx, sql`select period, action, reason, by_name, at from fin_period_events order by id desc limit 100`)).map((r) => ({ period: r.period, action: r.action, reason: r.reason, by: r.by_name, at: r.at })),
    }));
  }
  closePeriod(user: SessionUser, period: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!PERIOD.test(period)) throw badRequest("periodo invalido (AAAA-MM)");
      await this.lockPeriod(tx, user.tenantId, period);
      if (lastDayOf(period) >= this.today()) throw badRequest("so e possivel fechar meses ja encerrados");
      const ins = await one(tx, sql`insert into fin_periods (tenant_id, period, closed_by) values (${user.tenantId}, ${period}, ${user.id}) on conflict do nothing returning period`);
      if (!ins) throw new ApiException(HttpStatus.CONFLICT, "already_closed", "periodo ja fechado");
      await tx.execute(sql`insert into fin_period_events (tenant_id, period, action, by_user, by_name) values (${user.tenantId}, ${period}, 'close', ${user.id}, ${user.name})`);
      await this.audit.log(tx, user.tenantId, user, "finance.period.close", { type: "fin_period", id: period }, {}, ip);
      return { ok: true };
    });
  }
  reopenPeriod(user: SessionUser, period: string, reason: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!PERIOD.test(period)) throw badRequest("periodo invalido (AAAA-MM)");
      await this.lockPeriod(tx, user.tenantId, period);
      if (reason.trim().length < 5) throw badRequest("informe o motivo da reabertura (min. 5 caracteres)");
      if (!(await one(tx, sql`select 1 from fin_periods where period = ${period}`))) throw notFound("periodo fechado");
      // V15-9: o evento de reabertura vai ANTES e na mesma transacao: o banco (trigger) so deixa apagar o fechamento com ele.
      await tx.execute(sql`insert into fin_period_events (tenant_id, period, action, reason, by_user, by_name) values (${user.tenantId}, ${period}, 'reopen', ${reason.trim()}, ${user.id}, ${user.name})`);
      await tx.execute(sql`delete from fin_periods where period = ${period}`);
      await this.audit.log(tx, user.tenantId, user, "finance.period.reopen", { type: "fin_period", id: period }, { reason: reason.trim() }, ip);
      return { ok: true };
    });
  }

  budgets(user: SessionUser, period: string) {
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`select b.id, b.category_id, b.cost_center_id, b.amount_base::text as amount_base from fin_budgets b where b.period = ${period}`))
      .map((r) => ({ id: r.id, categoryId: r.category_id, costCenterId: r.cost_center_id, amountBase: r.amount_base })));
  }
  putBudgets(user: SessionUser, b: z.infer<typeof budgetSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.assertOpen(tx, user.tenantId, `${b.period}-01`);
      for (const it of b.items) {
        if (it.amountBase === 0) {
          await tx.execute(sql`delete from fin_budgets where period = ${b.period} and category_id = ${it.categoryId} and cost_center_id is not distinct from ${it.costCenterId ?? null}`);
          continue;
        }
        await tx.execute(sql`insert into fin_budgets (tenant_id, period, category_id, cost_center_id, amount_base) values (${user.tenantId}, ${b.period}, ${it.categoryId}, ${it.costCenterId ?? null}, ${it.amountBase})
          on conflict (tenant_id, period, category_id, coalesce(cost_center_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set amount_base = excluded.amount_base, updated_at = now()`);
      }
      await this.audit.log(tx, user.tenantId, user, "finance.budget.put", { type: "fin_budget", id: b.period }, { items: b.items.length }, ip);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ alertas de vencimento
  alerts(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cfg = await this.config(tx);
      const today = this.today();
      const soon = addDays(today, cfg.alertDays);
      const r = await rows(tx, sql`${FinanceService.ENTRY_SELECT} where e.status = 'open' and e.cash and e.paid_amount < e.amount and e.due_date <= ${soon}::date order by e.due_date limit 200`);
      const items = r.map((x) => this.mapEntry(x, today));
      return { alertDays: cfg.alertDays, overdue: items.filter((i) => i.status === "overdue"), dueSoon: items.filter((i) => i.status !== "overdue") };
    });
  }
}
