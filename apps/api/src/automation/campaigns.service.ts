import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Patch, Post, Query } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { TEMPERATURES, type PlayerFilters, type SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { ApiException, badRequest, iso, notFound, parseBody } from "../common/http.js";
import { SmsService } from "../channels/sms/sms.service.js";
import { campaignWhere } from "../forecast/audience.js";
import { captureCampaignForecast } from "../forecast/forecast-core.js";
import { estimateSms } from "../channels/sms/cost.js";
import { now as clockNow } from "../common/clock.js";
import { buildWhere } from "../players/players.service.js";
import { OutboundService } from "./outbound.service.js";
import { ChannelsService } from "../channels/channels.service.js";
import { campaignMultiChannelFields, refineChannels } from "./journey-def.js";
import { smartSchema } from "./smart.js";
import { CostService } from "../whatsapp/cost.service.js";
import { BM_DEFAULT_PER_SECOND, BM_MESSAGE_TTL_MINUTES, BmCampaignsService, campaignBmSchema, priceFor } from "./bm-campaigns.service.js";
import { bmTemplateView } from "../whatsapp/bm.service.js";
import { pickVariant } from "../uplift/stats.js";
import { loadUpliftSettings } from "../uplift/holdout.js";
import { tenantSettings } from "../common/tenant-settings.js";

const UUID = /^[0-9a-f-]{36}$/i;

export const campaignFiltersSchema = z.object({
  temperature: z.array(z.enum(TEMPERATURES)).max(10).optional(),
  source: z.enum(["influencer", "ad", "organic", "unknown"]).optional(),
  influencerId: z.string().max(128).optional(),
  assigneeId: z.string().uuid().optional(),
  country: z.string().length(2).optional(),
  minDeposited: z.string().regex(/^\d+(\.\d+)?$/).optional(),
  registeredFrom: z.string().datetime({ offset: true }).optional(),
  registeredTo: z.string().datetime({ offset: true }).optional(),
  tags: z.array(z.string().max(64)).max(20).optional(),
  /** Extras de campanha. */
  minDeposits: z.number().int().min(0).max(100_000).optional(),
  maxDeposits: z.number().int().min(0).max(100_000).optional(),
  daysSinceLastDepositMin: z.number().min(0).max(3650).optional(),
  daysSinceLastDepositMax: z.number().min(0).max(3650).optional(),
}).strict();

/** Texto dos canais gratis (e-mail, Web Push, pop-up) quando a campanha usa um modelo de BM no WhatsApp. */
const channelBodySchema = z.record(z.string().min(2).max(10), z.string().max(4000)).optional();

const messageSchema = z.object({
  body: z.record(z.string().min(2).max(10), z.string().max(4000)).refine((b) => Object.values(b).some((t) => t.trim()), "mensagem vazia"),
  bonusId: z.string().uuid().nullable().optional(),
  linkUrl: z.string().url().max(2000).nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
  aiDraftId: z.string().uuid().nullable().optional(),
  aiMediaId: z.string().uuid().nullable().optional(),
  ...campaignMultiChannelFields,
  channelBody: channelBodySchema,
}).superRefine(refineChannels);

/** Campanha por BM: o texto vem do modelo aprovado; so bonus e link opcionais (e o texto dos canais gratis, se houver). */
const bmMessageSchema = z.object({ bonusId: z.string().uuid().nullable().optional(), linkUrl: z.string().url().max(2000).nullable().optional(), ...campaignMultiChannelFields, channelBody: channelBodySchema }).superRefine(refineChannels);

const createBase = z.object({
  smart: smartSchema.default({}),
  name: z.string().trim().min(1).max(120),
  filters: campaignFiltersSchema.default({}),
  message: messageSchema.or(bmMessageSchema),
  /** BM de disparo: BM + numeros + modelo + ritmo. Sem isso, a campanha usa os numeros da casa como antes. */
  bm: campaignBmSchema.optional(),
  /** % do publico que NAO recebe (grupo de controle) para medir o efeito real. */
  controlPct: z.number().int().min(0).max(50).default(10),
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
});
const createSchema = createBase.superRefine((v, ctx) => {
  if (!v.bm && !("body" in v.message)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message", "body"], message: "mensagem vazia" });
});
const patchSchema = z.object({
  name: z.string().trim().min(1).max(120), filters: campaignFiltersSchema, message: messageSchema.or(bmMessageSchema), bm: campaignBmSchema, smart: smartSchema,
  controlPct: z.number().int().min(0).max(50), scheduledFor: z.string().datetime({ offset: true }).nullable(),
}).partial();
const resumeSchema = z.object({ dropAccountIds: z.array(z.string().uuid()).max(50).default([]) });

const view = (r: Row) => ({
  id: r.id, brandId: r.brand_id, name: r.name, status: r.status, filters: r.filters, message: r.message, controlPct: r.control_pct,
  scheduledFor: iso(r.scheduled_for), startedAt: iso(r.started_at), completedAt: iso(r.completed_at), createdBy: r.created_by, createdAt: iso(r.created_at),
  bm: r.bm_id ? { bmId: r.bm_id, accountIds: r.bm_account_ids ?? [], templateId: r.bm_template_id, maxPerSecond: r.max_per_second ?? BM_DEFAULT_PER_SECOND } : null,
  smart: r.smart ?? {}, pauseReason: r.pause_reason ?? null, pausedAt: iso(r.paused_at), estimate: r.estimate ?? null, estimatedAt: iso(r.estimated_at),
});

function systemUser(tenantId: string): SessionUser {
  return { id: "00000000-0000-0000-0000-000000000000", tenantId, name: "sistema", email: "", role: "owner", permissions: ROLE_PERMISSIONS.owner as SessionUser["permissions"], locale: "pt-BR", brandIds: "all", baseCurrency: "USD" };
}

/**
 * Campanhas manuais: publico por filtros, grupo de controle deterministico (hash campanha+jogador), mensagens com as mesmas
 * supressoes da regua, e relatorio campanha -> dinheiro (teste x controle, depositos na janela, receita incremental).
 */
@Injectable()
export class CampaignsService {
  private readonly log = new Logger("Campaigns");

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService, private readonly outbound: OutboundService, private readonly bmc: BmCampaignsService, private readonly costs: CostService, private readonly channels: ChannelsService, private readonly sms: SmsService) {}

  private where(user: SessionUser, brandId: string, f: z.infer<typeof campaignFiltersSchema>, extra: SQL[] = []): SQL {
    return campaignWhere(user, brandId, f, extra);
  }

  /** A campanha pode gastar com SMS (canal na lista e sem "somente gratis")? Exige estimativa de custo em dia, como a BM. */
  private smsPaid(msg: Record<string, any> | null | undefined): boolean {
    return !!msg?.channels?.includes("sms") && !msg.freeOnly;
  }

  /** Teto do custo de SMS: elegiveis (opt-in de SMS, celular, sem opt-out/lista) por pais x segmentos x preco da tabela do dono. */
  private async smsEstimate(tx: Tx, user: SessionUser, c: Row) {
    const msg = c.message as Record<string, any>;
    const eligible = await rows(tx, sql`
      select p.country, count(*)::int as n from players p ${this.where(user, c.brand_id, c.filters, [
        sql`abs(hashtext(${c.id}::text || p.id::text)) % 100 >= ${c.control_pct}`, sql`p.phone_hash is not null`, sql`coalesce((p.marketing_consent->>'sms')::boolean, false)`,
        sql`not p.self_excluded`, sql`not (coalesce(p.rg_hold_until > now(), false) or p.rg_level >= 3)`,
        sql`not exists (select 1 from sms_blocklist b where b.brand_id = p.brand_id and b.phone_hash = p.phone_hash)`,
        sql`not exists (select 1 from channel_opt_outs o where o.player_id = p.id and o.channel = 'sms')`,
      ])} group by 1 order by 2 desc`);
    return { ...estimateSms({ texts: (msg.channelBody ?? msg.body ?? {}) as Record<string, string>, recipients: eligible.map((e) => ({ country: e.country ?? null, n: e.n as number })), rates: await this.sms.rates(tx, c.brand_id) }), generatedAt: clockNow().toISOString() };
  }

  private async load(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("campanha");
    const c = await one(tx, sql`select * from campaigns where id = ${id}`);
    if (!c) throw notFound("campanha");
    await this.brands.getBrand(tx, c.brand_id, user);
    return c;
  }

  /** Multicanal: sem texto para os canais gratis, WhatsApp ausente numa campanha de BM e "so gratis" com BM nao fazem sentido. */
  private async assertChannels(tx: Tx, brandId: string, m: Record<string, any>, hasBm: boolean) {
    if (!m.channels?.length) return;
    if (hasBm && !m.channels.includes("whatsapp")) throw badRequest("campanha de BM precisa do canal whatsapp na lista de canais");
    if (hasBm && m.freeOnly) throw badRequest("\"somente canais gratis\" nao combina com BM de disparo (paga)");
    if (m.channels.some((c: string) => c !== "whatsapp") && !Object.values((hasBm ? m.channelBody : m.channelBody ?? m.body) ?? {}).some((t) => String(t).trim()) && !m.emailTemplateId) {
      throw badRequest(hasBm ? "informe channelBody: o texto dos canais gratis (o WhatsApp usa o modelo da BM)" : "mensagem vazia");
    }
    if (m.emailTemplateId) await this.channels.assertTemplate(tx, brandId, m.emailTemplateId);
  }

  private async assertAiContent(tx: Tx, brandId: string, message: Record<string, any>, hasBm: boolean) {
    if (message.aiDraftId) {
      const draft = await one(tx, sql`
        select channel, variants from ai_campaign_drafts
        where id = ${message.aiDraftId} and brand_id = ${brandId} and status = 'approved'`);
      if (!draft || hasBm || message.templateId || message.emailTemplateId || message.channelBody
        || message.channels?.length !== 1 || message.channels[0] !== draft.channel) {
        throw new ApiException(409, "ai_draft_approval_required", "selecione o rascunho de IA aprovado e o canal correspondente");
      }
      const variants = Object.entries(draft.variants as Record<string, { text: string; subject?: string }>);
      const expected = Object.fromEntries(variants.map(([locale, data]) => [locale, data.text]));
      const subjects = Object.fromEntries(variants.filter(([, data]) => data.subject).map(([locale, data]) => [locale, data.subject]));
      const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
        Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value);
      if (!same(expected, message.body ?? {}) || !same(subjects, message.subject ?? {})) {
        throw new ApiException(409, "ai_draft_approval_required", "as variantes precisam corresponder ao conteúdo aprovado");
      }
    }
    const imageChannels = message.channels?.filter((channel: string) => channel === "email" || channel === "popup") ?? [];
    if (message.aiMediaId && (!imageChannels.length
      || !await one(tx, sql`select id from ai_media_assets where id = ${message.aiMediaId} and brand_id = ${brandId}
        and status = 'approved' and channels @> ${arr(imageChannels)}::text[]`))) {
      throw badRequest("selecione uma imagem aprovada desta casa e o canal e-mail ou pop-up");
    }
  }

  private async assertRefs(tx: Tx, brandId: string, m: z.infer<typeof messageSchema>) {
    if (m.bonusId && !(await one(tx, sql`select 1 from bonus_catalog where id = ${m.bonusId} and brand_id = ${brandId} and active`))) throw badRequest("bonus invalido ou inativo");
    if (m.templateId && !(await one(tx, sql`select 1 from message_templates where id = ${m.templateId} and brand_id = ${brandId} and active`))) throw badRequest("modelo invalido");
  }

  list(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      return (await rows(tx, sql`select * from campaigns where brand_id = ${brandId} order by created_at desc limit 200`)).map(view);
    });
  }

  get(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => view(await this.load(tx, user, id)));
  }

  create(user: SessionUser, brandId: string, b: z.infer<typeof createSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const refs = b.bm ? await this.bmc.resolveRefs(tx, brandId, b.bm) : null;
      // Campanha por BM: o corpo vem do modelo aprovado (a mensagem so carrega bonus/link).
      const message = refs ? { ...b.message, body: refs.body, templateId: null } : (b.message as z.infer<typeof messageSchema>);
      if (!refs) await this.assertRefs(tx, brandId, message as z.infer<typeof messageSchema>);
      await this.assertChannels(tx, brandId, message, !!refs);
      await this.assertAiContent(tx, brandId, message, !!refs);
      const r = await one(tx, sql`
        insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct, scheduled_for, created_by, bm_id, bm_account_ids, bm_template_id, max_per_second, smart)
        values (${user.tenantId}, ${brandId}, ${b.name}, 'rascunho', ${JSON.stringify(b.filters)}::jsonb, ${JSON.stringify(message)}::jsonb,
                ${Math.max(b.controlPct, (await loadUpliftSettings(tx, user.tenantId)).minControlPct)}, ${b.scheduledFor ?? null}, ${user.id}, ${b.bm?.bmId ?? null}, ${arr(b.bm?.accountIds ?? [])}::uuid[], ${b.bm?.templateId ?? null}, ${b.bm?.maxPerSecond ?? null}, ${JSON.stringify(b.smart ?? {})}::jsonb)
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "campaign.create", { type: "campaign", id: r!.id }, { brandId, name: b.name });
      return view(r!);
    });
  }

  update(user: SessionUser, id: string, b: z.infer<typeof patchSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (c.status !== "rascunho" && c.status !== "agendada") throw badRequest("campanha ja enviada nao pode ser editada");
      if (b.bm && !c.bm_id) throw badRequest("campanha criada sem BM nao pode virar campanha de BM (crie outra)");
      if (c.bm_id && b.message && "body" in b.message) throw badRequest("campanha de BM usa o texto do modelo");
      const bmNow = c.bm_id ? (b.bm ?? { bmId: c.bm_id, accountIds: c.bm_account_ids, templateId: c.bm_template_id, maxPerSecond: c.max_per_second ?? BM_DEFAULT_PER_SECOND }) : null;
      const refs = bmNow ? await this.bmc.resolveRefs(tx, c.brand_id, bmNow) : null;
      if (!refs && b.message) await this.assertRefs(tx, c.brand_id, b.message as z.infer<typeof messageSchema>);
      const message = refs ? { ...(c.message ?? {}), ...(b.message ?? {}), body: refs.body, templateId: null } : (b.message ?? c.message);
      await this.assertChannels(tx, c.brand_id, message, !!refs);
      if (c.message?.aiDraftId && !message.aiDraftId) throw badRequest("a campanha vinculada deve manter seu rascunho de IA aprovado");
      await this.assertAiContent(tx, c.brand_id, message, !!refs);
      // Mudou publico, modelo, numeros ou ritmo: a estimativa de custo antiga deixa de valer.
      const r = await one(tx, sql`
        update campaigns set name = ${b.name ?? c.name}, filters = ${JSON.stringify(b.filters ?? c.filters)}::jsonb,
               message = ${JSON.stringify(message)}::jsonb, control_pct = ${b.controlPct === undefined ? c.control_pct : Math.max(b.controlPct, (await loadUpliftSettings(tx, user.tenantId)).minControlPct)},
               scheduled_for = ${b.scheduledFor !== undefined ? b.scheduledFor : c.scheduled_for},
               bm_account_ids = ${arr(bmNow?.accountIds ?? [])}::uuid[], bm_template_id = ${bmNow?.templateId ?? null}, max_per_second = ${bmNow?.maxPerSecond ?? null},
               smart = ${JSON.stringify(b.smart ?? c.smart ?? {})}::jsonb, estimate = null, estimated_at = null
        where id = ${id} returning *`);
      return view(r!);
    });
  }

  /** Previa: tamanho do publico, quantos ficam no controle e quantos ja se sabe que serao suprimidos (sem celular, sem consentimento, autoexcluido). */
  preview(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      const w = this.where(user, c.brand_id, c.filters);
      const msg = c.message as Record<string, any>;
      const channels = ((msg?.channels as string[] | undefined) ?? ["whatsapp"]).filter((ch) => !(msg?.freeOnly && ["whatsapp", "sms"].includes(ch)));
      const selected = channels.length ? channels : ["whatsapp"];
      const channel = selected.join(" → ");
      const contactFor = (ch: string) => ch === "email" ? sql`p.email_enc is not null`
        : ch === "webpush" ? sql`exists (select 1 from push_subscriptions ps where ps.player_id = p.id)`
        : ch === "popup" ? sql`exists (select 1 from player_site_presence sp where sp.player_id = p.id and sp.last_seen_at > now() - interval '30 days')`
        : ch === "sms" ? sql`p.phone_enc is not null`
        : sql`p.phone_hash is not null`;
      const availableFor = (ch: string) => {
        const contact = contactFor(ch);
        const optout = sql`not exists (select 1 from channel_opt_outs co where co.player_id = p.id and co.channel = ${ch})`;
        const consent = ch === "whatsapp" ? sql`p.marketing_consent->>'whatsapp' = 'true' and p.opted_out_at is null and not exists (select 1 from contact_opt_outs co where co.phone_hash = p.phone_hash and co.opted_out)`
          : ch === "email" ? sql`p.marketing_consent->>'email' = 'true'`
          : ch === "sms" ? sql`p.marketing_consent->>'sms' = 'true' and not exists (select 1 from sms_blocklist sb where sb.brand_id = p.brand_id and sb.phone_hash = p.phone_hash)`
          : sql`true`;
        return sql`(${contact} and ${optout} and ${consent})`;
      };
      const hasContact = sql`(${sql.join(selected.map(contactFor), sql` or `)})`;
      const hasConsent = sql`(${sql.join(selected.map(availableFor), sql` or `)})`;
      const brand = await one(tx, sql`select settings from brands where id = ${c.brand_id}`);
      const brandCap = (brand?.settings as any)?.whatsappPolicy?.dailyCapPerPerson as number | undefined;
      const dailyLimit = brandCap ?? (await tenantSettings(tx, user.tenantId)).messaging.dailyLimitPerPerson;
      const r = await one(tx, sql`
        with audience as (
          select p.id, p.self_excluded, p.rg_level, p.rg_hold_until, p.phone_hash,
                 abs(hashtext(${c.id}::text || p.id::text)) % 100 < ${c.control_pct} as control,
                 case
                   when p.self_excluded then 'autoexcluido'
                   when coalesce(p.rg_hold_until > now(), false) or coalesce(p.rg_level, 0) >= 3 then 'trava_de_risco'
                   when not ${hasContact} then 'canal_sem_contato'
                   when not ${hasConsent} then 'sem_consentimento'
                   when (select count(*) from outbound_messages om where om.category <> 'service' and om.status in ('na_fila','despachada','enviada','entregue','lida') and om.scheduled_for > now() - interval '24 hours' and (om.player_id = p.id or (p.phone_hash is not null and om.phone_hash = p.phone_hash)))
                      + (select count(*) from channel_messages cm where cm.player_id = p.id and cm.category <> 'service' and cm.status in ('na_fila','enviada','entregue') and cm.scheduled_for > now() - interval '24 hours') >= ${dailyLimit} then 'limite_de_frequencia'
                   else 'elegivel'
                 end as reason
          from players p ${w}
        )
        select count(*)::int as audience,
               count(*) filter (where control)::int as control,
               count(*) filter (where not control and reason = 'elegivel')::int as eligible,
               count(*) filter (where not control and reason = 'autoexcluido')::int as self_excluded,
               count(*) filter (where not control and reason = 'trava_de_risco')::int as risk_locked,
               count(*) filter (where not control and reason = 'canal_sem_contato')::int as no_contact,
               count(*) filter (where not control and reason = 'sem_consentimento')::int as no_consent,
               count(*) filter (where not control and reason = 'limite_de_frequencia')::int as frequency_capped
        from audience`);
      return {
        audience: r!.audience, control: r!.control, test: r!.audience - r!.control, eligible: r!.eligible, channel,
        blocked: { sem_consentimento: r!.no_consent, autoexcluido: r!.self_excluded, trava_de_risco: r!.risk_locked, canal_sem_contato: r!.no_contact, limite_de_frequencia: r!.frequency_capped },
      };
    });
  }

  /** Envia agora (ou agenda, se scheduledFor estiver no futuro). */
  async send(user: SessionUser, id: string): Promise<ReturnType<typeof view> & { recipients?: number; queued?: number; suppressed?: number }> {
    const c = await this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (c.status !== "rascunho" && c.status !== "agendada") throw badRequest("campanha ja enviada ou cancelada");
      await this.assertAiContent(tx, c.brand_id, c.message, !!c.bm_id);
      if (this.smsPaid(c.message)) {
        const sm = c.estimate?.sms;
        if (!sm || !c.estimated_at) throw new ApiException(409, "estimate_required", "calcule a estimativa de custo (inclui SMS) antes de disparar (POST campaigns/:id/estimate)");
        if ((sm.missingRates ?? []).length) throw new ApiException(409, "price_table_missing", `tabela de precos de SMS sem valor para: ${(sm.missingRates as string[]).join(", ")}`);
      }
      if (c.bm_id) await this.bmc.assertReadyToSend(tx, c);
      if (c.scheduled_for && new Date(c.scheduled_for).getTime() > clockNow().getTime()) {
        const r = await one(tx, sql`update campaigns set status = 'agendada' where id = ${id} returning *`);
        await this.audit.log(tx, user.tenantId, user, "campaign.schedule", { type: "campaign", id }, { at: iso(c.scheduled_for) });
        return { scheduled: r! };
      }
      await captureCampaignForecast(tx, user, c);
      await tx.execute(sql`update campaigns set status = 'enviando', started_at = ${clockNow()} where id = ${id}`);
      await this.audit.log(tx, user.tenantId, user, "campaign.send", { type: "campaign", id }, {});
      return { scheduled: null };
    });
    if (c.scheduled) return view(c.scheduled);
    const out = await this.execute(user, id);
    const r = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select * from campaigns where id = ${id}`));
    return { ...view(r!), ...out };
  }

  private async execute(user: SessionUser, id: string): Promise<{ recipients: number; queued: number; suppressed: number }> {
    const out = { recipients: 0, queued: 0, suppressed: 0 };
    // Motor 2: toda campanha tem controle (minimo da casa, padrao 2%), mesmo as criadas antes do ajuste.
    await this.db.withTenant(user.tenantId, async (tx) => {
      const min = (await loadUpliftSettings(tx, user.tenantId)).minControlPct;
      await tx.execute(sql`update campaigns set control_pct = ceil(${min}::numeric) where id = ${id} and control_pct < ${min}`);
    });
    const c = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select * from campaigns where id = ${id}`));
    const now = clockNow();
    const bm = c!.bm_id ? await this.db.withTenant(user.tenantId, (tx) => this.bmc.resolveRefs(tx, c!.brand_id, { bmId: c!.bm_id, accountIds: c!.bm_account_ids, templateId: c!.bm_template_id, maxPerSecond: c!.max_per_second ?? BM_DEFAULT_PER_SECOND })) : null;
    let last = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const n = await this.db.withTenant(user.tenantId, async (tx) => {
        const brand = await one(tx, sql`select settings from brands where id = ${c!.brand_id}`);
        const settings = brand!.settings as BrandSettingsExt;
        const list = await rows(tx, sql`
          select p.id, abs(hashtext(${id}::text || p.id::text)) % 100 < ${c!.control_pct} as control
          from players p ${this.where(user, c!.brand_id, c!.filters, [sql`p.id > ${last}::uuid`])} order by p.id limit 500`);
        for (const p of list) {
          const grp = p.control ? "controle" : "teste";
          const ins = await one(tx, sql`
            insert into campaign_recipients (tenant_id, campaign_id, player_id, grp) values (${user.tenantId}, ${id}, ${p.id}, ${grp})
            on conflict do nothing returning player_id`);
          out.recipients++;
          // Motor 2: o controle da campanha tambem entra na medicao de lucro incremental (mesmo braco "controle" das reguas).
          if (ins && grp === "controle") await tx.execute(sql`
            insert into automation_assignments (tenant_id, brand_id, automation_kind, automation_id, player_id, grp, assigned_on, temperature, country)
            select ${user.tenantId}, ${c!.brand_id}, 'campaign', ${id}, ${p.id}, 'controle', ${now}::date, temperature, coalesce(country, '') from players where id = ${p.id}
            on conflict do nothing`);
          if (!ins || grp === "controle") continue;
          // "So marketing com retorno esperado": mensagem paga a quem nao compensa e suprimida (registrada, com o custo evitado).
          let gate: Awaited<ReturnType<CostService["returnGate"]>> | null = null;
          if (c!.smart?.onlyExpectedReturn?.enabled) {
            const full = await one(tx, sql`select * from players where id = ${p.id}`);
            gate = await this.costs.returnGate(tx, {
              brandId: c!.brand_id, tenantId: user.tenantId, p: full!, smart: c!.smart, settings, now, category: bm ? bm.category : "marketing",
              bmTemplateId: bm?.template.id ?? null, templateCategory: bm?.template.category ?? null, pricing: bm?.bm.pricing ?? null,
            });
          }
          const msg = c!.message as Record<string, any>;
          // Motor 2: variantes de oferta da campanha (Thompson sampling): o jogador recebe a variante sorteada por hash estavel contra os pesos atuais.
          const vs = await rows(tx, sql`select id, bonus_id, weight::float8 as weight from offer_variants where campaign_id = ${id} and active order by id`);
          const vid = vs.length ? pickVariant(vs.map((v) => ({ id: v.id as string, weight: v.weight as number })), id, p.id) : null;
          const bonusId: string | null = (vid ? vs.find((v) => v.id === vid)!.bonus_id : msg.bonusId) ?? null;
          const wa = {
            ...(gate?.block ? { extraSuppression: "sem_retorno_esperado" as const } : {}),
            templateId: bm ? null : msg.templateId ?? null,
            // BM de disparo: a mensagem sai pelo ritmo da campanha (numero por capacidade, teto por segundo), nunca pelo despachante geral.
            ...(bm ? { body: bm.body, category: bm.category, paced: true, bmTemplateId: bm.template.id, expiresInMinutes: BM_MESSAGE_TTL_MINUTES } : {}),
          };
          const m = msg.channels?.length
            ? await this.channels.queueMulti(tx, {
                tenantId: user.tenantId, brandId: c!.brand_id, settings, playerId: p.id, channels: msg.channels, freeOnly: msg.freeOnly,
                body: (bm ? msg.channelBody : msg.channelBody ?? msg.body) ?? {}, subject: msg.subject, emailTemplateId: msg.emailTemplateId ?? null,
                bonusId, linkUrl: msg.linkUrl ?? null, sourceType: "campaign", sourceId: id, campaignId: id, aiMediaId: msg.aiMediaId ?? null,
                category: bm ? bm.category : "marketing", deferrable: true, now, wa,
              })
            : await this.outbound.queueMessage(tx, {
                tenantId: user.tenantId, brandId: c!.brand_id, settings, playerId: p.id, body: msg.body, bonusId,
                linkUrl: msg.linkUrl ?? null, sourceType: "campaign", sourceId: id, campaignId: id, category: bm ? bm.category : "marketing", deferrable: true, now, ...wa,
                templateId: wa.templateId,
              });
          await tx.execute(sql`update campaign_recipients set message_id = ${m.messageId} where campaign_id = ${id} and player_id = ${p.id}`);
          if (gate?.block && m.reason === "sem_retorno_esperado" && !("channel" in m && m.channel !== "whatsapp")) await this.costs.recordSkipped(tx, { tenantId: user.tenantId, brandId: c!.brand_id, campaignId: id, messageId: m.messageId, country: null, gate });
          if (m.status === "na_fila") out.queued++;
          else out.suppressed++;
        }
        if (list.length) last = list[list.length - 1]!.id;
        return list.length;
      });
      if (n < 500) break;
    }
    if (out.queued) await this.channels.dispatchDue(user.tenantId).catch((e) => this.log.warn(`campanha ${id}: canais gratis: ${(e as Error).message}`));
    if (bm) {
      // Campanha de BM continua "enviando" ate o ritmo despachar tudo (ou pausar/cancelar).
      await this.bmc.tickCampaign(user.tenantId, id, now).catch((e) => this.log.warn(`campanha ${id}: ${(e as Error).message}`));
      return out;
    }
    await this.db.withTenant(user.tenantId, (tx) => tx.execute(sql`update campaigns set status = 'concluida', completed_at = ${clockNow()} where id = ${id}`));
    if (out.queued) await this.outbound.dispatchDue(user.tenantId).catch(() => undefined);
    return out;
  }

  /**
   * Estimativa de custo (campanha de BM): destinatarios do grupo de teste que ainda podem receber (com opt-in, sem autoexclusao
   * nem trava de risco), por pais, vezes a tabela de precos do dono. E um TETO: limite por pessoa, silencio e menor de idade
   * suprimem mais na hora do envio. Guarda o resultado na campanha (o disparo exige uma estimativa em dia).
   */
  estimate(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (!c.bm_id && !this.smsPaid(c.message)) throw badRequest("a estimativa de custo e para campanhas de BM ou com o canal SMS");
      if (c.status !== "rascunho" && c.status !== "agendada") throw badRequest("campanha ja iniciada");
      if (!c.bm_id) {
        const sms = await this.smsEstimate(tx, user, c);
        const est = { kind: "sms", sms, generatedAt: sms.generatedAt };
        const r = await one(tx, sql`update campaigns set estimate = ${JSON.stringify(est)}::jsonb, estimated_at = ${clockNow()} where id = ${id} returning *`);
        await this.audit.log(tx, user.tenantId, user, "campaign.estimate", { type: "campaign", id }, { channel: "sms", billable: sms.billable, totals: sms.totals, missing: sms.missingRates.length });
        return { ...est, campaign: view(r!), template: null };
      }
      const refs = await this.bmc.resolveRefs(tx, c.brand_id, { bmId: c.bm_id, accountIds: c.bm_account_ids, templateId: c.bm_template_id, maxPerSecond: c.max_per_second ?? BM_DEFAULT_PER_SECOND });
      const base = this.where(user, c.brand_id, c.filters);
      const total = await one(tx, sql`
        select count(*)::int as audience, count(*) filter (where abs(hashtext(${c.id}::text || p.id::text)) % 100 < ${c.control_pct})::int as control from players p ${base}`);
      const eligible = await rows(tx, sql`
        select p.country, count(*)::int as n from players p ${this.where(user, c.brand_id, c.filters, [
          sql`abs(hashtext(${c.id}::text || p.id::text)) % 100 >= ${c.control_pct}`, sql`p.phone_hash is not null`,
          sql`coalesce((p.marketing_consent->>'whatsapp')::boolean, false)`, sql`p.opted_out_at is null`, sql`not p.self_excluded`, sql`not (coalesce(p.rg_hold_until > now(), false) or p.rg_level >= 3)`,
        ])} group by 1 order by 2 desc`);
      const pricing = refs.bm.pricing as { currency?: string; rates?: Record<string, unknown> };
      const byCountry = eligible.map((e) => {
        const rate = priceFor(pricing, refs.category, e.country);
        return { country: e.country ?? "*", recipients: e.n as number, rate, cost: rate === null ? null : Math.round(rate * e.n * 100) / 100 };
      });
      const missingRates = byCountry.filter((x) => x.rate === null).map((x) => x.country);
      const billable = byCountry.reduce((s, x) => s + x.recipients, 0);
      const costTotal = Math.round(byCountry.reduce((s, x) => s + (x.cost ?? 0), 0) * 100) / 100;
      const caps = await this.bmc.capacity(tx, refs.accounts, clockNow());
      const healthy = caps.filter((x) => x.healthy);
      const dailyCapacity = healthy.reduce((s, x) => s + x.remaining, 0);
      const perDay = healthy.reduce((s, x) => s + x.effectiveLimit, 0);
      const mps = c.max_per_second ?? BM_DEFAULT_PER_SECOND;
      const est = {
        category: refs.category, currency: pricing.currency ?? null, upperBound: true,
        audience: total!.audience, control: total!.control, test: total!.audience - total!.control, billable,
        byCountry, total: costTotal, missingRates,
        capacity: {
          numbers: caps, healthyNumbers: healthy.length, availableToday: dailyCapacity, perDay, maxPerSecond: mps,
          daysNeeded: perDay > 0 ? Math.max(1, Math.ceil(billable / perDay)) : null, minutesAtCeiling: Math.ceil(billable / mps / 60),
        },
        generatedAt: clockNow().toISOString(),
        ...(this.smsPaid(c.message) ? { sms: await this.smsEstimate(tx, user, c) } : {}),
      };
      const r = await one(tx, sql`update campaigns set estimate = ${JSON.stringify(est)}::jsonb, estimated_at = ${clockNow()} where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "campaign.estimate", { type: "campaign", id }, { billable, total: costTotal, missing: missingRates.length });
      return { ...est, campaign: view(r!), template: bmTemplateView(refs.template) };
    });
  }

  /** Custo da campanha: estimado, esperado, real (webhook), mensagens gratis e economia. */
  costReport(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => this.costs.campaignReport(tx, await this.load(tx, user, id)));
  }

  pause(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (!c.bm_id) throw badRequest("so campanhas de BM podem ser pausadas");
      await this.bmc.pause(tx, user, c);
      return view((await one(tx, sql`select * from campaigns where id = ${id}`))!);
    });
  }

  async resume(user: SessionUser, id: string, dropAccountIds: string[]) {
    const out = await this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (!c.bm_id) throw badRequest("so campanhas de BM podem ser retomadas");
      await this.bmc.resume(tx, user, c, dropAccountIds);
      return view((await one(tx, sql`select * from campaigns where id = ${id}`))!);
    });
    await this.bmc.tickCampaign(user.tenantId, id).catch((e) => this.log.warn(`campanha ${id}: ${(e as Error).message}`));
    return out;
  }

  /** Campanhas agendadas que chegaram na hora (agendador a cada minuto). */
  async runScheduled(now: Date = clockNow()): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      const due = await this.db.withTenant(t.id, (tx) =>
        rows(tx, sql`update campaigns set status = 'enviando', started_at = ${now} where status = 'agendada' and scheduled_for <= ${now} returning id`));
      for (const c of due) {
        await this.execute(systemUser(t.id), c.id).catch((e) => this.log.warn(`campanha ${c.id}: ${e.message}`));
        n++;
      }
    }
    return n;
  }

  async cancel(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (c.status === "cancelada") return view(c);
      await tx.execute(sql`update outbound_messages set status = 'cancelada' where campaign_id = ${id} and status = 'na_fila'`);
      await this.channels.cancelCampaign(tx, id);
      const r = await one(tx, sql`update campaigns set status = 'cancelada', completed_at = coalesce(completed_at, ${clockNow()}) where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "campaign.cancel", { type: "campaign", id }, {});
      return view(r!);
    });
  }

  /**
   * Campanha -> dinheiro. Teste x controle na janela (padrao 7 dias apos o envio), contando TODO o grupo de teste
   * (inclusive suprimidos: intencao de tratar, sem inflar o resultado). Receita incremental = (por jogador teste - por jogador controle) x jogadores teste.
   */
  report(user: SessionUser, id: string, days = 7) {
    const windowDays = Math.min(Math.max(days, 1), 90);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      const start = c.started_at ? new Date(c.started_at) : null;
      const groups = await rows(tx, sql`
        select r.grp, count(*)::int as players,
               count(distinct t.player_id)::int as depositors,
               coalesce(sum(t.amount_base), 0)::text as deposited,
               count(t.id)::int as deposits
        from campaign_recipients r
        left join transactions t on t.player_id = r.player_id and t.kind = 'deposit' and t.status = 'confirmado'
          and ${start ? sql`t.occurred_at > ${start} and t.occurred_at <= ${new Date(start.getTime() + windowDays * 86_400_000)}` : sql`false`}
        where r.campaign_id = ${id} group by r.grp`);
      // players conta linhas do join; refaz o total por grupo sem o join
      const sizes = await rows(tx, sql`select grp, count(*)::int as n from campaign_recipients where campaign_id = ${id} group by grp`);
      const g = (name: string) => {
        const x = groups.find((r) => r.grp === name);
        const n = sizes.find((r) => r.grp === name)?.n ?? 0;
        const dep = Number(x?.deposited ?? 0);
        return {
          players: n, depositors: x?.depositors ?? 0, deposits: x?.deposits ?? 0, depositedBase: dep.toFixed(2),
          conversionPct: n ? Math.round(((x?.depositors ?? 0) / n) * 1000) / 10 : null,
          perPlayerBase: n ? (dep / n).toFixed(2) : null,
        };
      };
      const test = g("teste");
      const control = g("controle");
      const msgs = await rows(tx, sql`
        select status, suppression_reason, count(*)::int as n,
               count(*) filter (where delivered_at is not null)::int as delivered,
               count(*) filter (where read_at is not null)::int as read,
               count(*) filter (where replied_at is not null)::int as replied
        from outbound_messages where campaign_id = ${id} group by 1, 2`);
      const byStatus: Record<string, number> = {};
      const suppressed: Record<string, number> = {};
      let delivered = 0, read = 0, replied = 0;
      for (const m of msgs) {
        byStatus[m.status] = (byStatus[m.status] ?? 0) + m.n;
        if (m.status === "suprimida" && m.suppression_reason) suppressed[m.suppression_reason] = (suppressed[m.suppression_reason] ?? 0) + m.n;
        delivered += m.delivered; read += m.read; replied += m.replied;
      }
      const clicks = await one(tx, sql`
        select coalesce(sum(clicks), 0)::int as clicks, count(*) filter (where clicks > 0)::int as clickers from tracked_links where campaign_id = ${id}`);
      const uplift = test.conversionPct !== null && control.conversionPct !== null && control.players > 0 ? Math.round((test.conversionPct - control.conversionPct) * 10) / 10 : null;
      const incremental = test.perPlayerBase !== null && control.perPlayerBase !== null && control.players > 0
        ? ((Number(test.perPlayerBase) - Number(control.perPlayerBase)) * test.players).toFixed(2) : null;
      return {
        campaignId: id, status: c.status, startedAt: iso(c.started_at), windowDays, controlPct: c.control_pct,
        test, control, upliftPp: uplift, incrementalDepositedBase: incremental,
        messages: { byStatus, suppressed, delivered, read, replied },
        links: { clicks: clicks?.clicks ?? 0, uniqueClickers: clicks?.clickers ?? 0 },
        channels: (await this.channels.report(tx, { campaignId: id }, windowDays)).channels,
      };
    });
  }
}

@Controller()
export class CampaignsController {
  constructor(private readonly c: CampaignsService) {}

  @Get("brands/:brandId/campaigns")
  @RequirePermission("players.read")
  list(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.c.list(u, brandId);
  }

  @Post("brands/:brandId/campaigns")
  @RequirePermission("settings.manage")
  create(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.c.create(u, brandId, parseBody(createSchema, body));
  }

  @Get("campaigns/:id")
  @RequirePermission("players.read")
  get(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.get(u, id);
  }

  @Patch("campaigns/:id")
  @RequirePermission("settings.manage")
  update(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.c.update(u, id, parseBody(patchSchema, body));
  }

  @Post("campaigns/:id/preview")
  @HttpCode(200)
  @RequirePermission("players.read")
  preview(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.preview(u, id);
  }

  @Post("campaigns/:id/send")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  send(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.send(u, id);
  }

  /** Campanha de BM: estimativa de custo (tabela de precos do dono) e capacidade dos numeros. Obrigatoria antes de disparar. */
  @Post("campaigns/:id/estimate")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  estimate(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.estimate(u, id);
  }

  @Get("campaigns/:id/cost-report")
  @RequirePermission("players.read")
  costReport(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.costReport(u, id);
  }

  @Post("campaigns/:id/pause")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  pause(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.pause(u, id);
  }

  /** Retomar depois de pausa (manual ou automatica). Corpo opcional: { dropAccountIds } para retirar numeros com problema. */
  @Post("campaigns/:id/resume")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  resume(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.c.resume(u, id, parseBody(resumeSchema, body ?? {}).dropAccountIds);
  }

  @Post("campaigns/:id/cancel")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  cancel(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.c.cancel(u, id);
  }

  @Get("campaigns/:id/report")
  @RequirePermission("dashboard.read")
  report(@CurrentUser() u: SessionUser, @Param("id") id: string, @Query("days") days?: string) {
    return this.c.report(u, id, Number(days ?? 7) || 7);
  }
}
