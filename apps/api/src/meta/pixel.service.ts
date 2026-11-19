import { HttpStatus, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CapiLogEntry, MetaPixelConfig, Paginated, SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { LicenseService } from "../license/license.service.js";
import { ApiException, badRequest, decodeCursor, encodeCursor, iso, notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { config } from "../config.js";
import { isMinor } from "../automation/outbound.service.js";
import { rateToBase } from "../engine/stats.service.js";
import type { ProcessOutcome, ProcessedEvent } from "../engine/processor.service.js";
import { CapiBusService } from "./capi-bus.service.js";
import { eventMapSchema, pixelConfigSchema, type CapiLogEvent, type CapiSendRequestInput, type CapiUser, type PixelConfig } from "./capi-contract.js";

const UUID = /^[0-9a-f-]{36}$/i;
export const BASE_LEGAL_VERSION = "pixel-base-legal-2026-11";
export const BASE_LEGAL_TEXT =
  "Declaro que a casa tem base legal para enviar a Meta dados de cadastro e deposito (com hash) para medir e otimizar anuncios, " +
  "que respeita opt-out de publicidade, autoexclusao e menores, e que anuncios de apostas exigem autorizacao por escrito da Meta e licenca no pais.";
export const PIXEL_NOTICE = "Anuncios de apostas exigem autorizacao por escrito da Meta e licenca no pais — responsabilidade do operador.";

export const pixelPutSchema = z.object({
  enabled: z.boolean(),
  provider: z.enum(["graph", "simulated"]).optional(),
  pixelId: z.string().regex(/^\d{5,20}$/, "ID do Pixel: so digitos"),
  /** Token de acesso: so na criacao/troca; nunca volta na leitura. */
  accessToken: z.string().min(20).max(1000).optional(),
  apiVersion: z.string().regex(/^v\d{1,2}\.\d$/).nullable().optional(),
  testEventCode: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable().optional(),
  modoTeste: z.boolean().default(false),
  exigirConsentimentoAds: z.boolean().default(false),
  /** Politica (b): o dono declara a base legal (texto registrado na auditoria). */
  aceiteBaseLegal: z.boolean().optional(),
  frescorMinutos: z.number().int().min(1).max(10_080).default(120),
  websiteUrl: z.string().url().max(2000).refine((u) => /^https?:\/\//.test(u), "use http(s)://").nullable().optional(),
  eventMap: eventMapSchema.partial().optional(),
});
export const pixelTestSchema = z.object({ source: z.enum(["cadastro", "deposito"]).default("deposito") });

const ISO_CURRENCY = /^[A-Z]{3}$/;
const NON_ISO = new Set(["USDT", "USDC", "BTC", "ETH", "BNB", "TRX", "SOL"]);
const isIsoCurrency = (c: string) => ISO_CURRENCY.test(c) && !NON_ISO.has(c);

function configView(r: Row | undefined, brandId: string, simulatedOnly: boolean): MetaPixelConfig {
  return {
    brandId,
    configured: !!r,
    enabled: r?.enabled ?? false,
    provider: r?.provider ?? (simulatedOnly ? "simulated" : "graph"),
    pixelId: r?.pixel_id ?? null,
    hasAccessToken: !!r?.access_token_enc,
    apiVersion: r?.api_version ?? null,
    testEventCode: r?.test_event_code ?? null,
    modoTeste: r?.modo_teste ?? false,
    exigirConsentimentoAds: r?.exigir_consentimento_ads ?? false,
    baseLegalAceite: r?.base_legal_aceite ?? null,
    frescorMinutos: r?.frescor_minutos ?? 120,
    websiteUrl: r?.website_url ?? null,
    eventMap: r?.event_map ?? eventMapSchema.parse({}),
    updatedAt: iso(r?.updated_at),
    simulatedOnly,
    aviso: PIXEL_NOTICE,
    baseLegal: { version: BASE_LEGAL_VERSION, text: BASE_LEGAL_TEXT },
  };
}

/**
 * Pixel da Meta (Conversions API) por casa — lado API do docs/CONTRATO-META-CAPI.md:
 * configuracao (Postgres = fonte da verdade; copia no Redis do servico via capi-control), producao em capi-send para cadastro e
 * depositos (FTD, 2o, seguintes) so de eventos frescos com os dados de supressao, consumo do log (capi-events) e endpoints.
 */
@Injectable()
export class PixelService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("Pixel");
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly license: LicenseService,
    private readonly bus: CapiBusService,
  ) {}

  onApplicationBootstrap() {
    this.bus.consume((ev) => this.handleLog(ev));
    if (config.inlineQueue || !config.runWorkers) return;
    // O Redis do servico e so cache: republica a configuracao de todas as casas ao subir e 1x/dia.
    this.syncAll().catch((e) => this.log.warn(`sincronizacao do Pixel falhou: ${e.message}`));
    this.timer = setInterval(() => this.syncAll().catch((e) => this.log.warn(`sincronizacao diaria do Pixel: ${e.message}`)), 24 * 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Teste gratis, instancia hospedada, instalacao sem licenca ou casa de demonstracao: so o provedor simulado. */
  private async simulatedOnly(tenantId: string, brand: { isDemo?: boolean }): Promise<boolean> {
    if (config.deploymentMode === "hosted_trial" || brand.isDemo) return true;
    const e = await this.license.entitlement(tenantId);
    return (e.mode === "hosted_trial" && e.plan === "trial") || e.demoOnly;
  }

  toPixelConfig(r: Row): PixelConfig {
    return pixelConfigSchema.parse({
      tenantId: r.tenant_id, brandId: r.brand_id, enabled: r.enabled, provider: r.provider, pixelId: r.pixel_id,
      ...(r.access_token_enc ? { accessTokenEnc: r.access_token_enc } : {}),
      ...(r.api_version ? { apiVersion: r.api_version } : {}),
      ...(r.test_event_code ? { testEventCode: r.test_event_code } : {}),
      modoTeste: r.modo_teste, exigirConsentimentoAds: r.exigir_consentimento_ads, frescorMinutos: r.frescor_minutos,
      ...(r.website_url ? { websiteUrl: r.website_url } : {}),
      eventMap: r.event_map, updatedAt: iso(r.updated_at),
    });
  }

  async syncAll(): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      const cfgs = await this.db.withTenant(t.id, (tx) => rows(tx, sql`select * from meta_pixel_config`));
      for (const c of cfgs) {
        await this.bus.control({ type: "pixel.upsert", pixel: this.toPixelConfig(c) });
        n++;
      }
    }
    return n;
  }

  // ------------------------------------------------------------------ configuracao

  async getConfig(user: SessionUser, brandId: string): Promise<MetaPixelConfig> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const b = await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`select * from meta_pixel_config where brand_id = ${brandId}`);
      return configView(r, brandId, await this.simulatedOnly(user.tenantId, b as { isDemo?: boolean }));
    });
  }

  async putConfig(user: SessionUser, brandId: string, b: z.infer<typeof pixelPutSchema>, ip?: string): Promise<MetaPixelConfig> {
    const { cfg, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      const simOnly = await this.simulatedOnly(user.tenantId, brand as { isDemo?: boolean });
      const provider = b.provider ?? (simOnly ? "simulated" : "graph");
      if (provider === "graph" && simOnly) {
        throw new ApiException(HttpStatus.FORBIDDEN, "pixel_simulated_only", "neste plano so ha o Pixel simulado (nenhum evento sai para a Meta)");
      }
      const cur = await one(tx, sql`select * from meta_pixel_config where brand_id = ${brandId}`);
      const tokenEnc = b.accessToken ? this.crypto.encrypt(b.accessToken) : cur?.access_token_enc ?? null;
      if (provider === "graph" && b.enabled && !tokenEnc) throw badRequest("informe o token de acesso da Conversions API");
      let aceite = cur?.base_legal_aceite ?? null;
      if (b.aceiteBaseLegal) aceite = { version: BASE_LEGAL_VERSION, text: BASE_LEGAL_TEXT, userId: user.id, userName: user.name, at: clockNow().toISOString() };
      if (b.enabled && !b.exigirConsentimentoAds && !aceite) {
        throw new ApiException(HttpStatus.CONFLICT, "base_legal_required", "sem exigir consentimento de publicidade, o dono precisa declarar a base legal (aceiteBaseLegal: true)");
      }
      const eventMap = eventMapSchema.parse({ ...(cur?.event_map ?? {}), ...(b.eventMap ?? {}) });
      const r = await one(tx, sql`
        insert into meta_pixel_config (brand_id, tenant_id, enabled, provider, pixel_id, access_token_enc, api_version, test_event_code, modo_teste,
                                       exigir_consentimento_ads, base_legal_aceite, frescor_minutos, website_url, event_map, updated_by, updated_at)
        values (${brandId}, ${user.tenantId}, ${b.enabled}, ${provider}, ${b.pixelId}, ${tokenEnc},
                ${b.apiVersion !== undefined ? b.apiVersion : cur?.api_version ?? null}, ${b.testEventCode !== undefined ? b.testEventCode : cur?.test_event_code ?? null},
                ${b.modoTeste}, ${b.exigirConsentimentoAds}, ${aceite ? JSON.stringify(aceite) : null}::jsonb, ${b.frescorMinutos},
                ${b.websiteUrl !== undefined ? b.websiteUrl : cur?.website_url ?? null}, ${JSON.stringify(eventMap)}::jsonb, ${user.id}, now())
        on conflict (brand_id) do update set
          enabled = excluded.enabled, provider = excluded.provider, pixel_id = excluded.pixel_id, access_token_enc = excluded.access_token_enc,
          api_version = excluded.api_version, test_event_code = excluded.test_event_code, modo_teste = excluded.modo_teste,
          exigir_consentimento_ads = excluded.exigir_consentimento_ads, base_legal_aceite = excluded.base_legal_aceite,
          frescor_minutos = excluded.frescor_minutos, website_url = excluded.website_url, event_map = excluded.event_map,
          updated_by = excluded.updated_by, updated_at = now()
        returning *`);
      let cfg: PixelConfig;
      try {
        cfg = this.toPixelConfig(r!);
      } catch (e) {
        throw badRequest("configuracao do Pixel invalida", (e as z.ZodError).flatten?.() ?? String(e));
      }
      await this.audit.log(tx, user.tenantId, user, "pixel.config_update", { type: "brand", id: brandId }, {
        enabled: b.enabled, provider, pixelId: b.pixelId, tokenChanged: !!b.accessToken, modoTeste: b.modoTeste,
        exigirConsentimentoAds: b.exigirConsentimentoAds, frescorMinutos: b.frescorMinutos, eventMap,
      }, ip);
      if (b.aceiteBaseLegal) {
        await this.audit.log(tx, user.tenantId, user, "pixel.base_legal_aceite", { type: "brand", id: brandId }, { version: BASE_LEGAL_VERSION, text: BASE_LEGAL_TEXT }, ip);
      }
      return { cfg, view: configView(r!, brandId, simOnly) };
    });
    await this.bus.control({ type: "pixel.upsert", pixel: cfg });
    return view;
  }

  // ------------------------------------------------------------------ producao (capi-send)

  private async userOf(tx: Tx, p: Row): Promise<CapiUser> {
    const ad = (p.ad ?? {}) as Record<string, string>;
    const u: CapiUser = {};
    if (p.email_enc) u.email = this.crypto.decrypt(p.email_enc);
    if (p.phone_enc) u.phone = this.crypto.decrypt(p.phone_enc);
    if (p.country && /^[A-Za-z]{2}$/.test(p.country)) u.country = String(p.country).toUpperCase();
    if (p.name) u.name = String(p.name).slice(0, 200);
    if (p.ip_enc) u.ip = this.crypto.decrypt(p.ip_enc);
    if (p.user_agent) u.userAgent = String(p.user_agent).slice(0, 1024);
    if (ad.fbp) u.fbp = ad.fbp;
    if (ad.fbc) u.fbc = ad.fbc;
    if (ad.fbclid) u.fbclid = ad.fbclid;
    if (p.registered_at) u.registeredAt = new Date(p.registered_at).toISOString();
    void tx;
    return u;
  }

  private flagsOf(p: Row, now: Date) {
    const ads = p.marketing_consent?.ads;
    return {
      ...(p.birth_year ? { birthYear: Number(p.birth_year) } : {}),
      isMinor: isMinor(p, now),
      selfExcluded: !!p.self_excluded,
      consentAds: typeof ads === "boolean" ? ads : null,
    };
  }

  private pageUrlOf(payload: Record<string, any>): string | undefined {
    try {
      const extra = payload._extra_enc ? JSON.parse(this.crypto.decrypt(payload._extra_enc)) : payload.extra ? { extra: payload.extra } : null;
      const url = extra?.extra?.page_url;
      return typeof url === "string" && /^https?:\/\//.test(url) && url.length <= 2000 ? url : undefined;
    } catch {
      return undefined;
    }
  }

  /** Depois do processamento: 1 pedido por cadastro/deposito aceito, so com Pixel ligado e evento fresco (frescor da casa). */
  async onProcessed(out: ProcessOutcome): Promise<number> {
    if (!out.playerId) return 0;
    const evs = (out.events ?? []).filter((e) => (e.type === "cadastro" || e.type === "deposito") && e.eventId && e.rawId);
    if (!evs.length) return 0;
    const reqs = await this.db.withTenant(out.tenantId, async (tx) => {
      const cfg = await one(tx, sql`select enabled, frescor_minutos from meta_pixel_config where brand_id = ${out.brandId}`);
      if (!cfg?.enabled) return [];
      const list: CapiSendRequestInput[] = [];
      for (const e of evs) {
        if (e.historical) continue;
        const received = e.receivedAt ?? clockNow();
        if (received.getTime() - e.occurredAt.getTime() > cfg.frescor_minutos * 60_000) continue; // so eventos frescos
        const r = await this.buildRequest(tx, out.tenantId, out.brandId, out.playerId!, e);
        if (r) list.push(r);
      }
      return list;
    });
    for (const r of reqs) await this.bus.send(r);
    return reqs.length;
  }

  private async buildRequest(tx: Tx, tenantId: string, brandId: string, playerId: string, e: Pick<ProcessedEvent, "type" | "rawId" | "eventId" | "occurredAt" | "receivedAt" | "transactionId">, opts: { reenvio?: boolean; requestId?: string } = {}): Promise<CapiSendRequestInput | null> {
    const p = await one(tx, sql`select * from players where id = ${playerId}`);
    const raw = await one(tx, sql`select payload, received_at, occurred_at from events_raw where id = ${e.rawId}`);
    if (!p || !raw) return null;
    const payload = raw.payload as Record<string, any>;
    const now = clockNow();
    const occurredAt = e.occurredAt ?? new Date(raw.occurred_at);
    const receivedAt = new Date(Math.max(new Date(raw.received_at).getTime(), occurredAt.getTime()));
    const event: CapiSendRequestInput["event"] = { eventId: e.eventId!, occurredAt: occurredAt.toISOString(), receivedAt: receivedAt.toISOString() };
    const pageUrl = this.pageUrlOf(payload);
    if (pageUrl) event.pageUrl = pageUrl;
    if (e.type === "deposito") {
      const amount = typeof payload.amount === "string" ? payload.amount : null;
      const currency = typeof payload.currency === "string" ? payload.currency : null;
      if (!amount || !currency) return null;
      // Ordem do deposito confirmado do jogador (1 = FTD), por occurred_at.
      const deps = await rows(tx, sql`select transaction_id from transactions where player_id = ${playerId} and kind = 'deposit' and status = 'confirmado' order by occurred_at, transaction_id`);
      const idx = deps.findIndex((d) => d.transaction_id === (e.transactionId ?? payload.transaction_id));
      event.depositSeq = idx >= 0 ? idx + 1 : deps.length + 1;
      event.amount = amount;
      event.currency = currency;
      if (!isIsoCurrency(currency)) {
        // Moeda fora da ISO 4217 (USDT...): a API converte para a moeda base (se for ISO).
        const t = await one(tx, sql`select base_currency from tenants where id = ${tenantId}`);
        const rate = await rateToBase(tx, tenantId, currency, occurredAt);
        if (t && isIsoCurrency(t.base_currency) && rate !== null) event.metaValue = { amount: (Number(amount) * rate).toFixed(2), currency: t.base_currency };
      }
    }
    const user = await this.userOf(tx, p);
    return {
      requestId: opts.requestId ?? `${brandId}:${e.eventId}`,
      tenantId, brandId, playerId, externalPlayerId: p.external_id,
      source: e.type as "cadastro" | "deposito",
      event,
      // PII so criptografada no Redis (o servico descriptografa com a mesma chave).
      userEnc: this.crypto.encrypt(JSON.stringify(user)),
      flags: this.flagsOf(p, now),
      teste: false,
      reenvio: !!opts.reenvio,
      createdAt: now.toISOString(),
    };
  }

  /** Botao "Enviar evento de teste": evento sintetico agora, com o test_event_code da casa. */
  async sendTest(user: SessionUser, brandId: string, b: z.infer<typeof pixelTestSchema>, ip?: string) {
    const req = await this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      const cfg = await one(tx, sql`select * from meta_pixel_config where brand_id = ${brandId}`);
      if (!cfg) throw new ApiException(HttpStatus.CONFLICT, "pixel_not_configured", "configure o Pixel antes do teste");
      if (!cfg.enabled) throw new ApiException(HttpStatus.CONFLICT, "pixel_disabled", "ligue o Pixel antes do teste");
      const now = clockNow();
      const eventId = `teste-${randomUUID()}`;
      const event: CapiSendRequestInput["event"] = { eventId, occurredAt: now.toISOString(), receivedAt: now.toISOString() };
      if (b.source === "deposito") {
        const cur = brand.settings.currency;
        event.depositSeq = 1;
        event.amount = "1.00";
        event.currency = cur;
        if (!isIsoCurrency(cur)) event.metaValue = { amount: "1.00", currency: "USD" };
      }
      if (cfg.website_url) event.pageUrl = cfg.website_url;
      const country = brand.settings.countries?.[0];
      const u: CapiUser = { userAgent: "Mozilla/5.0 (CRM Pixel test)", ...(country ? { country } : {}) };
      const r: CapiSendRequestInput = {
        requestId: `${brandId}:${eventId}`, tenantId: user.tenantId, brandId, playerId: "teste", externalPlayerId: eventId,
        source: b.source, event, userEnc: this.crypto.encrypt(JSON.stringify(u)), flags: { isMinor: false, selfExcluded: false, consentAds: true },
        teste: true, reenvio: false, createdAt: now.toISOString(),
      };
      await this.audit.log(tx, user.tenantId, user, "pixel.test", { type: "brand", id: brandId }, { eventId, source: b.source }, ip);
      return r;
    });
    const sent = await this.bus.send(req);
    return { requestId: sent.requestId, eventId: sent.event.eventId, testEventCode: null as string | null };
  }

  // ------------------------------------------------------------------ log (capi-events) e reenvio

  /** Upsert por (casa, event_id, evento Meta): o status final substitui "retentando"; "enviado" nunca regride. */
  async handleLog(ev: CapiLogEvent): Promise<void> {
    if (ev?.type !== "capi.log" || !UUID.test(ev.tenantId ?? "") || !UUID.test(ev.brandId ?? "") || !ev.sourceEventId) return;
    if (!["enviado", "erro", "suprimido", "retentando"].includes(ev.status)) return;
    const at = Number.isNaN(Date.parse(ev.at)) ? new Date() : new Date(ev.at);
    await this.db.withTenant(ev.tenantId, async (tx) => {
      if (!(await one(tx, sql`select 1 from brands where id = ${ev.brandId}`))) return; // casa de outro tenant: ignora
      await tx.execute(sql`
        insert into meta_capi_log (tenant_id, brand_id, player_id, source_event_id, source, event_name, status, motivo, error_code, attempts, teste,
                                   events_received, fbtrace_id, meta_messages, created_at, updated_at)
        values (${ev.tenantId}, ${ev.brandId}, ${UUID.test(ev.playerId ?? "") ? ev.playerId : null}, ${String(ev.sourceEventId).slice(0, 128)},
                ${String(ev.source ?? "desconhecido").slice(0, 20)}, ${ev.eventName ? String(ev.eventName).slice(0, 50) : "-"}, ${ev.status},
                ${ev.motivo ? String(ev.motivo).slice(0, 200) : null}, ${ev.errorCode ? String(ev.errorCode).slice(0, 40) : null},
                ${Math.max(1, Number(ev.attempts) || 1)}, ${!!ev.teste}, ${ev.eventsReceived ?? null}, ${ev.fbtraceId ? String(ev.fbtraceId).slice(0, 100) : null},
                ${ev.metaMessages?.length ? JSON.stringify(ev.metaMessages.slice(0, 10).map((m) => String(m).slice(0, 500))) : null}::jsonb, ${at}, ${at})
        on conflict (brand_id, source_event_id, event_name) do update set
          status = excluded.status, motivo = excluded.motivo, error_code = excluded.error_code,
          attempts = greatest(meta_capi_log.attempts, excluded.attempts), teste = excluded.teste,
          events_received = coalesce(excluded.events_received, meta_capi_log.events_received),
          fbtrace_id = coalesce(excluded.fbtrace_id, meta_capi_log.fbtrace_id), meta_messages = coalesce(excluded.meta_messages, meta_capi_log.meta_messages),
          player_id = coalesce(meta_capi_log.player_id, excluded.player_id), updated_at = excluded.updated_at
        where meta_capi_log.status <> 'enviado' and excluded.updated_at >= meta_capi_log.updated_at`);
    });
  }

  async listLog(user: SessionUser, brandId: string, q: Record<string, unknown>): Promise<Paginated<CapiLogEntry>> {
    const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200);
    const offset = decodeCursor(q.cursor as string | undefined);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const conds = [sql`l.brand_id = ${brandId}`];
      if (typeof q.status === "string" && q.status) conds.push(sql`l.status = ${q.status}`);
      if (typeof q.motivo === "string" && q.motivo) conds.push(sql`l.motivo = ${q.motivo}`);
      if (typeof q.eventName === "string" && q.eventName) conds.push(sql`l.event_name = ${q.eventName}`);
      if (typeof q.source === "string" && q.source) conds.push(sql`l.source = ${q.source}`);
      if (q.teste === "1" || q.teste === "0") conds.push(sql`l.teste = ${q.teste === "1"}`);
      const r = await rows(tx, sql`
        select l.*, p.external_id from meta_capi_log l left join players p on p.id = l.player_id
        where ${sql.join(conds, sql` and `)} order by l.updated_at desc, l.id desc limit ${limit + 1} offset ${offset}`);
      return {
        items: r.slice(0, limit).map((l): CapiLogEntry => ({
          id: String(l.id), playerId: l.player_id ?? null, externalPlayerId: l.external_id ?? null, eventId: l.source_event_id, source: l.source,
          eventName: l.event_name === "-" ? null : l.event_name, status: l.status, motivo: l.motivo ?? null, errorCode: l.error_code ?? null,
          attempts: l.attempts, teste: l.teste, eventsReceived: l.events_received ?? null, fbtraceId: l.fbtrace_id ?? null, metaMessages: l.meta_messages ?? [],
          createdAt: iso(l.created_at), updatedAt: iso(l.updated_at), canResend: l.status === "erro" && !l.teste,
        })),
        nextCursor: r.length > limit ? encodeCursor(offset + limit) : null,
      };
    });
  }

  /** "Reenviar" do log: so depois de erro (nunca depois de enviado); mesmo event_id, reenvio: true. */
  async resend(user: SessionUser, brandId: string, logId: string, ip?: string) {
    if (!/^\d+$/.test(logId)) throw notFound("registro do Pixel");
    const req = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const l = await one(tx, sql`select * from meta_capi_log where id = ${logId} and brand_id = ${brandId}`);
      if (!l) throw notFound("registro do Pixel");
      if (l.status !== "erro" || l.teste) throw new ApiException(HttpStatus.CONFLICT, "resend_not_allowed", "so eventos com erro (e que nao sejam de teste) podem ser reenviados");
      const sent = await one(tx, sql`select 1 from meta_capi_log where brand_id = ${brandId} and source_event_id = ${l.source_event_id} and status = 'enviado' limit 1`);
      if (sent) throw new ApiException(HttpStatus.CONFLICT, "resend_not_allowed", "este evento ja foi aceito pela Meta");
      const raw = await one(tx, sql`
        select e.id, e.type, e.occurred_at, e.payload, p.id as player_id from events_raw e
        join players p on p.brand_id = e.brand_id and p.external_id = e.player_ext_id
        where e.brand_id = ${brandId} and e.event_id = ${l.source_event_id} and e.status = 'processed' limit 1`);
      if (!raw) throw notFound("evento original");
      const r = await this.buildRequest(tx, user.tenantId, brandId, raw.player_id, {
        type: raw.type, rawId: String(raw.id), eventId: l.source_event_id, occurredAt: new Date(raw.occurred_at), transactionId: raw.payload?.transaction_id ?? null,
      }, { reenvio: true, requestId: `${brandId}:${l.source_event_id}:reenvio:${Date.now()}` });
      if (!r) throw badRequest("evento original sem dados para reenviar");
      await this.audit.log(tx, user.tenantId, user, "pixel.resend", { type: "brand", id: brandId }, { eventId: l.source_event_id, eventName: l.event_name }, ip);
      return r;
    });
    const sent = await this.bus.send(req);
    return { requestId: sent.requestId, eventId: sent.event.eventId };
  }

  /** Saude por casa a partir do log (24h e 7d): envios, erros, retentando, suprimidos por motivo, taxa de sucesso e ultimo erro. */
  async health(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const now = clockNow();
      const win = async (hours: number) => {
        const r = await rows(tx, sql`
          select status, motivo, count(*)::int as n from meta_capi_log
          where brand_id = ${brandId} and not teste and updated_at > ${now}::timestamptz - make_interval(hours => ${hours})
          group by status, motivo`);
        const by = (s: string) => r.filter((x) => x.status === s).reduce((a, x) => a + x.n, 0);
        const enviado = by("enviado"), erro = by("erro");
        return {
          enviado, erro, retentando: by("retentando"), suprimido: Object.fromEntries(r.filter((x) => x.status === "suprimido").map((x) => [x.motivo ?? "-", x.n])),
          taxaSucesso: enviado + erro ? Math.round((enviado / (enviado + erro)) * 10_000) / 10_000 : null,
        };
      };
      const last = await one(tx, sql`select updated_at, motivo, error_code, event_name from meta_capi_log where brand_id = ${brandId} and status = 'erro' order by updated_at desc limit 1`);
      return {
        brandId, h24: await win(24), d7: await win(24 * 7),
        ultimoErro: last ? { at: iso(last.updated_at), motivo: last.motivo ?? null, errorCode: last.error_code ?? null, eventName: last.event_name } : null,
      };
    });
  }
}
