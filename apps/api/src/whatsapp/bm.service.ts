import { HttpStatus, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  BM_TEMPLATE_CATEGORIES, BM_TEMPLATE_LANGUAGES, BM_VARIABLES, BmTemplateError, buildBmTemplate, effectiveDailyLimit, isHealthyNumber, tierDailyLimit, type SessionUser,
} from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, automationOf } from "../brands/brands.service.js";
import { ApiException, badRequest, iso, notFound } from "../common/http.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { WaBusService } from "./wa-bus.service.js";
import { WaService } from "./wa.service.js";
import { defaultWaPricing } from "./default-pricing.js";
import { approvedMediaAsset } from "../ai/ai-media-links.js";

const UUID = /^[0-9a-f-]{36}$/i;

export const bmConnectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  wabaId: z.string().regex(/^\d{5,30}$/, "WABA ID so com digitos"),
  /** Token de usuario do sistema (Business Manager do dono). Nao e necessario na BM simulada. */
  accessToken: z.string().min(10).max(4000).optional(),
  apiVersion: z.string().regex(/^v\d{1,3}\.\d{1,2}$/).optional(),
  simulated: z.boolean().optional(),
});
export const bmPatchSchema = z.object({ name: z.string().trim().min(1).max(80), accessToken: z.string().min(10).max(4000) }).partial();

const rateMap = z.record(z.string().regex(/^(\*|[A-Z]{2})$/, "pais em ISO-2 (BR, PH...) ou *"), z.number().min(0).max(100));
export const bmPricingSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Preco POR MENSAGEM, por categoria e pais; "*" vale para os paises sem preco proprio. */
  rates: z.object({ marketing: rateMap.optional(), utility: rateMap.optional() }),
});

export const bmTemplateCreateSchema = z.object({
  name: z.string().trim().regex(/^[a-z0-9_]{1,120}$/, "nome so com minusculas, numeros e _"),
  language: z.enum(BM_TEMPLATE_LANGUAGES),
  category: z.enum(BM_TEMPLATE_CATEGORIES),
  body: z.string().trim().min(1).max(1024),
  header: z.string().trim().max(60).optional(),
  aiMediaId: z.string().uuid().optional(),
  footer: z.string().trim().max(60).optional(),
  /** Exemplo por variavel (a Meta exige). */
  examples: z.partialRecord(z.enum(BM_VARIABLES), z.string().max(100)).optional(),
  buttons: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("QUICK_REPLY"), text: z.string().trim().min(1).max(25) }),
    z.object({ type: z.literal("URL"), text: z.string().trim().min(1).max(25), url: z.string().url().max(2000), example: z.string().max(2000).optional() }),
  ])).max(3).optional(),
});

export const bmView = (r: Row, extra: Record<string, unknown> = {}) => ({
  id: r.id, brandId: r.brand_id, name: r.name, wabaId: r.waba_id, apiVersion: r.api_version, simulated: r.simulated, status: r.status, lastError: r.last_error ?? null,
  lastSyncedAt: iso(r.last_synced_at), hasAccessToken: !!r.access_token_enc, pricing: r.pricing ?? {}, pricingNotice: r.pricing?.isDefault ? (r.pricing.notice ?? null) : null, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), ...extra,
});

export const bmTemplateView = (r: Row) => ({
  id: r.id, bmId: r.bm_id, name: r.name, language: r.language, category: r.category, status: r.status, reason: r.reason ?? null, variables: r.variables ?? [],
  components: r.components, aiMediaId: r.ai_media_id ?? null, metaTemplateId: r.meta_template_id ?? null, origin: r.origin, submittedAt: iso(r.submitted_at), statusAt: iso(r.status_at), createdAt: iso(r.created_at),
});

/** Velocidade padrao de uma campanha de BM (mensagens/segundo); igual a BM_DEFAULT_PER_SECOND de bm-campaigns.service (nao importado: evita ciclo). */
const DEFAULT_PER_SECOND = 5;

export interface CampaignProgress {
  /** Mensagens que ainda vao sair ou sairam (exclui suprimidas e canceladas). */
  total: number; sent: number; delivered: number; read: number; failed: number; expired: number; queued: number; suppressed: number;
  sentPct: number;
  /** Minutos ate terminar de enviar (estimativa: ritmo por segundo + limite diario dos numeros; ignora o silencio). null = sem previsao (ver etaReason). */
  etaMinutes: number | null; etaAt: string | null; etaReason: "paused" | "scheduled" | "no_healthy_number" | null;
}

/** Progresso das campanhas da BM: enviados/total, entregues, lidos, falhas e ETA. */
export async function campaignProgress(tx: Tx, campaigns: Row[], numbers: ReturnType<typeof accountCapacityView>[], now: Date): Promise<Map<string, CampaignProgress>> {
  const out = new Map<string, CampaignProgress>();
  if (!campaigns.length) return out;
  const agg = await rows(tx, sql`
    select campaign_id,
           count(*) filter (where status not in ('suprimida','cancelada'))::int as total,
           count(*) filter (where status in ('despachada','enviada','entregue','lida'))::int as sent,
           count(*) filter (where delivered_at is not null or status in ('entregue','lida'))::int as delivered,
           count(*) filter (where read_at is not null or status = 'lida')::int as read,
           count(*) filter (where status in ('falhou','bloqueada'))::int as failed,
           count(*) filter (where status = 'expirada')::int as expired,
           count(*) filter (where status in ('na_fila','aguardando_janela'))::int as queued,
           count(*) filter (where status = 'suprimida')::int as suppressed
    from outbound_messages where campaign_id = any(${arr(campaigns.map((c) => c.id))}::uuid[]) group by 1`);
  for (const c of campaigns) {
    const a: Row = agg.find((x) => x.campaign_id === c.id) ?? { total: 0, sent: 0, delivered: 0, read: 0, failed: 0, expired: 0, queued: 0, suppressed: 0 };
    const mine = numbers.filter((n) => (c.bm_account_ids ?? []).includes(n.accountId) && n.healthy);
    const perDay = mine.reduce((s, n) => s + n.effectiveLimit, 0);
    const availableToday = mine.reduce((s, n) => s + n.remaining, 0);
    const mps = Math.max(c.max_per_second ?? DEFAULT_PER_SECOND, 1);
    let etaMinutes: number | null = null;
    let etaReason: CampaignProgress["etaReason"] = null;
    if (c.status === "pausada") etaReason = "paused";
    else if (c.status === "agendada") etaReason = "scheduled";
    else if (a.queued === 0) etaMinutes = 0;
    else if (!mine.length || perDay <= 0) etaReason = "no_healthy_number";
    else {
      const today = Math.min(a.queued, availableToday);
      const rest = a.queued - today;
      etaMinutes = Math.ceil(today / mps / 60) + (rest > 0 ? Math.ceil(rest / perDay) * 1440 : 0);
    }
    out.set(c.id, {
      total: a.total, sent: a.sent, delivered: a.delivered, read: a.read, failed: a.failed, expired: a.expired, queued: a.queued, suppressed: a.suppressed,
      sentPct: a.total ? Math.round((a.sent / a.total) * 1000) / 10 : 0,
      etaMinutes, etaAt: etaMinutes === null ? null : new Date(now.getTime() + etaMinutes * 60_000).toISOString(), etaReason,
    });
  }
  return out;
}

export interface BmAlert { level: "critical" | "warning" | "info"; code: string; message: string; accountId?: string; templateId?: string; campaignId?: string }

/** Capacidade de um numero nas ultimas 24h (janela da Meta). `used` = mensagens de campanha/regua despachadas por ele. */
export async function accountUsage(tx: Tx, accountIds: string[], now: Date): Promise<Map<string, number>> {
  const out = new Map<string, number>(accountIds.map((id) => [id, 0]));
  if (!accountIds.length) return out;
  const r = await rows(tx, sql`
    select account_id, count(*)::int as n from outbound_messages
    where account_id = any(${arr(accountIds)}::uuid[]) and dispatched_at > ${new Date(now.getTime() - 24 * 3_600_000)} and category <> 'service'
    group by 1`);
  for (const x of r) out.set(x.account_id, x.n);
  return out;
}

export function accountCapacityView(a: Row, used: number) {
  const limit = effectiveDailyLimit({ provider: a.provider, dailyLimit: a.daily_limit, messagingTier: a.messaging_tier ?? null });
  const healthy = isHealthyNumber({ status: a.status, quality: a.quality, enabled: a.enabled });
  return {
    accountId: a.id as string, label: a.label as string, phoneNumber: a.phone_number as string, enabled: !!a.enabled, status: a.status as string, quality: a.quality as string,
    messagingTier: (a.messaging_tier ?? null) as string | null, tierLimit: tierDailyLimit(a.messaging_tier ?? null), dailyLimit: a.daily_limit as number,
    effectiveLimit: limit, sentToday: used, remaining: Math.max(0, limit - used), healthy, lastError: (a.last_error ?? null) as string | null,
  };
}

/**
 * BM de disparo: Business Manager / WhatsApp Business Account do PROPRIO dono.
 * Conectar (valida token e importa numeros), modelos da Meta, tabela de precos e painel. O gateway fala com a Graph API
 * (comandos bm.* na fila wa-control); o resultado volta como evento (ver bm-events.ts).
 */
@Injectable()
export class BmService {
  constructor(
    private readonly db: DbService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly brands: BrandsService,
    private readonly bus: WaBusService,
    private readonly wa: WaService,
  ) {}

  async loadBm(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("BM");
    const r = await one(tx, sql`select * from wa_business_accounts where id = ${id} and removed_at is null`);
    if (!r || !allowedBrand(user, r.brand_id)) throw notFound("BM");
    return r;
  }

  private syncCommand(r: Row) {
    return { type: "bm.sync" as const, tenantId: r.tenant_id as string, brandId: r.brand_id as string, bmId: r.id as string, wabaId: r.waba_id as string, accessTokenEnc: r.access_token_enc as string, apiVersion: r.api_version as string, simulated: !!r.simulated };
  }

  list(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`
        select b.*, (select count(*)::int from wa_accounts a where a.bm_id = b.id and a.removed_at is null) as numbers,
               (select count(*)::int from wa_bm_templates t where t.bm_id = b.id) as templates
        from wa_business_accounts b where b.brand_id = ${brandId} and b.removed_at is null order by b.created_at`);
      return r.map((x) => bmView(x, { numbers: x.numbers, templates: x.templates }));
    });
  }

  get(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => bmView(await this.loadBm(tx, user, id)));
  }

  /** Conectar BM: guarda o token criptografado e manda o gateway validar e listar os numeros (os numeros viram contas quando o evento volta). */
  async connect(user: SessionUser, brandId: string, b: z.infer<typeof bmConnectSchema>, ip?: string) {
    const simulated = b.simulated === true;
    if (!simulated && !b.accessToken) throw badRequest("informe o token de usuario do sistema da BM");
    const { cmd, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brands.getBrand(tx, brandId, user);
      await this.wa.assertProviderAllowed(user.tenantId, brand as any, simulated ? "simulated" : "cloud");
      let r: Row | undefined;
      try {
        r = await one(tx, sql`
          insert into wa_business_accounts (tenant_id, brand_id, name, waba_id, access_token_enc, api_version, simulated, created_by, pricing)
          values (${user.tenantId}, ${brandId}, ${b.name}, ${b.wabaId}, ${this.crypto.encrypt(b.accessToken ?? "simulado")}, ${b.apiVersion ?? "v23.0"}, ${simulated}, ${user.id},
                  ${JSON.stringify(defaultWaPricing())}::jsonb)
          returning *`);
      } catch (e) {
        if (String((e as Error).message + (e as { cause?: Error }).cause?.message).includes("wa_business_accounts_waba_uq")) throw new ApiException(HttpStatus.CONFLICT, "waba_in_use", "esta WABA ja esta conectada");
        throw e;
      }
      await this.audit.log(tx, user.tenantId, user, "wa.bm_connect", { type: "wa_bm", id: r!.id }, { brandId, wabaId: b.wabaId, simulated }, ip);
      return { cmd: this.syncCommand(r!), view: bmView(r!) };
    });
    await this.bus.control(cmd);
    return view;
  }

  async update(user: SessionUser, id: string, b: z.infer<typeof bmPatchSchema>, ip?: string) {
    const { cmd, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await this.loadBm(tx, user, id);
      if (b.accessToken && cur.simulated) throw badRequest("BM simulada nao usa token");
      const r = await one(tx, sql`
        update wa_business_accounts set name = ${b.name ?? cur.name}, access_token_enc = ${b.accessToken ? this.crypto.encrypt(b.accessToken) : cur.access_token_enc},
               status = ${b.accessToken ? "connecting" : cur.status}, updated_at = now() where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "wa.bm_update", { type: "wa_bm", id }, { fields: Object.keys(b).map((k) => (k === "accessToken" ? "accessToken(troca)" : k)) }, ip);
      return { cmd: b.accessToken ? this.syncCommand(r!) : null, view: bmView(r!) };
    });
    if (cmd) await this.bus.control(cmd);
    return view;
  }

  /** Botao "Re-sincronizar": valida o token de novo e atualiza numeros (qualidade/tier) e modelos. */
  async resync(user: SessionUser, id: string) {
    const cmd = await this.db.withTenant(user.tenantId, async (tx) => this.syncCommand(await this.loadBm(tx, user, id)));
    await this.bus.control(cmd);
    return { ok: true };
  }

  async remove(user: SessionUser, id: string, ip?: string) {
    const accountIds = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadBm(tx, user, id);
      const active = await one(tx, sql`select count(*)::int as n from campaigns where bm_id = ${id} and status in ('agendada','enviando','pausada')`);
      if ((active?.n ?? 0) > 0) throw new ApiException(HttpStatus.CONFLICT, "bm_has_active_campaigns", "cancele ou conclua as campanhas desta BM antes de remover");
      const accs = await rows(tx, sql`update wa_accounts set removed_at = now(), enabled = false, updated_at = now() where bm_id = ${id} and removed_at is null returning id`);
      await tx.execute(sql`update wa_business_accounts set removed_at = now(), updated_at = now() where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "wa.bm_remove", { type: "wa_bm", id }, { numbers: accs.length }, ip);
      return accs.map((a) => a.id as string);
    });
    for (const accountId of accountIds) await this.bus.control({ type: "account.remove", accountId });
  }

  async setPricing(user: SessionUser, id: string, b: z.infer<typeof bmPricingSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadBm(tx, user, id);
      const r = await one(tx, sql`update wa_business_accounts set pricing = ${JSON.stringify(b)}::jsonb, updated_at = now() where id = ${id} returning *`);
      // A estimativa antiga deixa de valer (campanhas ainda nao enviadas precisam estimar de novo).
      await tx.execute(sql`update campaigns set estimate = null, estimated_at = null where bm_id = ${id} and status in ('rascunho','agendada')`);
      await this.audit.log(tx, user.tenantId, user, "wa.bm_pricing", { type: "wa_bm", id }, { currency: b.currency }, ip);
      return bmView(r!);
    });
  }

  // ------------------------------------------------------------------ modelos

  listTemplates(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.loadBm(tx, user, id);
      return (await rows(tx, sql`select * from wa_bm_templates where bm_id = ${id} order by created_at desc, name`)).map(bmTemplateView);
    });
  }

  /** Cria o modelo no CRM e envia para aprovacao da Meta (nasce "pending"; aprovado/recusado chega por sync e webhook). */
  async createTemplate(user: SessionUser, id: string, b: z.infer<typeof bmTemplateCreateSchema>, ip?: string) {
    if (b.aiMediaId && b.header?.trim()) throw badRequest("imagem e cabeçalho de texto são mutuamente exclusivos");
    let built;
    try {
      built = buildBmTemplate({ body: b.body, header: b.header, footer: b.footer, examples: b.examples, buttons: b.buttons });
    } catch (e) {
      if (e instanceof BmTemplateError) throw badRequest(e.message);
      throw e;
    }
    const { cmd, view } = await this.db.withTenant(user.tenantId, async (tx) => {
      const bm = await this.loadBm(tx, user, id);
      if (bm.status === "error") throw new ApiException(HttpStatus.CONFLICT, "bm_error", "a BM esta com erro (token invalido?): re-sincronize antes de criar modelos");
      const media = b.aiMediaId ? await approvedMediaAsset(tx, user.tenantId, bm.brand_id, b.aiMediaId, "bm") : null;
      const components = media ? [{ type: "HEADER", format: "IMAGE" }, ...built.components] : built.components;
      const dup = await one(tx, sql`select status from wa_bm_templates where bm_id = ${id} and name = ${b.name} and language = ${b.language}`);
      if (dup && dup.status !== "rejected") throw new ApiException(HttpStatus.CONFLICT, "template_exists", "ja existe um modelo com este nome e idioma nesta BM");
      const r = await one(tx, sql`
        insert into wa_bm_templates (tenant_id, brand_id, bm_id, name, language, category, components, variables, url_button_var, ai_media_id, status, origin, submitted_by, submitted_at, status_at)
        values (${user.tenantId}, ${bm.brand_id}, ${id}, ${b.name}, ${b.language}, ${b.category}, ${JSON.stringify(components)}::jsonb, ${arr(built.variables)}::text[],
                ${built.urlButtonVar}, ${media?.id ?? null}, 'pending', 'crm', ${user.id}, now(), now())
        on conflict (bm_id, name, language) do update set category = excluded.category, components = excluded.components, variables = excluded.variables,
          url_button_var = excluded.url_button_var, ai_media_id = excluded.ai_media_id, status = 'pending', reason = null, submitted_by = excluded.submitted_by, submitted_at = now(), status_at = now(), updated_at = now()
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "wa.bm_template_create", { type: "wa_bm_template", id: r!.id }, { bmId: id, name: b.name, language: b.language, category: b.category, aiMediaId: media?.id ?? null }, ip);
      return {
          view: bmTemplateView(r!),
        cmd: {
          type: "bm.template.create" as const, tenantId: user.tenantId, brandId: bm.brand_id as string, bmId: id, wabaId: bm.waba_id as string, accessTokenEnc: bm.access_token_enc as string,
          apiVersion: bm.api_version as string, simulated: !!bm.simulated, templateId: r!.id as string, name: b.name, language: b.language, category: b.category, components,
          ...(media ? { mediaAsset: { assetId: media.id as string, pngBase64: (media.png as Buffer).toString("base64") } } : {}),
        },
      };
    });
    await this.bus.control(cmd);
    return view;
  }

  // ------------------------------------------------------------------ painel

  /** Painel da BM: numeros (qualidade, tier, enviados hoje / limite), status dos modelos, campanhas e alertas. */
  dashboard(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const bm = await this.loadBm(tx, user, id);
      const now = clockNow();
      const accs = await rows(tx, sql`select * from wa_accounts where bm_id = ${id} and removed_at is null order by created_at, id`);
      const used = await accountUsage(tx, accs.map((a) => a.id), now);
      const numbers = accs.map((a) => accountCapacityView(a, used.get(a.id) ?? 0));
      const templates = await rows(tx, sql`select * from wa_bm_templates where bm_id = ${id} order by name, language`);
      const campaigns = await rows(tx, sql`select id, name, status, pause_reason, paused_at, bm_account_ids, max_per_second, started_at from campaigns where bm_id = ${id} and status in ('agendada','enviando','pausada') order by created_at desc`);
      const progress = await campaignProgress(tx, campaigns, numbers, now);
      const brand = await one(tx, sql`select settings from brands where id = ${bm.brand_id}`);
      const alerts: BmAlert[] = [];
      if (bm.status === "error") alerts.push({ level: "critical", code: "bm_error", message: `BM com erro: ${bm.last_error ?? "token invalido ou sem permissao"}. Gere um novo token e re-sincronize.` });
      else if (bm.last_error) alerts.push({ level: "warning", code: "bm_note", message: String(bm.last_error) });
      if (automationOf(brand!.settings).paused) alerts.push({ level: "critical", code: "brand_paused", message: "Casa pausada (Pausar tudo): nenhum disparo sai até retomar." });
      for (const n of numbers) {
        const tag = n.phoneNumber;
        if (n.status === "banned") alerts.push({ level: "critical", code: "number_banned", message: `${tag}: conta banida pela Meta.`, accountId: n.accountId });
        else if (n.status === "restricted") alerts.push({ level: "critical", code: "number_restricted", message: `${tag}: conta restringida pela Meta; o disparo por ele está parado.`, accountId: n.accountId });
        else if (n.status !== "connected") alerts.push({ level: "warning", code: "number_offline", message: `${tag}: ${n.status}.`, accountId: n.accountId });
        if (n.quality === "RED") alerts.push({ level: "critical", code: "quality_red", message: `${tag}: qualidade VERMELHA. As campanhas que usam este número foram pausadas.`, accountId: n.accountId });
        else if (n.quality === "YELLOW") alerts.push({ level: "warning", code: "quality_yellow", message: `${tag}: qualidade AMARELA. Reduza a frequência e revise os modelos.`, accountId: n.accountId });
        if (n.healthy && n.effectiveLimit > 0 && n.sentToday / n.effectiveLimit >= 0.8) alerts.push({ level: "info", code: "near_limit", message: `${tag}: ${n.sentToday} de ${n.effectiveLimit} mensagens do limite diário usadas.`, accountId: n.accountId });
      }
      for (const t of templates) {
        if (t.status === "rejected") alerts.push({ level: "warning", code: "template_rejected", message: `Modelo ${t.name} (${t.language}) recusado${t.reason ? `: ${t.reason}` : ""}.`, templateId: t.id });
        else if (t.status === "paused" || t.status === "disabled") alerts.push({ level: "critical", code: `template_${t.status}`, message: `Modelo ${t.name} (${t.language}) ${t.status === "paused" ? "pausado" : "desativado"} pela Meta${t.reason ? `: ${t.reason}` : ""}.`, templateId: t.id });
        else if (t.status === "approved" && t.reason) alerts.push({ level: "warning", code: "template_flagged", message: `Modelo ${t.name} (${t.language}): ${t.reason}.`, templateId: t.id });
      }
      for (const c of campaigns) if (c.status === "pausada") alerts.push({ level: "critical", code: "campaign_paused", message: `Campanha "${c.name}" pausada: ${c.pause_reason ?? "sem motivo registrado"}. Resolva e retome manualmente.`, campaignId: c.id });
      const pricing = bm.pricing as { rates?: Record<string, unknown> };
      if ((pricing as { isDefault?: boolean })?.isDefault) alerts.push({ level: "info", code: "pricing_default", message: "Tabela de preços padrão da Meta (1/10/2026, em USD) preenchida automaticamente: confira a tabela oficial da Meta e ajuste os valores se necessário." });
      if (!pricing?.rates || !Object.keys(pricing.rates).length) alerts.push({ level: "info", code: "pricing_missing", message: "Tabela de preços não configurada: a estimativa de custo das campanhas fica incompleta e o disparo é bloqueado." });
      const order = { critical: 0, warning: 1, info: 2 } as const;
      alerts.sort((a, b) => order[a.level] - order[b.level]);
      const healthy = numbers.filter((n) => n.healthy);
      const count = (s: string) => templates.filter((t) => t.status === s).length;
      return {
        bm: bmView(bm),
        numbers,
        totals: { numbers: numbers.length, healthy: healthy.length, capacityToday: healthy.reduce((s, n) => s + n.effectiveLimit, 0), sentToday: numbers.reduce((s, n) => s + n.sentToday, 0), remainingToday: healthy.reduce((s, n) => s + n.remaining, 0) },
        templates: { pending: count("pending"), approved: count("approved"), rejected: count("rejected"), paused: count("paused"), disabled: count("disabled"), items: templates.map(bmTemplateView) },
        campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, pauseReason: c.pause_reason ?? null, pausedAt: iso(c.paused_at), numbers: (c.bm_account_ids ?? []).length, progress: progress.get(c.id)! })),
        alerts,
        generatedAt: now.toISOString(),
      };
    });
  }
}
