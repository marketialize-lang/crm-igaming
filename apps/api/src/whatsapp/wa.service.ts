import { HttpStatus, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { brandPolicyPatchSchema, type AccountConfig, type SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { LicenseService } from "../license/license.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { OutboundService, messageText } from "../automation/outbound.service.js";
import { ApiException, badRequest, decodeCursor, encodeCursor, forbidden, iso, notFound } from "../common/http.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { config } from "../config.js";
import { WaBusService } from "./wa-bus.service.js";
import { accountConfigFromRow } from "./account-config.js";
import { WaEventsService } from "./wa-events.service.js";
import { approvedMediaAsset } from "../ai/ai-media-links.js";

const UUID = /^[0-9a-f-]{36}$/i;
export const RISK_TERMS_VERSION = "qr-2026-11";

export const accountCreateSchema = z.object({
  provider: z.string().regex(/^(cloud|simulated|plugin:[a-z0-9-]{1,40})$/),
  label: z.string().trim().min(1).max(80),
  phoneNumber: z.string().regex(/^\+\d{6,15}$/),
  dailyLimit: z.number().int().min(1).max(100_000).optional(),
  agentIds: z.array(z.string().uuid()).max(100).optional(),
  enabled: z.boolean().optional(),
  cloud: z.object({
    phoneNumberId: z.string().regex(/^\d{5,30}$/),
    wabaId: z.string().regex(/^\d{5,30}$/),
    accessToken: z.string().min(10).max(4000),
    appSecret: z.string().min(8).max(200).optional(),
    apiVersion: z.string().regex(/^v\d{1,3}\.\d{1,2}$/).optional(),
  }).optional(),
  simulated: z.object({
    deliverRate: z.number().min(0).max(1), readRate: z.number().min(0).max(1), replyRate: z.number().min(0).max(1),
    optOutRate: z.number().min(0).max(1), failRate: z.number().min(0).max(1), latencyMs: z.number().int().min(0).max(600_000),
  }).partial().optional(),
});
export const accountPatchSchema = accountCreateSchema.omit({ provider: true }).partial();
export const riskSchema = z.object({ accept: z.literal(true), termsVersion: z.literal(RISK_TERMS_VERSION) });
export const templateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(["marketing", "utility", "service"]).default("marketing"),
  body: z.record(z.string().min(2).max(10), z.string().max(4000)).refine((b) => Object.values(b).some((t) => t.trim()), "mensagem vazia"),
  media: z.object({
    type: z.enum(["image", "video", "document"]),
    link: z.string().url().max(2000).refine((u) => u.startsWith("https://"), "use https://").optional(),
    aiMediaId: z.string().uuid().optional(),
  }).nullable().optional().superRefine((v, ctx) => {
    if (!v) return;
    if (!!v.link === !!v.aiMediaId) ctx.addIssue({ code: "custom", path: ["aiMediaId"], message: "informe link legado ou imagem aprovada, nunca ambos" });
    if (v.aiMediaId && v.type !== "image") ctx.addIssue({ code: "custom", path: ["type"], message: "a biblioteca fornece imagem PNG" });
  }),
  /** Template aprovado na Meta por idioma: { "pt-BR": { name, language: "pt_BR", params: ["nome","bonus"], urlButtonVar?: "link_code" } } */
  meta: z.record(z.string().min(2).max(10), z.object({
    name: z.string().min(1).max(512), language: z.string().min(2).max(10),
    params: z.array(z.string().regex(/^\w{1,40}$/)).max(30).default([]), urlButtonVar: z.string().regex(/^\w{1,40}$/).optional(),
  })).default({}),
  active: z.boolean().optional(),
});
export const templatePatchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(["marketing", "utility", "service"]),
  body: templateSchema.shape.body,
  media: templateSchema.shape.media,
  meta: z.record(z.string().min(2).max(10), z.object({
    name: z.string().min(1).max(512), language: z.string().min(2).max(10),
    params: z.array(z.string().regex(/^\w{1,40}$/)).max(30).default([]), urlButtonVar: z.string().regex(/^\w{1,40}$/).optional(),
  })),
  active: z.boolean(),
}).partial();
export const replySchema = z.object({ text: z.string().trim().min(1).max(4096) });
export const convPatchSchema = z.object({ assigneeId: z.string().uuid().nullable().optional(), status: z.enum(["aberta", "fechada"]).optional() });
export const optOutSchema = z.object({ reason: z.string().max(200).optional() });
export const optInSchema = z.object({ evidence: z.string().trim().min(5).max(1000), source: z.enum(["painel", "casa", "whatsapp"]).default("painel") });
export const pauseSchema = z.object({ reason: z.string().trim().max(200).optional() });

function accountView(r: Row) {
  return {
    id: r.id, brandId: r.brand_id, provider: r.provider, label: r.label, phoneNumber: r.phone_number, enabled: r.enabled,
    dailyLimit: r.daily_limit, agentIds: r.agent_ids ?? [], status: r.status, quality: r.quality, messagingTier: r.messaging_tier ?? null,
    lastError: r.last_error ?? null, health: r.health ?? {},
    cloud: r.cloud ? { phoneNumberId: r.cloud.phoneNumberId, wabaId: r.cloud.wabaId, apiVersion: r.cloud.apiVersion, hasAccessToken: !!r.cloud.accessTokenEnc, hasAppSecret: !!r.cloud.appSecretEnc } : null,
    riskAcceptance: r.risk_acceptance ?? null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at),
  };
}

function templateView(r: Row) {
  const media = r.ai_media_id ? { type: "image", aiMediaId: r.ai_media_id } : r.media ?? null;
  return { id: r.id, brandId: r.brand_id, name: r.name, category: r.category, body: r.body, media, meta: r.meta ?? {}, active: r.active, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
}

/**
 * WhatsApp do lado da API: numeros (contas), modelos, politica da casa, "Pausar tudo", caixa de entrada e opt-out/opt-in.
 * Toda mudanca de conta/politica vira comando na fila wa-control; ao subir (e 1x/dia) reenvia tudo — o Redis do gateway e descartavel.
 */
@Injectable()
export class WaService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("WhatsApp");
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly license: LicenseService,
    private readonly realtime: RealtimeService,
    private readonly outbound: OutboundService,
    private readonly bus: WaBusService,
    private readonly events: WaEventsService,
  ) {}

  onApplicationBootstrap() {
    if (config.inlineQueue || !config.runWorkers) return;
    this.syncAll().catch((e) => this.log.warn(`sincronizacao com o gateway falhou: ${e.message}`));
    this.timer = setInterval(() => this.syncAll().catch((e) => this.log.warn(`sincronizacao diaria: ${e.message}`)), 24 * 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------------ contas

  toAccountConfig(r: Row): AccountConfig {
    return accountConfigFromRow(r);
  }

  /** Teste gratis, instalacao sem licenca ou casa de demonstracao: so numero simulado (nunca dispara de verdade). */
  async assertProviderAllowed(tenantId: string, brand: { isDemo?: boolean }, provider: string) {
    if (provider === "simulated") return;
    const e = await this.license.entitlement(tenantId);
    if ((e.mode === "hosted_trial" && e.plan === "trial") || e.demoOnly || brand.isDemo) {
      throw new ApiException(HttpStatus.FORBIDDEN, "wa_simulated_only", "neste plano so ha numero simulado (nenhuma mensagem real e enviada)");
    }
  }

  private async loadAccount(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("numero");
    const r = await one(tx, sql`select * from wa_accounts where id = ${id} and removed_at is null`);
    if (!r || !allowedBrand(user, r.brand_id)) throw notFound("numero");
    return r;
  }

  listAccounts(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await rows(tx, sql`select * from wa_accounts where brand_id = ${brandId} and removed_at is null order by created_at`)).map(accountView);
    });
  }

  async createAccount(user: SessionUser, brandId: string, b: z.infer<typeof accountCreateSchema>, ip?: string) {
    const { cfg, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      await this.assertProviderAllowed(user.tenantId, brand as any, b.provider);
      if (b.provider === "cloud" && !b.cloud) throw badRequest("conta cloud exige phoneNumberId, wabaId e accessToken");
      const isPlugin = b.provider.startsWith("plugin:");
      const cloud = b.cloud ? {
        phoneNumberId: b.cloud.phoneNumberId, wabaId: b.cloud.wabaId, accessTokenEnc: this.crypto.encrypt(b.cloud.accessToken),
        ...(b.cloud.appSecret ? { appSecretEnc: this.crypto.encrypt(b.cloud.appSecret) } : {}), apiVersion: b.cloud.apiVersion ?? "v23.0",
      } : null;
      const r = await one(tx, sql`
        insert into wa_accounts (tenant_id, brand_id, provider, label, phone_number, enabled, daily_limit, agent_ids, cloud, simulated, status, created_by)
        values (${user.tenantId}, ${brandId}, ${b.provider}, ${b.label}, ${b.phoneNumber},
                ${isPlugin ? false : (b.enabled ?? true)}, ${b.dailyLimit ?? (isPlugin ? 250 : 250)}, ${arr(b.agentIds ?? [])}::uuid[],
                ${cloud ? JSON.stringify(cloud) : null}::jsonb, ${b.simulated ? JSON.stringify(b.simulated) : (b.provider === "simulated" ? "{}" : null)}::jsonb,
                ${isPlugin ? "disabled" : "connecting"}, ${user.id})
        returning *`);
      let cfg: AccountConfig;
      try {
        cfg = this.toAccountConfig(r!);
      } catch (e) {
        throw badRequest("configuracao do numero invalida", (e as z.ZodError).flatten?.() ?? String(e));
      }
      await this.audit.log(tx, user.tenantId, user, "wa.account_create", { type: "wa_account", id: r!.id }, { brandId, provider: b.provider, label: b.label }, ip);
      return { cfg, view: accountView(r!) };
    });
    await this.bus.control({ type: "account.upsert", account: cfg });
    return view;
  }

  async updateAccount(user: SessionUser, id: string, b: z.infer<typeof accountPatchSchema>, ip?: string) {
    const { cfg, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.loadAccount(tx, user, id);
      await this.brands.getBrand(tx, cur.brand_id, user);
      if (b.enabled && String(cur.provider).startsWith("plugin:") && !cur.risk_acceptance) {
        throw new ApiException(HttpStatus.FORBIDDEN, "risk_acceptance_required", "aceite o termo de risco antes de ligar um numero por QR Code");
      }
      let cloud = cur.cloud;
      if (b.cloud) {
        if (cur.provider !== "cloud") throw badRequest("so contas cloud tem credenciais da Meta");
        cloud = {
          phoneNumberId: b.cloud.phoneNumberId, wabaId: b.cloud.wabaId, accessTokenEnc: this.crypto.encrypt(b.cloud.accessToken),
          ...(b.cloud.appSecret ? { appSecretEnc: this.crypto.encrypt(b.cloud.appSecret) } : cur.cloud?.appSecretEnc ? { appSecretEnc: cur.cloud.appSecretEnc } : {}),
          apiVersion: b.cloud.apiVersion ?? cur.cloud?.apiVersion ?? "v23.0",
        };
      }
      const r = await one(tx, sql`
        update wa_accounts set label = ${b.label ?? cur.label}, phone_number = ${b.phoneNumber ?? cur.phone_number},
               enabled = ${b.enabled ?? cur.enabled}, daily_limit = ${b.dailyLimit ?? cur.daily_limit},
               agent_ids = ${arr(b.agentIds ?? cur.agent_ids ?? [])}::uuid[], cloud = ${cloud ? JSON.stringify(cloud) : null}::jsonb,
               simulated = ${b.simulated ? JSON.stringify({ ...(cur.simulated ?? {}), ...b.simulated }) : cur.simulated ? JSON.stringify(cur.simulated) : null}::jsonb,
               updated_at = now()
        where id = ${id} returning *`);
      let cfg: AccountConfig;
      try {
        cfg = this.toAccountConfig(r!);
      } catch (e) {
        throw badRequest("configuracao do numero invalida", (e as z.ZodError).flatten?.() ?? String(e));
      }
      await this.audit.log(tx, user.tenantId, user, "wa.account_update", { type: "wa_account", id }, { fields: Object.keys(b).filter((k) => k !== "cloud").concat(b.cloud ? ["cloud"] : []) }, ip);
      return { cfg, view: accountView(r!) };
    });
    await this.bus.control({ type: "account.upsert", account: cfg });
    return view;
  }

  /** Aceite do termo de risco (plugin QR): so dono/admin; fica registrado quem, quando e a versao. */
  async acceptRisk(user: SessionUser, id: string, b: z.infer<typeof riskSchema>, ip?: string) {
    if (user.role !== "owner" && user.role !== "admin") throw forbidden("so o dono ou admin aceita o termo de risco");
    const { cfg, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.loadAccount(tx, user, id);
      if (!String(cur.provider).startsWith("plugin:")) throw badRequest("o termo de risco so se aplica a numeros por plugin (QR Code)");
      const acc = { acceptedByUserId: user.id, acceptedAt: new Date().toISOString(), termsVersion: b.termsVersion };
      const r = await one(tx, sql`update wa_accounts set risk_acceptance = ${JSON.stringify(acc)}::jsonb, updated_at = now() where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "wa.risk_accepted", { type: "wa_account", id }, { termsVersion: b.termsVersion }, ip);
      return { cfg: this.toAccountConfig(r!), view: accountView(r!) };
    });
    await this.bus.control({ type: "account.upsert", account: cfg });
    return view;
  }

  async removeAccount(user: SessionUser, id: string, ip?: string) {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadAccount(tx, user, id);
      await tx.execute(sql`update wa_accounts set removed_at = now(), enabled = false, updated_at = now() where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "wa.account_remove", { type: "wa_account", id }, {}, ip);
    });
    await this.bus.control({ type: "account.remove", accountId: id });
  }

  async accountCommand(user: SessionUser, id: string, cmd: "connect" | "logout" | "sync") {
    const acc = await this.db.withTenant(user.tenantId, (tx) => this.loadAccount(tx, user, id));
    if (cmd === "sync") {
      if (acc.provider !== "cloud") throw badRequest("sincronizar modelos so para numeros da Cloud API");
      await this.bus.control({ type: "templates.sync", accountId: id });
    } else {
      if (cmd === "connect" && String(acc.provider).startsWith("plugin:") && !acc.risk_acceptance) {
        throw new ApiException(HttpStatus.FORBIDDEN, "risk_acceptance_required", "aceite o termo de risco antes de conectar");
      }
      await this.bus.control({ type: cmd === "connect" ? "account.connect" : "account.logout", accountId: id });
    }
    return { ok: true };
  }

  async qr(user: SessionUser, id: string) {
    await this.db.withTenant(user.tenantId, (tx) => this.loadAccount(tx, user, id));
    return { qr: await this.events.qr.get(id) };
  }

  metaTemplates(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadAccount(tx, user, id);
      return (await rows(tx, sql`select name, language, status, category, components, synced_at from wa_meta_templates where account_id = ${id} order by name, language`))
        .map((t) => ({ name: t.name, language: t.language, status: t.status, category: t.category, components: t.components, syncedAt: iso(t.synced_at) }));
    });
  }

  health(user: SessionUser, brandId: string, days = 7) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`
        select h.*, a.label, a.phone_number from wa_account_health_daily h join wa_accounts a on a.id = h.account_id
        where h.brand_id = ${brandId} and h.date > current_date - ${Math.min(Math.max(days, 1), 90)}::int order by h.date desc, a.label`);
      return r.map((x) => ({
        accountId: x.account_id, label: x.label, phoneNumber: x.phone_number, date: String(x.date instanceof Date ? x.date.toISOString().slice(0, 10) : x.date).slice(0, 10),
        sent: x.sent, delivered: x.delivered, read: x.read, failed: x.failed, replies: x.replies, quality: x.quality, status: x.status,
      }));
    });
  }

  // ------------------------------------------------------------------ modelos de mensagem

  listTemplates(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await rows(tx, sql`select * from message_templates where brand_id = ${brandId} order by created_at desc`)).map(templateView);
    });
  }

  createTemplate(user: SessionUser, brandId: string, b: z.infer<typeof templateSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const aiMediaId = b.media?.aiMediaId ?? null;
      if (aiMediaId) await approvedMediaAsset(tx, user.tenantId, brandId, aiMediaId, "whatsapp");
      const media = b.media?.aiMediaId ? { type: "image", aiMediaId } : b.media ?? null;
      const r = await one(tx, sql`
        insert into message_templates (tenant_id, brand_id, name, category, body, media, ai_media_id, meta, active, created_by)
        values (${user.tenantId}, ${brandId}, ${b.name}, ${b.category}, ${JSON.stringify(b.body)}::jsonb, ${media ? JSON.stringify(media) : null}::jsonb, ${aiMediaId},
                ${JSON.stringify(b.meta ?? {})}::jsonb, ${b.active ?? true}, ${user.id})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "template.create", { type: "template", id: r!.id }, {
        brandId, name: b.name, channel: "whatsapp", aiMediaId,
      });
      return templateView(r!);
    });
  }

  updateTemplate(user: SessionUser, id: string, b: z.infer<typeof templatePatchSchema>) {
    if (!UUID.test(id)) throw notFound("modelo");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from message_templates where id = ${id}`);
      if (!cur) throw notFound("modelo");
      await this.brands.getBrand(tx, cur.brand_id, user);
      const nextMedia = b.media !== undefined ? b.media : cur.media;
      const aiMediaId = b.media !== undefined ? b.media?.aiMediaId ?? null : cur.ai_media_id ?? null;
      if (aiMediaId) await approvedMediaAsset(tx, user.tenantId, cur.brand_id, aiMediaId, "whatsapp");
      const storedMedia = b.media !== undefined ? (b.media?.aiMediaId ? { type: "image", aiMediaId } : b.media) : nextMedia;
      const r = await one(tx, sql`
        update message_templates set name = ${b.name ?? cur.name}, category = ${b.category ?? cur.category},
               body = ${JSON.stringify(b.body ?? cur.body)}::jsonb, media = ${storedMedia ? JSON.stringify(storedMedia) : null}::jsonb, ai_media_id = ${aiMediaId},
               meta = ${JSON.stringify(b.meta ?? cur.meta)}::jsonb, active = ${b.active ?? cur.active}, updated_at = now()
        where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "template.update", { type: "template", id }, {
        fields: Object.keys(b), channel: "whatsapp", aiMediaId,
      });
      return templateView(r!);
    });
  }

  // ------------------------------------------------------------------ politica e "Pausar tudo"

  async getPolicy(user: SessionUser, brandId: string) {
    const b = await this.db.withTenant(user.tenantId, (tx) => this.brands.getBrand(tx, brandId, user));
    return { ...((b.settings as any).whatsappPolicy ?? {}) };
  }

  /** Valida com o mesmo brandPolicyPatchSchema do gateway (campo desconhecido = 400). Silencio da API acompanha. */
  async setPolicy(user: SessionUser, brandId: string, body: unknown, ip?: string) {
    const p = brandPolicyPatchSchema.safeParse(body);
    if (!p.success) throw badRequest("politica invalida", p.error.flatten());
    const policy = await this.db.withTenant(user.tenantId, async (tx) => {
      const b = await this.brands.getBrand(tx, brandId, user);
      const s = b.settings as BrandSettingsExt & { whatsappPolicy?: Record<string, unknown> };
      const merged = { ...(s.whatsappPolicy ?? {}), ...p.data };
      const auto = { ...(s.automation ?? {}) } as any;
      if (merged.quietStartHour !== undefined || merged.quietEndHour !== undefined) {
        auto.quietHours = { start: (merged.quietStartHour as number) ?? 22, end: (merged.quietEndHour as number) ?? 8 };
      }
      await tx.execute(sql`update brands set settings = settings || ${JSON.stringify({ whatsappPolicy: merged, automation: auto })}::jsonb where id = ${brandId}`);
      await this.audit.log(tx, user.tenantId, user, "wa.policy", { type: "brand", id: brandId }, { fields: Object.keys(p.data) }, ip);
      return merged;
    });
    await this.bus.control({ type: "brand.policy", tenantId: user.tenantId, brandId, policy: brandPolicyPatchSchema.parse(policy) });
    return policy;
  }

  /** Botao "Pausar tudo": marketing e utility da casa param na hora (regua, campanha e fila); atendimento continua. */
  async pause(user: SessionUser, brandIds: string[] | "all", reason: string | undefined, ip?: string): Promise<{ paused: string[] }> {
    const ids = await this.db.withTenant(user.tenantId, async (tx) => {
      const all = (await rows(tx, sql`select id from brands order by created_at`)).map((b) => b.id as string).filter((id) => allowedBrand(user, id));
      const target = brandIds === "all" ? all : brandIds.filter((b) => all.includes(b));
      if (brandIds !== "all" && target.length !== brandIds.length) throw forbidden("sem acesso a esta casa");
      for (const id of target) {
        await tx.execute(sql`
          update brands set settings = jsonb_set(settings, '{automation}', coalesce(settings->'automation', '{}'::jsonb)
            || jsonb_build_object('paused', true, 'pausedAt', ${clockNow().toISOString()}::text, 'pausedBy', ${user.id}::text, 'pausedReason', ${reason ?? null}::text))
          where id = ${id}`);
        await this.audit.log(tx, user.tenantId, user, "automation.pause", { type: "brand", id }, { reason: reason ?? null }, ip);
      }
      return target;
    });
    for (const id of ids) {
      await this.bus.control({ type: "brand.pause", tenantId: user.tenantId, brandId: id, reason: (reason ?? "pausado no painel").slice(0, 200), byUserId: user.id });
      this.realtime.emitRaw(user.tenantId, id, { type: "automation.paused", brandId: id, by: user.name, reason: reason ?? null });
    }
    return { paused: ids };
  }

  async resume(user: SessionUser, brandIds: string[] | "all", ip?: string): Promise<{ resumed: string[] }> {
    const ids = await this.db.withTenant(user.tenantId, async (tx) => {
      const all = (await rows(tx, sql`select id from brands order by created_at`)).map((b) => b.id as string).filter((id) => allowedBrand(user, id));
      const target = brandIds === "all" ? all : brandIds.filter((b) => all.includes(b));
      if (brandIds !== "all" && target.length !== brandIds.length) throw forbidden("sem acesso a esta casa");
      for (const id of target) {
        await tx.execute(sql`
          update brands set settings = jsonb_set(settings, '{automation}', coalesce(settings->'automation', '{}'::jsonb)
            || '{"paused": false, "pausedAt": null, "pausedBy": null, "pausedReason": null}'::jsonb)
          where id = ${id}`);
        await this.audit.log(tx, user.tenantId, user, "automation.resume", { type: "brand", id }, {}, ip);
      }
      return target;
    });
    for (const id of ids) {
      await this.bus.control({ type: "brand.resume", tenantId: user.tenantId, brandId: id, byUserId: user.id });
      this.realtime.emitRaw(user.tenantId, id, { type: "automation.resumed", brandId: id });
    }
    return { resumed: ids };
  }

  /** Reenvia contas e politicas ao gateway (subida e 1x/dia). */
  async syncAll(): Promise<{ accounts: number; brands: number }> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let accounts = 0, brands = 0;
    for (const t of tenants) {
      const { accs, brs } = await this.db.withTenant(t.id, async (tx) => ({
        accs: await rows(tx, sql`select * from wa_accounts where removed_at is null`),
        brs: await rows(tx, sql`select id, settings from brands`),
      }));
      for (const a of accs) {
        try {
          await this.bus.control({ type: "account.upsert", account: this.toAccountConfig(a) });
          accounts++;
        } catch (e) {
          this.log.warn(`conta ${a.id} invalida para o gateway: ${(e as Error).message}`);
        }
      }
      for (const b of brs) {
        const pol = brandPolicyPatchSchema.safeParse(b.settings?.whatsappPolicy ?? {});
        if (pol.success) await this.bus.control({ type: "brand.policy", tenantId: t.id, brandId: b.id, policy: pol.data });
        if (b.settings?.automation?.paused) await this.bus.control({ type: "brand.pause", tenantId: t.id, brandId: b.id, reason: String(b.settings.automation.pausedReason ?? "pausado").slice(0, 200) });
        brands++;
      }
    }
    return { accounts, brands };
  }

  // ------------------------------------------------------------------ caixa de entrada

  listConversations(user: SessionUser, q: { brandId?: string; status?: string; assigneeId?: string; unread?: boolean; cursor?: string; limit?: number; from?: string; to?: string }) {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const offset = decodeCursor(q.cursor);
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (q.brandId) await this.brands.getBrand(tx, q.brandId, user);
      const conds = [sql`true`];
      if (q.brandId) conds.push(sql`c.brand_id = ${q.brandId}`);
      else if (user.brandIds !== "all") conds.push(sql`c.brand_id = any(${arr(user.brandIds)}::uuid[])`);
      if (q.status === "aberta" || q.status === "fechada") conds.push(sql`c.status = ${q.status}`);
      if (q.assigneeId && UUID.test(q.assigneeId)) conds.push(sql`c.assignee_id = ${q.assigneeId}`);
      if (q.unread) conds.push(sql`c.unread_count > 0`);
      if (q.from) conds.push(sql`c.last_message_at >= ${q.from}::timestamptz`);
      if (q.to) conds.push(sql`c.last_message_at <= ${q.to}::timestamptz`);
      const r = await rows(tx, sql`
        select c.*, p.name as player_name, p.phone_last4, p.temperature from wa_conversations c left join players p on p.id = c.player_id
        where ${sql.join(conds, sql` and `)} order by c.last_message_at desc nulls last limit ${limit + 1} offset ${offset}`);
      const now = Date.now();
      const items = r.slice(0, limit).map((c) => ({
        id: c.id, brandId: c.brand_id, playerId: c.player_id, playerName: c.player_name ?? null,
        phoneMasked: c.phone_last4 ? `••••${c.phone_last4}` : null, temperature: c.temperature ?? null,
        accountId: c.account_id, assigneeId: c.assignee_id, status: c.status, unreadCount: c.unread_count, optOutFlag: c.opt_out_flag,
        lastInboundAt: iso(c.last_inbound_at), lastOutboundAt: iso(c.last_outbound_at), lastMessageAt: iso(c.last_message_at),
        serviceWindowOpen: serviceWindowOpen(c, now),
        transferredAt: iso(c.transferred_at), transferredFromAccountId: c.transferred_from_account_id ?? null, transferReason: c.transfer_reason ?? null,
      }));
      return { items, nextCursor: r.length > limit ? encodeCursor(offset + limit) : null };
    });
  }

  private async loadConv(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("conversa");
    const c = await one(tx, sql`select * from wa_conversations where id = ${id}`);
    if (!c || !allowedBrand(user, c.brand_id)) throw notFound("conversa");
    return c;
  }

  messages(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.loadConv(tx, user, id);
      const inb = await rows(tx, sql`select id, text_enc, media_type, is_opt_out, is_opt_in, at, read_at from inbound_messages where conversation_id = ${id} order by at desc limit 200`);
      const outb = await rows(tx, sql`
        select id, body, body_enc, category, status, suppression_reason, block_reason, source_type, sent_by, created_at, status_at from outbound_messages
        where brand_id = ${c.brand_id} and phone_hash = ${c.phone_hash} order by created_at desc limit 200`);
      const items = [
        ...inb.map((m) => ({ id: String(m.id), direction: "in" as const, text: m.text_enc ? this.crypto.decrypt(m.text_enc) : null, mediaType: m.media_type, isOptOut: m.is_opt_out, isOptIn: m.is_opt_in, at: iso(m.at)!, readAt: iso(m.read_at) })),
        ...outb.map((m) => ({ id: m.id, direction: "out" as const, text: messageText(this.crypto, m), category: m.category, status: m.status, reason: m.suppression_reason ?? m.block_reason ?? null, source: m.source_type, sentBy: m.sent_by, at: iso(m.created_at)! })),
      ].sort((a, b) => a.at.localeCompare(b.at));
      return { conversationId: id, items };
    });
  }

  /** Resposta do atendente (category "service"): so dentro da janela de 24h da ultima mensagem do jogador. */
  async reply(user: SessionUser, id: string, text: string) {
    const res = await this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.loadConv(tx, user, id);
      if (!c.player_id) throw new ApiException(HttpStatus.CONFLICT, "unknown_contact", "contato sem jogador ligado: nao ha celular para responder");
      if (!serviceWindowOpen(c, Date.now())) {
        throw new ApiException(HttpStatus.CONFLICT, "outside_service_window", "fora da janela de 24h: use um modelo aprovado (campanha/regua)");
      }
      const b = await this.brands.getBrand(tx, c.brand_id, user);
      const lang = (await one(tx, sql`select language from players where id = ${c.player_id}`))?.language ?? b.settings.defaultLocale;
      const r = await this.outbound.queueMessage(tx, {
        tenantId: user.tenantId, brandId: c.brand_id, settings: b.settings, playerId: c.player_id, body: { [lang]: text.replace(/[{}]/g, "") },
        sourceType: "manual", category: "service", deferrable: false, conversationId: id, accountId: c.account_id, sentBy: user.id,
      });
      await tx.execute(sql`update wa_conversations set unread_count = 0, assignee_id = coalesce(assignee_id, ${user.id}) where id = ${id}`);
      return r;
    });
    if (res.status === "na_fila") await this.outbound.dispatchDue(user.tenantId);
    return res;
  }

  async markRead(user: SessionUser, id: string) {
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadConv(tx, user, id);
      await tx.execute(sql`update wa_conversations set unread_count = 0 where id = ${id}`);
      await tx.execute(sql`update inbound_messages set read_at = now(), read_by = ${user.id} where conversation_id = ${id} and read_at is null`);
    });
    return { ok: true };
  }

  async patchConversation(user: SessionUser, id: string, b: z.infer<typeof convPatchSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.loadConv(tx, user, id);
      if (b.assigneeId) {
        const u = await one(tx, sql`select brand_ids from users where id = ${b.assigneeId} and active`);
        if (!u || (u.brand_ids !== null && !(u.brand_ids as string[]).includes(c.brand_id))) throw badRequest("atendente sem acesso a esta casa");
      }
      await tx.execute(sql`
        update wa_conversations set assignee_id = ${b.assigneeId !== undefined ? b.assigneeId : c.assignee_id}, status = ${b.status ?? c.status} where id = ${id}`);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------ opt-out / opt-in pelo painel

  private async loadPlayer(tx: Tx, user: SessionUser, playerId: string): Promise<Row> {
    if (!UUID.test(playerId)) throw notFound("jogador");
    const p = await one(tx, sql`select * from players where id = ${playerId}`);
    if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
    return p;
  }

  async optOut(user: SessionUser, playerId: string, reason: string | undefined, ip?: string) {
    const phone = await this.db.withTenant(user.tenantId, async (tx) => {
      const p = await this.loadPlayer(tx, user, playerId);
      if (!p.phone_hash) throw badRequest("jogador sem celular");
      await this.events.recordOptOut(tx, user.tenantId, p.phone_hash, { source: "painel", keyword: reason ?? null, byUser: user, at: clockNow() });
      return p.phone_enc ? this.crypto.decrypt(p.phone_enc) : null;
    });
    if (phone) await this.bus.control({ type: "contact.optout", tenantId: user.tenantId, phone, source: "painel" });
    return { ok: true };
  }

  /** Volta a receber: SO com novo consentimento registrado (evidencia), nunca sozinho. */
  async optIn(user: SessionUser, playerId: string, b: z.infer<typeof optInSchema>, ip?: string) {
    const phone = await this.db.withTenant(user.tenantId, async (tx) => {
      const p = await this.loadPlayer(tx, user, playerId);
      if (!p.phone_hash) throw badRequest("jogador sem celular");
      if (p.self_excluded) throw new ApiException(HttpStatus.CONFLICT, "self_excluded", "jogador autoexcluido nao pode voltar a receber");
      await tx.execute(sql`
        insert into contact_consents (tenant_id, phone_hash, player_id, channel, source, evidence, by_user)
        values (${user.tenantId}, ${p.phone_hash}, ${p.id}, 'whatsapp', ${b.source}, ${b.evidence}, ${user.id})`);
      await tx.execute(sql`
        insert into contact_opt_outs (tenant_id, phone_hash, opted_out, source, by_user, at) values (${user.tenantId}, ${p.phone_hash}, false, ${b.source}, ${user.id}, now())
        on conflict (tenant_id, phone_hash) do update set opted_out = false, source = excluded.source, by_user = excluded.by_user, at = excluded.at`);
      await tx.execute(sql`
        update players set opted_out_at = null, marketing_consent = marketing_consent || '{"whatsapp": true}'::jsonb, updated_at = now()
        where phone_hash = ${p.phone_hash}`);
      await tx.execute(sql`update wa_opt_in_requests set handled_at = now(), handled_by = ${user.id} where phone_hash = ${p.phone_hash} and handled_at is null`);
      await tx.execute(sql`update wa_conversations set opt_out_flag = false where phone_hash = ${p.phone_hash}`);
      await this.audit.log(tx, user.tenantId, user, "wa.opt_in", { type: "player", id: p.id }, { source: b.source }, ip);
      return p.phone_enc ? this.crypto.decrypt(p.phone_enc) : null;
    });
    if (phone) await this.bus.control({ type: "contact.optin", tenantId: user.tenantId, phone, source: b.source });
    return { ok: true };
  }

  optInRequests(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`
        select r.id, r.keyword, r.at, r.account_id, p.id as player_id, p.name, p.phone_last4 from wa_opt_in_requests r
        left join lateral (select id, name, phone_last4 from players where brand_id = r.brand_id and phone_hash = r.phone_hash limit 1) p on true
        where r.brand_id = ${brandId} and r.handled_at is null order by r.at desc limit 200`);
      return r.map((x) => ({ id: String(x.id), keyword: x.keyword, at: iso(x.at), accountId: x.account_id, playerId: x.player_id ?? null, playerName: x.name ?? null, phoneMasked: x.phone_last4 ? `••••${x.phone_last4}` : null }));
    });
  }
}

/**
 * Janela de atendimento de 24h, por numero (W-3/W-5): ultima mensagem do jogador recebida no numero ATUAL da conversa.
 * Depois de `conversation.transferred` ela recomeca no numero novo. Tambem limitada por last_inbound_at.
 */
export function serviceWindowOpen(c: Row, nowMs: number): boolean {
  const w = c.window_inbound_at ?? null;
  if (!w || !c.last_inbound_at) return false;
  const at = Math.min(new Date(w).getTime(), new Date(c.last_inbound_at).getTime());
  return nowMs - at < 24 * 3_600_000;
}
