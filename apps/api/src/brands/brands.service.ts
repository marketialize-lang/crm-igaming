import { Injectable } from "@nestjs/common";
import { now as clockNow } from "../common/clock.js";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  DEFAULT_TEMPERATURE_RULES,
  LOCALES,
  validateRules,
  type Brand,
  type BrandSettings,
  type SessionUser,
} from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { LicenseService } from "../license/license.service.js";
import { ModuleRef } from "@nestjs/core";
import { allowedBrand } from "../auth/permissions.js";
import { badRequest, forbidden, notFound, iso } from "../common/http.js";

/** Configuracoes extras guardadas junto (ainda nao estao no tipo BrandSettings do shared). */
export interface BrandSettingsExt extends BrandSettings {
  /** Limiares do selo de valor, em moeda base: prata, ouro, diamante. */
  valueTiers?: { prata: number; ouro: number; diamante: number };
  automation?: Partial<AutomationSettings>;
  responsibleGaming?: Partial<ResponsibleGamingSettings>;
  /** Distribuicao automatica para equipes (roleta e passagem no 1o deposito). Padrao: ligada. */
  teams?: { autoAssign?: boolean };
  /** Influenciadores (Fase 3): troca de vinculo antes do 1o deposito, fechamento D+N, deposito minimo (sinal de fraude), site padrao dos links. */
  influencers?: { allowSwitchBeforeFtd?: boolean; autoCloseDays?: number; minDeposit?: string | null; siteUrl?: string | null };
  /** F3-5: dominios permitidos dos links curtos. */
  links?: { allowedDomains?: string[] };
}

export const DEFAULT_VALUE_TIERS = { prata: 100, ouro: 1000, diamante: 10000 };

/** Automacao (reguas e campanhas) por casa. "Pausar tudo" = paused. */
export interface AutomationSettings {
  paused: boolean;
  pausedAt?: string | null;
  pausedBy?: string | null;
  /** Silencio no fuso da casa: nada de mensagem entre start e end (horas locais). */
  quietHours: { start: number; end: number };
}
export const DEFAULT_AUTOMATION: AutomationSettings = { paused: false, quietHours: { start: 22, end: 8 } };

export interface ResponsibleGamingSettings {
  /** Dias de trava de risco (sem ofertas/automacao) a cada saque cancelado. */
  holdDaysOnWithdrawalCancel: number;
}
export const DEFAULT_RG: ResponsibleGamingSettings = { holdDaysOnWithdrawalCancel: 7 };

export function automationOf(s: BrandSettingsExt): AutomationSettings {
  const q = { ...DEFAULT_AUTOMATION.quietHours, ...(s.automation?.quietHours ?? {}) };
  // Valor gravado fora dos limites (dado antigo ou editado no banco): volta ao padrao — o silencio nunca some.
  const valid = q.start >= 19 && q.start <= 23 && q.end >= 6 && q.end <= 10;
  return { ...DEFAULT_AUTOMATION, ...(s.automation ?? {}), quietHours: valid ? q : { ...DEFAULT_AUTOMATION.quietHours } };
}
export function rgOf(s: BrandSettingsExt): ResponsibleGamingSettings {
  return { ...DEFAULT_RG, ...(s.responsibleGaming ?? {}) };
}

export function defaultSettings(name: string, partial: Partial<BrandSettingsExt> = {}): BrandSettingsExt {
  return {
    currency: "USD",
    timezone: "UTC",
    defaultLocale: "pt-BR",
    countries: [],
    operationCountry: null,
    temperatureRules: { ...DEFAULT_TEMPERATURE_RULES },
    whiteLabel: { displayName: name, primaryColor: "#0B0B0D", accentColor: "#FF6A00" },
    chineseMetricsMode: false,
    valueTiers: { ...DEFAULT_VALUE_TIERS },
    ...partial,
  };
}

const rulesSchema = z.object({
  fireWindowHours: z.number().positive().max(24 * 7),
  fireMinDeposits7d: z.number().int().min(1).max(100),
  hotMaxDays: z.number().positive(),
  warmMaxDays: z.number().positive(),
  coldMaxDays: z.number().positive().max(3650),
});

export const settingsPatchSchema = z
  .object({
    currency: z.string().regex(/^[A-Z0-9]{3,10}$/),
    timezone: z.string().min(1).max(64).refine((tz) => {
      try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
    }, "fuso horario IANA invalido"),
    defaultLocale: z.enum(LOCALES),
    countries: z.array(z.string().length(2)).max(250),
    operationCountry: z.string().regex(/^[A-Z]{2}$/).nullable(),
    licenseInfo: z.string().max(500),
    temperatureRules: rulesSchema,
    whiteLabel: z.object({
      displayName: z.string().min(1).max(80),
      logoUrl: z.string().url().max(500).refine((u) => u.startsWith("https://"), "o logo deve ser https://").optional(),
      primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    }),
    chineseMetricsMode: z.boolean(),
    valueTiers: z.object({ prata: z.number().positive(), ouro: z.number().positive(), diamante: z.number().positive() }),
    // Silencio: a casa ajusta mas nao desliga (A1 / G-1) — inicio 19h-23h, fim 6h-10h (sempre 7h a 15h de silencio).
    automation: z.object({ quietHours: z.object({ start: z.number().int().min(19).max(23), end: z.number().int().min(6).max(10) }) }).partial(),
    responsibleGaming: z.object({ holdDaysOnWithdrawalCancel: z.number().int().min(0).max(365) }).partial(),
    teams: z.object({ autoAssign: z.boolean() }).partial(),
    influencers: z.object({
      allowSwitchBeforeFtd: z.boolean(),
      autoCloseDays: z.number().int().min(1).max(28),
      minDeposit: z.string().regex(/^\d{1,14}(\.\d{1,8})?$/).nullable(),
      siteUrl: z.string().url().max(2000).refine((u) => /^https?:\/\//.test(u), "use http(s)://").nullable(),
    }).partial(),
    /** F3-5: dominios para onde os links curtos (/r/*) da casa podem levar (subdominios valem). */
    links: z.object({
      allowedDomains: z.array(z.string().trim().toLowerCase().regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, "dominio invalido (ex.: casa.com)")).max(50),
    }).partial(),
  })
  .partial();

export function slugify(s: string): string {
  return (
    s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) ||
    "casa"
  );
}

export function toBrand(r: Record<string, any>): Brand & { isDemo: boolean } {
  return { id: r.id, name: r.name, slug: r.slug, createdAt: iso(r.created_at)!, settings: r.settings, isDemo: !!r.is_demo };
}

@Injectable()
export class BrandsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly license: LicenseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Carrega a casa garantindo que o usuario tem acesso (ou sem usuario: uso interno). */
  async getBrand(tx: Tx, brandId: string, user?: SessionUser): Promise<Brand & { settings: BrandSettingsExt }> {
    if (!/^[0-9a-f-]{36}$/i.test(brandId)) throw notFound("casa");
    if (user && !allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
    const r = await one(tx, sql`select * from brands where id = ${brandId}`);
    if (!r) throw notFound("casa");
    return toBrand(r) as Brand & { settings: BrandSettingsExt };
  }

  async list(user: SessionUser): Promise<Brand[]> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const all = await rows(tx, sql`select * from brands order by created_at`);
      return all.filter((b) => allowedBrand(user, b.id)).map(toBrand);
    });
  }

  async create(user: SessionUser, name: string, settings: Partial<BrandSettingsExt> = {}): Promise<Brand> {
    return this.db.withTenant(user.tenantId, (tx) => this.createTx(tx, user, name, settings));
  }

  async createTx(tx: Tx, user: SessionUser | null, name: string, settings: Partial<BrandSettingsExt>, tenantId?: string): Promise<Brand> {
    const tid = tenantId ?? user!.tenantId;
    const full = defaultSettings(name, settings);
    const errs = validateRules(full.temperatureRules);
    if (errs.length) throw badRequest("regras de temperatura invalidas", errs);
    // Limite de casas do plano; sem licenca a casa nasce como demonstracao.
    const { isDemo } = await this.license.checkNewBrand(tx, tid);
    let slug = slugify(name);
    const taken = await rows(tx, sql`select slug from brands where slug like ${slug + "%"}`);
    if (taken.some((t) => t.slug === slug)) slug = `${slug}-${taken.length + 1}`;
    const r = await one(tx, sql`
      insert into brands (tenant_id, name, slug, settings, is_demo) values (${tid}, ${name}, ${slug}, ${JSON.stringify(full)}::jsonb, ${isDemo})
      returning *`);
    await tx.execute(sql`insert into field_mappings (brand_id, tenant_id) values (${r!.id}, ${tid})`);
    await this.audit.log(tx, tid, user, "brand.create", { type: "brand", id: r!.id }, { name });
    return toBrand(r!);
  }

  async update(user: SessionUser, brandId: string, patch: { name?: string; settings?: Partial<BrandSettingsExt> }): Promise<Brand> {
    let reeval = false;
    const out = await this.db.withTenant(user.tenantId, async (tx) => {
      const b = await this.getBrand(tx, brandId, user);
      const settings: BrandSettingsExt = {
        ...b.settings,
        ...(patch.settings ?? {}),
        whiteLabel: { ...b.settings.whiteLabel, ...(patch.settings?.whiteLabel ?? {}) },
        ...(patch.settings?.influencers ? { influencers: { ...(b.settings.influencers ?? {}), ...patch.settings.influencers } } : {}),
      };
      const errs = validateRules(settings.temperatureRules);
      if (errs.length) throw badRequest("regras de temperatura invalidas", errs);
      const r = await one(tx, sql`
        update brands set name = ${patch.name ?? b.name}, settings = ${JSON.stringify(settings)}::jsonb
        where id = ${brandId} returning *`);
      const rulesChanged = JSON.stringify(b.settings.temperatureRules) !== JSON.stringify(settings.temperatureRules);
      await this.audit.log(tx, user.tenantId, user, "brand.update", { type: "brand", id: brandId }, {
        fields: Object.keys(patch.settings ?? {}),
        rulesChanged,
      });
      if (rulesChanged) {
        // Regras novas: marca para reavaliar (garantia, se o job imediato falhar a varredura pega) ...
        await tx.execute(sql`update players set next_eval_at = ${clockNow()} where brand_id = ${brandId} and deposit_count > 0 and not locked`);
        reeval = true;
      }
      return toBrand(r!);
    });
    // ... e reavalia NA HORA, em lote, emitindo WS para o Kanban (QA D2).
    if (reeval) {
      const { QueueService } = await import("../queue/queue.service.js");
      await this.moduleRef.get(QueueService, { strict: false }).reevaluateBrand(user.tenantId, brandId);
    }
    return out;
  }

  /** Clona configuracoes e regras. NUNCA copia jogadores, eventos, chaves ou segredos. */
  async clone(user: SessionUser, brandId: string, name: string): Promise<Brand> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const src = await this.getBrand(tx, brandId, user);
      const settings: BrandSettingsExt = { ...src.settings, whiteLabel: { ...src.settings.whiteLabel, displayName: name } };
      const created = await this.createTx(tx, user, name, settings);
      const fm = await one(tx, sql`select rules from field_mappings where brand_id = ${brandId}`);
      if (fm) await tx.execute(sql`update field_mappings set rules = ${JSON.stringify(fm.rules)}::jsonb where brand_id = ${created.id}`);
      await this.audit.log(tx, user.tenantId, user, "brand.clone", { type: "brand", id: created.id }, { from: brandId });
      return created;
    });
  }
}
