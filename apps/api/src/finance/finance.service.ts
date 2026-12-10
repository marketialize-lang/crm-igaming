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
  "pt-BR": "GestÃ£o gerencial; nÃ£o substitui contabilidade oficial.",
  en: "Management accounting; does not replace official accounting.",
  "zh-CN": "ç®¡ç†æ€§è´¢åŠ¡;ä¸èƒ½æ›¿ä»£æ­£å¼ä¼šè®¡ã€‚",
  es: "GestiÃ³n gerencial; no sustituye la contabilidad oficial.",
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
  { code: "1.01", pt: "Receita de jogo (GGR)", en: "Gaming revenue (GGR)", zh: "æ¸¸æˆæ”¶å…¥(GGR)", es: "Ingresos de juego (GGR)", kind: "revenue", key: "game_ggr" },
  { code: "1.02", pt: "Outras receitas", en: "Other revenue", zh: "å…¶ä»–æ”¶å…¥", es: "Otros ingresos", kind: "revenue", key: null },
  { code: "2.01", pt: "Royalties de provedores", en: "Provider royalties", zh: "ä¾›åº”å•†ç‰ˆç¨", es: "RegalÃ­as de proveedores", kind: "cost", key: "game_royalty" },
  { code: "2.02", pt: "Taxas de pagamento", en: "Payment fees", zh: "æ”¯ä»˜æ‰‹ç»­è´¹", es: "Comisiones de pago", kind: "cost", key: "game_payment_fees" },
  { code: "2.03", pt: "Impostos sobre jogo", en: "Gaming taxes", zh: "åšå½©ç¨", es: "Impuestos sobre juego", kind: "cost", key: "game_tax" },
  { code: "2.04", pt: "BÃ´nus", en: "Bonuses", zh: "çº¢åˆ©", es: "Bonos", kind: "cost", key: "game_bonus" },
  { code: "3.01", pt: "Marketing e mÃ­dia", en: "Marketing and media", zh: "è¥é”€ä¸åª’ä½“", es: "Marketing y medios", kind: "expense", key: "marketing" },
  { code: "3.02", pt: "Influenciadores", en: "Influencers", zh: "ç½‘çº¢", es: "Influencers", kind: "expense", key: "influencers" },
  { code: "3.03", pt: "Folha de pagamento", en: "Payroll", zh: "å·¥èµ„", es: "NÃ³mina", kind: "expense", key: "payroll" },
  { code: "3.04", pt: "ComissÃµes (ææˆ)", en: "Commissions (ææˆ)", zh: "ææˆ", es: "Comisiones (ææˆ)", kind: "expense", key: "team_commission" },
  { code: "3.05", pt: "Servidores e software", en: "Servers and software", zh: "æœåŠ¡å™¨ä¸è½¯ä»¶", es: "Servidores y software", kind: "expense", key: null },
  { code: "3.06", pt: "Aluguel", en: "Rent", zh: "ç§Ÿé‡‘", es: "Alquiler", kind: "expense", key: null },
  { code: "3.07", pt: "Mensagens (BM/SMS)", en: "Messaging (BM/SMS)", zh: "æ¶ˆæ¯(BM/SMS)", es: "Mensajes (BM/SMS)", kind: "expense", key: "messages" },
  { code: "3.99", pt: "Outros", en: "Other", zh: "å…¶ä»–", es: "Otros", kind: "expense", key: null },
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
  async assertOpen(tx: Tx, d: string): Promise<void> {
    if ((await this.closedPeriods(tx)).has(periodOf(d))) throw new ApiException(HttpStatus.CONFLICT, "period_closed", `periodo ${periodOf(d)} fechado: reabra com justificativa para alterar`);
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
      const [categories, costCenters, accounts, parties] = await Promise.all([
        rows(tx, sql`select id, code, name, names, kind, system_key, active, sort from fin_categories order by sort, code`),
        rows(tx, sql`select c.id, c.name, c.kind, c.brand_id, c.country, c.active, b.name as brand_name from fin_cost_centers c left join brands b on b.id = c.brand_id order by c.name`),
        rows(tx, sql`select id, name, kind, currency, opening_balance::text as opening_balance, to_char(opening_date, 'YYYY-MM-DD') as opening_date, brand_id, active from fin_accounts order by name`),
        rows(tx, sql`select id, name, kind, document, note, active from fin_parties order by name`),
      ]);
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
  saveCostCenter(user: SessionUser, idv: string | null, b: ~7óÛh‘éì¶»§q«^vçG'”–BÒÂ²&Vf÷&S¢²Ö÷VçC¢RæÖ÷VçBÂ6FVv÷'”–C¢Ræ6FVv÷'•ö–BÂGVTFFS¢RæGVU÷2ÒÂgFW#¢"ÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ ¢7–æ26æ6VÄVçG'’‡W6W#¢6W76–öåW6W"ÂVçG'”–C¢7G&–ærÂ&V6öã¢7G&–ærÂVæFVf–æVBÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢6öç7BRÒv—BF†—2æÆöDVçG'’‡G‚ÂVçG'”–B“°¢–b‡Fô6VçG2†Rç–EöÖ÷VçB’â’F‡&÷r&E&WVW7B‚&Ææ6ÖVçFò6öÒ&—†¢W7F÷&æR2&—†2çFW2FR6æ6VÆ""“°¢v—BF†—2æ76W'D÷Vâ‡G‚ÂRæ6ö×÷2“°¢v—BG‚æW†V7WFR‡7ÆWFFRf–åöVçG&–W26WB7FGW2Òv6æ6VÆVBrÂæ÷FW2Ò6öÆW66R‚G·&V6öâóòçVÆÇÒÂæ÷FW2’ÂWFFVEöBÒæ÷r‚’v†W&R–BÒG¶VçG'”–GÖ“°¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6RæVçG'’æ6æ6VÂ"Â²G—S¢&f–åöVçG'’"Â–C¢VçG'”–BÒÂ²&V6öã¢&V6öâóòçVÆÂÂ6÷W&6S¢Rç6÷W&6RÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ ¢òòÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒ&—†0¢6WGFÆR‡W6W#¢6W76–öåW6W"ÂVçG'”–C¢7G&–ærÂ#¢¢æ–æfW#ÇG—Vöb6WGFÆU66†VÖâÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ‡G‚’ÓâF†—2ç6WGFÆUG‚‡G‚ÂW6W"ÂVçG'”–BÂ"Â—’“°¢Ğ¢ò¢¢&—†F÷FÂ÷R&6–Â‡fÆ÷"æÖöVFFòÆæ6ÖVçFò’âò6ÆFòF6öçFW6ÖöVFF6öçF†6öçfW'6òVÆ&6R’â¢ğ¢7–æ26WGFÆUG‚‡Gƒ¢G‚ÂW6W#¢–6³Å6W76–öåW6W"Â&–B"Â&æÖR"Â'FVæçD–B#âÂçVÆÂÂVçG'”–C¢7G&–ærÂ#¢¢æ–æfW#ÇG—Vöb6WGFÆU66†VÖâÂ—ó¢7G&–ærÂFVæçD–Có¢7G&–ær’°¢6öç7BF–BÒW6W#òçFVæçD–BóòFVæçD–B°¢6öç7BRÒv—BF†—2æÆöDVçG'’‡G‚ÂVçG'”–B“°¢–b†Rç7FGW2ÓÓÒ&6æ6VÆVB"’F‡&÷r&E&WVW7B‚&Ææ6ÖVçFò6æ6VÆFò"“°¢6öç7B&VÖ–æ–ærÒFô6VçG2†RæÖ÷VçB’ÒFô6VçG2†Rç–EöÖ÷VçB“°¢–b‡&VÖ–æ–ærÃÒ’F‡&÷r&E&WVW7B‚&Ææ6ÖVçFò¦V—FFò"“°¢6öç7BÖ÷VçD2Ò"æÖ÷VçBÓÒVæFVf–æVBòFô6VçG2†"æÖ÷VçB’¢&VÖ–æ–æs°¢–b†Ö÷VçD2ÃÒÇÂÖ÷VçD2â&VÖ–æ–ær’F‡&÷r&E&WVW7B‚'fÆ÷"F&—†Ö–÷"VRò6ÆFòVÒ&W'Fò"“°¢6öç7B–DöâÒ"ç–DöâóòF†—2çFöF’‚“°¢v—BF†—2æ76W'D÷Vâ‡G‚Â–Döâ“°¢6öç7B66÷VçD–BÒ"æ66÷VçD–BóòRæ66÷VçEö–BóòçVÆÃ°¢6öç7B&6RÒv—BF†—2æ&6T7W'&Væ7’‡G‚ÂF–B“°¢6öç7B&FRÒv—BF†—2ç&FR‡G‚Â&6RÂRæ7W'&Væ7’Â–Döâ“°¢6öç7BÖ÷VçBÒÖ÷VçD2ò°¢6öç7BÖ÷VçD&6RÒ6öçfW'B†Ö÷VçBÂ&FR“°¢ÆWB66÷VçDÖ÷VçC¢çVÖ&W"ÂçVÆÂÒçVÆÃ°¢–b†66÷VçD–B’°¢6öç7B62Òv—BöæR‡G‚Â7Æ6VÆV7B7W'&Væ7’Â7F—fRg&öÒf–åö66÷VçG2v†W&R–BÒG¶66÷VçD–GÖ“°¢–b‚62’F‡&÷r&E&WVW7B‚&6öçFf–ææ6V—&–çfÆ–F"“°¢66÷VçDÖ÷VçBÒ62æ7W'&Væ7’ÓÓÒRæ7W'&Væ7’òÖ÷VçB¢&÷VæC"†Ö÷VçD&6Rò†v—BF†—2ç&FR‡G‚Â&6RÂ62æ7W'&Væ7’Â–Döâ’’“°¢Ğ¢6öç7B2Òv—BöæR‡G‚Â7Æ–ç6W'B–çFòf–å÷6WGFÆVÖVçG2‡FVæçEö–BÂVçG'•ö–BÂF—&V7F–öâÂ66÷VçEö–BÂ–EööâÂÖ÷VçBÂg…÷&FRÂÖ÷VçEö&6RÂ66÷VçEöÖ÷VçBÂæ÷FRÂ7&VFVEö'’¢fÇVW2‚G·F–GÒÂG¶VçG'”–GÒÂG¶RæF—&V7F–öçÒÂG¶66÷VçD–GÒÂG·–DöçÓ£¦FFRÂG¶Ö÷VçGÒÂG·&FWÒÂG¶Ö÷VçD&6WÒÂG¶66÷VçDÖ÷VçGÒÂG¶"ææ÷FRóòçVÆÇÒÂG·W6W#òæ–BóòçVÆÇÒ’&WGW&æ–ær–F“°¢v—BF†—2ç&Vg&W6…–B‡G‚ÂVçG'”–B“°¢v—BF†—2æVF—BæÆör‡G‚ÂF–BÂW6W"Â&f–ææ6Rç6WGFÆR"Â²G—S¢&f–åöVçG'’"Â–C¢VçG'”–BÒÂ²6WGFÆVÖVçD–C¢2æ–BÂÖ÷VçBÂ–DöâÂ66÷VçD–BÒÂ—“°¢&WGW&â²6WGFÆVÖVçD–C¢2æ–B27G&–ærÂ&VÖ–æ–æs¢‚‡&VÖ–æ–ærÒÖ÷VçD2’ò’çFôf—†VBƒ"’Ó°¢Ğ¢7–æ2&Vg&W6…–B‡Gƒ¢G‚ÂVçG'”–C¢7G&–ær’°¢v—BG‚æW†V7WFR‡7ÆWFFRf–åöVçG&–W2R6W@¢–EöÖ÷VçBÒ6öÆW66R‚‡6VÆV7B7VÒ†Ö÷VçB’g&öÒf–å÷6WGFÆVÖVçG2v†W&RVçG'•ö–BÒRæ–BæBfö–FVEöB—2çVÆÂ’Â’À¢7FGW2Ò66Rv†Vâ6öÆW66R‚‡6VÆV7B7VÒ†Ö÷VçB’g&öÒf–å÷6WGFÆVÖVçG2v†W&RVçG'•ö–BÒRæ–BæBfö–FVEöB—2çVÆÂ’Â’ãÒRæÖ÷VçBF†Vâw–BrVÇ6Rv÷VârVæBÂWFFVEöBÒæ÷r‚¢v†W&RRæ–BÒG¶VçG'”–GÒæBRç7FGW2Ãâv6æ6VÆVBv“°¢Ğ¢Vç6WGFÆR‡W6W#¢6W76–öåW6W"Â6WGFÆVÖVçD–C¢7G&–ærÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢6öç7B2Òv—BöæR‡G‚Â7Æ6VÆV7B¢ÂFõö6†"‡–EööâÂu•••’ÔÔÒÔDBr’2–E÷2g&öÒf–å÷6WGFÆVÖVçG2v†W&R–BÒG·6WGFÆVÖVçD–GÒæBfö–FVEöB—2çVÆÂf÷"WFFV“°¢–b‚2’F‡&÷ræ÷Df÷VæB‚&&—†"“°¢v—BF†—2æ76W'D÷Vâ‡G‚Â2ç–E÷2“°¢v—BG‚æW†V7WFR‡7ÆWFFRf–å÷6WGFÆVÖVçG26WBfö–FVEöBÒæ÷r‚’v†W&R–BÒG·6WGFÆVÖVçD–GÖ“°¢v—BG‚æW†V7WFR‡7ÆWFFRf–åö&æµöÆ–æW26WB7FGW2ÒwVæF–ærrÂ6WGFÆVÖVçEö–BÒçVÆÂv†W&R6WGFÆVÖVçEö–BÒG·6WGFÆVÖVçD–GÖ“°¢v—BF†—2ç&Vg&W6…–B‡G‚Â2æVçG'•ö–B“°¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6RçVç6WGFÆR"Â²G—S¢&f–åöVçG'’"Â–C¢2æVçG'•ö–BÒÂ²6WGFÆVÖVçD–BÂÖ÷VçC¢2æÖ÷VçBÂ–Döã¢2ç–E÷2ÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ¢6WGFÆVÖVçG2‡W6W#¢6W76–öåW6W"ÂVçG'”–C¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ†v—B&÷w2‡G‚Â7Æ6VÆV7B–BÂFõö6†"‡–EööâÂu•••’ÔÔÒÔDBr’2–EööâÂÖ÷VçC£§FW‡B2Ö÷VçBÂÖ÷VçEö&6S£§FW‡B2Ö÷VçEö&6RÂ66÷VçEö–BÂæ÷FRÂfö–FVEö@¢g&öÒf–å÷6WGFÆVÖVçG2v†W&RVçG'•ö–BÒG¶VçG'”–GÒ÷&FW"'’–EööâÂ7&VFVEöF’’æÖ‚‡"’Óâ‡²–C¢"æ–BÂ–Döã¢"ç–EööâÂÖ÷VçC¢"æÖ÷VçBÂÖ÷VçD&6S¢"æÖ÷VçEö&6RÂ66÷VçD–C¢"æ66÷VçEö–BÂæ÷FS¢"ææ÷FRÂfö–FVC¢"çfö–FVEöBÒ’’“°¢Ğ ¢òòÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒ&V6÷'&Væ6–0¢ò¢¢vW&2ö6÷'&Væ6–2FRò†÷&—¦öçFR†–FV×÷FVçFR÷"&Vw&¶FF’âFF2VÒW&–öFòfV6†Fò6òVÆF2â¢ğ¢7–æ2vVæW&FU&V7W'&Væ6W2‡Gƒ¢G‚ÂFVæçD–C¢7G&–ærÂ&V7W'&Væ6T–Có¢7G&–ær“¢&öÖ—6SÆçVÖ&W#â°¢6öç7B6frÒv—BF†—2æ6öæf–r‡G‚“°¢6öç7B&6RÒv—BF†—2æ&6T7W'&Væ7’‡G‚ÂFVæçD–B“°¢6öç7BFöF’ÒF†—2çFöF’‚“°¢6öç7B†÷&—¦öâÒFDF—2‡FöF’Â6fræ†÷&—¦öäF—2“°¢6öç7B6Æ÷6VBÒv—BF†—2æ6Æ÷6VEW&–öG2‡G‚“°¢6öç7B&V72Òv—B&÷w2‡G‚Â7Æ6VÆV7B¢ÂÖ÷VçC£§FW‡B2Ö÷VçBÂFõö6†"‡7F'EöFFRÂu•••’ÔÔÒÔDBr’27F'E÷2ÂFõö6†"†VæEöFFRÂu•••’ÔÔÒÔDBr’2VæE÷2g&öÒf–å÷&V7W'&Væ6W2v†W&R7F—fRG·&V7W'&Væ6T–Bò7ÆæB–BÒG·&V7W'&Væ6T–GÖ¢7ÆÖ“°¢ÆWBâÒ°¢f÷"†6öç7B"öb&V72’°¢f÷"†6öç7BBöb&V7W'&Væ6TFFW2‡²g&WVVæ7“¢"æg&WVVæ7’Â–çFW'fÄã¢"æ–çFW'fÅöâÂ7F'DFFS¢"ç7F'E÷2ÂVæDFFS¢"æVæE÷2ÒÂ"ç7F'E÷2Â†÷&—¦öâ’’°¢–b†6Æ÷6VBæ†2‡W&–öDöb†B’’’6öçF–çVS°¢6öç7B&FRÒv—BF†—2ç&FR‡G‚Â&6RÂ"æ7W'&Væ7’ÂB“°¢6öç7B–ç2Òv—BöæR‡G‚Â7Æ–ç6W'B–çFòf–åöVçG&–W2‡FVæçEö–BÂF—&V7F–öâÂFW67&—F–öâÂ6FVv÷'•ö–BÂ6÷7Eö6VçFW%ö–BÂ66÷VçEö–BÂ'G•ö–BÂ'&æEö–BÂ6÷VçG'’Â7W'&Væ7’ÂÖ÷VçBÂg…÷&FRÂÖ÷VçEö&6RÀ¢6ö×WFVæ6UöFFRÂGVUöFFRÂ6÷W&6RÂ6÷W&6Uö¶W’Â6÷W&6U÷&VbÂ&V7W'&Væ6Uö–B¢fÇVW2‚G·FVæçD–GÒÂG·"æF—&V7F–öçÒÂG·"æFW67&—F–öçÒÂG·"æ6FVv÷'•ö–GÒÂG·"æ6÷7Eö6VçFW%ö–GÒÂG·"æ66÷VçEö–GÒÂG·"ç'G•ö–GÒÂG·"æ'&æEö–GÒÂG·"æ6÷VçG'—ÒÂG·"æ7W'&Væ7—ÒÂG·"æÖ÷VçGÒÂG·&FWÒÀ¢G¶6öçfW'B‡"æÖ÷VçBÂ&FR—ÒÂG¶GÓ£¦FFRÂG¶GÓ£¦FFRÂw&V7W'&Væ6RrÂG¶&V3¢G·"æ–GÓ¢G¶GÖÒÂG´¥4ôâç7G&–æv–g’‡²&V7W'&Væ6T–C¢"æ–BÒ—Ó£¦§6öæ"ÂG·"æ–GÒ¢öâ6öæfÆ–7B‡FVæçEö–BÂ6÷W&6Uö¶W’’Fòæ÷F†–ær&WGW&æ–ær–F“°¢–b†–ç2’â²³°¢Ğ¢Ğ¢&WGW&âã°¢Ğ¢7–æ2Æ—7E&V7W'&Væ6W2‡W6W#¢6W76–öåW6W"’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ†v—B&÷w2‡G‚Â7Æ6VÆV7B"æ–BÂ"æF—&V7F–öâÂ"æFW67&—F–öâÂ"æ6FVv÷'•ö–BÂ"æ7W'&Væ7’Â"æÖ÷VçC£§FW‡B2Ö÷VçBÂ"æg&WVVæ7’Â"æ–çFW'fÅöâÀ¢Fõö6†"‡"ç7F'EöFFRÂu•••’ÔÔÒÔDBr’27F'EöFFRÂFõö6†"‡"æVæEöFFRÂu•••’ÔÔÒÔDBr’2VæEöFFRÂ"æ7F—fRÂ2ææÖR26FVv÷'•öæÖRg&öÒf–å÷&V7W'&Væ6W2"¦ö–âf–åö6FVv÷&–W22öâ2æ–BÒ"æ6FVv÷'•ö–B÷&FW"'’"æ7&VFVEöBFW66’¢æÖ‚‡"’Óâ‡²–C¢"æ–BÂF—&V7F–öã¢"æF—&V7F–öâÂFW67&—F–öã¢"æFW67&—F–öâÂ6FVv÷'”–C¢"æ6FVv÷'•ö–BÂ6FVv÷'”æÖS¢"æ6FVv÷'•öæÖRÂ7W'&Væ7“¢"æ7W'&Væ7’ÂÖ÷VçC¢"æÖ÷VçBÂg&WVVæ7“¢"æg&WVVæ7’Â–çFW'fÄã¢"æ–çFW'fÅöâÂ7F'DFFS¢"ç7F'EöFFRÂVæDFFS¢"æVæEöFFRÂ7F—fS¢"æ7F—fRÒ’’“°¢Ğ¢7&VFU&V7W'&Væ6R‡W6W#¢6W76–öåW6W"Â#¢¢æ–æfW#ÇG—Vöb&V7W'&Væ6U66†VÖâÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢v—BF†—2æVç7W&TFVfVÇG2‡G‚ÂW6W"çFVæçD–B“°¢6öç7B&6RÒv—BF†—2æ&6T7W'&Væ7’‡G‚ÂW6W"çFVæçD–B“°¢6öç7BF–×2Òv—BF†—2ç&W6öÇfTF–×2‡G‚Â"“°¢6öç7B"Òv—BöæR‡G‚Â7Æ–ç6W'B–çFòf–å÷&V7W'&Væ6W2‡FVæçEö–BÂF—&V7F–öâÂFW67&—F–öâÂ6FVv÷'•ö–BÂ6÷7Eö6VçFW%ö–BÂ'G•ö–BÂ66÷VçEö–BÂ'&æEö–BÂ6÷VçG'’Â7W'&Væ7’ÂÖ÷VçBÂg&WVVæ7’Â–çFW'fÅöâÂ7F'EöFFRÂVæEöFFR¢fÇVW2‚G·W6W"çFVæçD–GÒÂG¶"æF—&V7F–öçÒÂG¶"æFW67&—F–öçÒÂG¶"æ6FVv÷'”–GÒÂG¶"æ6÷7D6VçFW$–BóòçVÆÇÒÂG¶"ç'G”–BóòçVÆÇÒÂG¶"æ66÷VçD–BóòçVÆÇÒÂG¶F–×2æ'&æD–GÒÂG¶F–×2æ6÷VçG'—ÒÂG¶"æ7W'&Væ7’óò&6WÒÀ¢G¶"æÖ÷VçGÒÂG¶"æg&WVVæ7—ÒÂG¶"æ–çFW'fÄçÒÂG¶"ç7F'DFFWÓ£¦FFRÂG¶"æVæDFFRóòçVÆÇÓ£¦FFR’&WGW&æ–ær–F“°¢6öç7BvVæW&FVBÒv—BF†—2ævVæW&FU&V7W'&Væ6W2‡G‚ÂW6W"çFVæçD–BÂ"æ–B“°¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6Rç&V7W'&Væ6Ræ7&VFR"Â²G—S¢&f–å÷&V7W'&Væ6R"Â–C¢"æ–BÒÂ²vVæW&FVBÒÂ—“°¢&WGW&â²–C¢"æ–B27G&–ærÂvVæW&FVBÓ°¢Ò“°¢Ğ¢F6…&V7W'&Væ6R‡W6W#¢6W76–öåW6W"Â&–C¢7G&–ærÂ#¢¢æ–æfW#ÇG—Vöb&V7W'&Væ6UF6…66†VÖâÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢6öç7B"Òv—BöæR‡G‚Â7Æ6VÆV7B¢ÂFõö6†"†VæEöFFRÂu•••’ÔÔÒÔDBr’2VæE÷2g&öÒf–å÷&V7W'&Væ6W2v†W&R–BÒG·&–GÖ“°¢–b‚"’F‡&÷ræ÷Df÷VæB‚'&V6÷'&Væ6–"“°¢6öç7BVæDFFRÒ"æVæDFFRÓÓÒVæFVf–æVBò‡"æVæE÷227G&–ærÂçVÆÂ’¢"æVæDFFS°¢v—BG‚æW†V7WFR‡7ÆWFFRf–å÷&V7W'&Væ6W26WB7F—fRÒG¶"æ7F—fRóò"æ7F—fWÒÂVæEöFFRÒG¶VæDFFWÓ£¦FFRv†W&R–BÒG·&–GÖ“°¢òòòVæ6W'&"öFW6F—f"Â6æ6VÆ2ö6÷'&Væ6–2gWGW&2–æF&W'F2R6VÒ&—†‡W&–öF÷2fV6†F÷2f–6Ò–çF7F÷2¢–b†"æ7F—fRÓÓÒfÇ6RÇÂ†VæDFFRbb"æVæDFFRÓÒVæFVf–æVB’’°¢6öç7B6Æ÷6VBÒ²âââ†v—BF†—2æ6Æ÷6VEW&–öG2‡G‚’•Ó°¢v—BG‚æW†V7WFR‡7ÆWFFRf–åöVçG&–W26WB7FGW2Òv6æ6VÆVBrÂWFFVEöBÒæ÷r‚’v†W&R&V7W'&Væ6Uö–BÒG·&–GÒæB7FGW2Òv÷VâræB–EöÖ÷VçBÒ ¢æB6ö×WFVæ6UöFFRâG¶"æ7F—fRÓÓÒfÇ6RòF†—2çFöF’‚’¢VæDFFRóòF†—2çFöF’‚—Ó£¦FFRæBFõö6†"†6ö×WFVæ6UöFFRÂu•••’ÔÔÒr’ÃâÆÂ‚G·7Âç&Ò†6Æ÷6VB—Ó£§FW‡EµÒ–“°¢Ğ¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6Rç&V7W'&Væ6RçWFFR"Â²G—S¢&f–å÷&V7W'&Væ6R"Â–C¢&–BÒÂ"Â—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ ¢òòÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒW&–öF÷2R÷&6ÖVçFğ¢W&–öG2‡W6W#¢6W76–öåW6W"’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ‡°¢6Æ÷6VC¢†v—B&÷w2‡G‚Â7Æ6VÆV7BW&–öBÂ6Æ÷6VEöBÂ6Æ÷6VEö'’g&öÒf–å÷W&–öG2÷&FW"'’W&–öBFW66’’æÖ‚‡"’Óâ‡²W&–öC¢"çW&–öBÂ6Æ÷6VDC¢"æ6Æ÷6VEöBÒ’’À¢WfVçG3¢†v—B&÷w2‡G‚Â7Æ6VÆV7BW&–öBÂ7F–öâÂ&V6öâÂ'•öæÖRÂBg&öÒf–å÷W&–öEöWfVçG2÷&FW"'’–BFW62Æ–Ö—B’’æÖ‚‡"’Óâ‡²W&–öC¢"çW&–öBÂ7F–öã¢"æ7F–öâÂ&V6öã¢"ç&V6öâÂ'“¢"æ'•öæÖRÂC¢"æBÒ’’À¢Ò’“°¢Ğ¢6Æ÷6UW&–öB‡W6W#¢6W76–öåW6W"ÂW&–öC¢7G&–ærÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢–b‚U$”ôBçFW7B‡W&–öB’’F‡&÷r&E&WVW7B‚'W&–öFò–çfÆ–Fò„ÔÔÒ’"“°¢–b†Æ7DF”öb‡W&–öB’ãÒF†—2çFöF’‚’’F‡&÷r&E&WVW7B‚'6òR÷76—fVÂfV6†"ÖW6W2¦Væ6W'&F÷2"“°¢6öç7B–ç2Òv—BöæR‡G‚Â7Æ–ç6W'B–çFòf–å÷W&–öG2‡FVæçEö–BÂW&–öBÂ6Æ÷6VEö'’’fÇVW2‚G·W6W"çFVæçD–GÒÂG·W&–öGÒÂG·W6W"æ–GÒ’öâ6öæfÆ–7BFòæ÷F†–ær&WGW&æ–ærW&–öF“°¢–b‚–ç2’F‡&÷ræWr”W†6WF–öâ„‡GG7FGW2ä4ôädÄ”5BÂ&Ç&VG•ö6Æ÷6VB"Â'W&–öFò¦fV6†Fò"“°¢v—BG‚æW†V7WFR‡7Æ–ç6W'B–çFòf–å÷W&–öEöWfVçG2‡FVæçEö–BÂW&–öBÂ7F–öâÂ'•÷W6W"Â'•öæÖR’fÇVW2‚G·W6W"çFVæçD–GÒÂG·W&–öGÒÂv6Æ÷6RrÂG·W6W"æ–GÒÂG·W6W"ææÖWÒ–“°¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6RçW&–öBæ6Æ÷6R"Â²G—S¢&f–å÷W&–öB"Â–C¢W&–öBÒÂ·ÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ¢&V÷VåW&–öB‡W6W#¢6W76–öåW6W"ÂW&–öC¢7G&–ærÂ&V6öã¢7G&–ærÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢–b‡&V6öâçG&–Ò‚’æÆVæwF‚ÂR’F‡&÷r&E&WVW7B‚&–æf÷&ÖRòÖ÷F—fòF&V&W'GW&†Ö–ââR6&7FW&W2’"“°¢–b‚†v—BöæR‡G‚Â7Æ6VÆV7Bg&öÒf–å÷W&–öG2v†W&RW&–öBÒG·W&–öGÖ’’’F‡&÷ræ÷Df÷VæB‚'W&–öFòfV6†Fò"“°¢òòcRÓ“¢òWfVçFòFR&V&W'GW&f’åDU2RæÖW6ÖG&ç66ó¢ò&æ6ò‡G&–vvW"’6òFV—†v"òfV6†ÖVçFò6öÒVÆRà¢v—BG‚æW†V7WFR‡7Æ–ç6W'B–çFòf–å÷W&–öEöWfVçG2‡FVæçEö–BÂW&–öBÂ7F–öâÂ&V6öâÂ'•÷W6W"Â'•öæÖR’fÇVW2‚G·W6W"çFVæçD–GÒÂG·W&–öGÒÂw&V÷VârÂG·&V6öâçG&–Ò‚—ÒÂG·W6W"æ–GÒÂG·W6W"ææÖWÒ–“°¢v—BG‚æW†V7WFR‡7ÆFVÆWFRg&öÒf–å÷W&–öG2v†W&RW&–öBÒG·W&–öGÖ“°¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6RçW&–öBç&V÷Vâ"Â²G—S¢&f–å÷W&–öB"Â–C¢W&–öBÒÂ²&V6öã¢&V6öâçG&–Ò‚’ÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ ¢'VFvWG2‡W6W#¢6W76–öåW6W"ÂW&–öC¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ†v—B&÷w2‡G‚Â7Æ6VÆV7B"æ–BÂ"æ6FVv÷'•ö–BÂ"æ6÷7Eö6VçFW%ö–BÂ"æÖ÷VçEö&6S£§FW‡B2Ö÷VçEö&6Rg&öÒf–åö'VFvWG2"v†W&R"çW&–öBÒG·W&–öGÖ’¢æÖ‚‡"’Óâ‡²–C¢"æ–BÂ6FVv÷'”–C¢"æ6FVv÷'•ö–BÂ6÷7D6VçFW$–C¢"æ6÷7Eö6VçFW%ö–BÂÖ÷VçD&6S¢"æÖ÷VçEö&6RÒ’’“°¢Ğ¢WD'VFvWG2‡W6W#¢6W76–öåW6W"Â#¢¢æ–æfW#ÇG—Vöb'VFvWE66†VÖâÂ—ó¢7G&–ær’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢v—BF†—2æ76W'D÷Vâ‡G‚ÂG¶"çW&–öGÒÓ“°¢f÷"†6öç7B—Böb"æ—FV×2’°¢–b†—BæÖ÷VçD&6RÓÓÒ’°¢v—BG‚æW†V7WFR‡7ÆFVÆWFRg&öÒf–åö'VFvWG2v†W&RW&–öBÒG¶"çW&–öGÒæB6FVv÷'•ö–BÒG¶—Bæ6FVv÷'”–GÒæB6÷7Eö6VçFW%ö–B—2æ÷BF—7F–æ7Bg&öÒG¶—Bæ6÷7D6VçFW$–BóòçVÆÇÖ“°¢6öçF–çVS°¢Ğ¢v—BG‚æW†V7WFR‡7Æ–ç6W'B–çFòf–åö'VFvWG2‡FVæçEö–BÂW&–öBÂ6FVv÷'•ö–BÂ6÷7Eö6VçFW%ö–BÂÖ÷VçEö&6R’fÇVW2‚G·W6W"çFVæçD–GÒÂG¶"çW&–öGÒÂG¶—Bæ6FVv÷'”–GÒÂG¶—Bæ6÷7D6VçFW$–BóòçVÆÇÒÂG¶—BæÖ÷VçD&6WÒ¢öâ6öæfÆ–7B‡FVæçEö–BÂW&–öBÂ6FVv÷'•ö–BÂ6öÆW66R†6÷7Eö6VçFW%ö–BÂsÓÓÓÓs£§WV–B’’FòWFFR6WBÖ÷VçEö&6RÒW†6ÇVFVBæÖ÷VçEö&6RÂWFFVEöBÒæ÷r‚–“°¢Ğ¢v—BF†—2æVF—BæÆör‡G‚ÂW6W"çFVæçD–BÂW6W"Â&f–ææ6Ræ'VFvWBçWB"Â²G—S¢&f–åö'VFvWB"Â–C¢"çW&–öBÒÂ²—FV×3¢"æ—FV×2æÆVæwF‚ÒÂ—“°¢&WGW&â²ö³¢G'VRÓ°¢Ò“°¢Ğ ¢òòÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÒÆW'F2FRfVæ6–ÖVçFğ¢ÆW'G2‡W6W#¢6W76–öåW6W"’°¢&WGW&âF†—2æF"çv—F…FVæçB‡W6W"çFVæçD–BÂ7–æ2‡G‚’Óâ°¢6öç7B6frÒv—BF†—2æ6öæf–r‡G‚“°¢6öç7BFöF’ÒF†—2çFöF’‚“°¢6öç7B6ööâÒFDF—2‡FöF’Â6fræÆW'DF—2“°¢6öç7B"Òv—B&÷w2‡G‚Â7ÆG´f–ææ6U6W'f–6RäTåE%•õ4TÄT5GÒv†W&RRç7FGW2Òv÷VâræBRæ66‚æBRç–EöÖ÷VçBÂRæÖ÷VçBæBRæGVUöFFRÃÒG·6ööçÓ£¦FFR÷&FW"'’RæGVUöFFRÆ–Ö—B#“°¢6öç7B—FV×2Ò"æÖ‚‡‚’ÓâF†—2æÖVçG'’‡‚ÂFöF’’“°¢&WGW&â²ÆW'DF—3¢6fræÆW'DF—2Â÷fW&GVS¢—FV×2æf–ÇFW"‚†’’Óâ’ç7FGW2ÓÓÒ&÷fW&GVR"’ÂGVU6ööã¢—FV×2æf–ÇFW"‚†’’Óâ’ç7FGW2ÓÒ&÷fW&GVR"’Ó°¢Ò“°¢Ğ§Ğ 