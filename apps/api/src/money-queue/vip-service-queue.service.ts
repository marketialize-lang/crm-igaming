import { Body, Controller, Get, HttpCode, Injectable, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand, CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, badRequest, forbidden, notFound, parseBody } from "../common/http.js";
import { CryptoService } from "../common/crypto.service.js";
import { arr, DbService, one, rows } from "../db/db.service.js";
import { playerResponsibleBlock } from "../common/player-responsible-gaming.js";

const uuid = z.string().uuid();
const workSchema = z.object({ status: z.enum(["open", "in_progress", "resolved", "dismissed"]).optional(), owner: z.string().trim().max(120).nullable().optional(), resolution: z.string().trim().max(1000).nullable().optional() }).refine((x) => Object.keys(x).length > 0);
const ticketSchema = z.object({ brandId: uuid, playerId: uuid, title: z.string().trim().min(1).max(240) });
const offerSchema = z.object({
  channel: z.enum(["whatsapp", "email", "sms"]),
  text: z.string().trim().min(1).max(2000),
  title: z.string().trim().min(1).max(160),
});
const slaSchema = z.object({ ouro: z.number().int().min(1).max(720), diamante: z.number().int().min(1).max(720) });

@Injectable()
export class VipServiceQueueService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly crypto: CryptoService) {}

  private checkBrand(user: SessionUser, brandId: string) {
    if (!uuid.safeParse(brandId).success) throw badRequest("casa inválida");
    if (!allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
  }

  async syncPendingPayments(user: SessionUser, brandId?: string) {
    if (brandId) this.checkBrand(user, brandId);
    const scope = user.brandIds === "all" ? sql`` : sql`and p.brand_id = any(${arr(user.brandIds)}::uuid[])`;
    return this.db.withTenant(user.tenantId, (tx) => tx.execute(sql`
      insert into vip_service_work (tenant_id, brand_id, player_id, kind, transaction_id, title, created_at)
      select t.tenant_id, t.brand_id, t.player_id, 'payment', t.kind || ':' || t.transaction_id,
        case when t.kind = 'withdrawal' then 'Saque pendente' when t.kind = 'deposit' then 'Depósito pendente' else 'Chargeback' end,
        t.first_seen_at
      from transactions t join players p on p.id = t.player_id
      where (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null) ${scope}
        and ((t.kind = 'deposit' and t.status = 'iniciado') or (t.kind = 'withdrawal' and t.status in ('solicitado','pendente')) or (t.kind = 'chargeback' and t.status = 'registrado'))
      on conflict (tenant_id, brand_id, kind, transaction_id) do nothing`));
  }

  async list(user: SessionUser, brandId?: string, status = "open") {
    if (brandId) this.checkBrand(user, brandId);
    if (!["open", "in_progress", "resolved", "dismissed", "all"].includes(status)) throw badRequest("status inválido");
    const filter = brandId ? sql`and w.brand_id = ${brandId}` : sql``;
    const scope = user.brandIds === "all" ? sql`` : sql`and p.brand_id = any(${arr(user.brandIds)}::uuid[])`;
    const statusFilter = status === "all" ? sql`` : status === "open" ? sql`and w.status in ('open','in_progress')` : sql`and w.status = ${status}`;
    await this.syncPendingPayments(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      // Só materializa pendências operacionais. Não há ordenação, pontuação ou filtro por perda/receita.
      const result = await rows(tx, sql`
        select w.id, w.brand_id as "brandId", b.name as "brandName", w.player_id as "playerId", p.name as "playerName",
          p.value_tier as "valueTier", (p.early_whale_at is not null) as "earlyWhale", coalesce(p.self_excluded, false) as "selfExcluded",
          p.self_excluded_until,p.responsible_pause_active,p.responsible_pause_until,p.deposit_limit_active,p.risk_score,
          coalesce(p.rg_level, 0)::int as "rgLevel", p.rg_hold_until, w.kind, w.transaction_id as "transactionId", w.title, t.kind as "paymentKind",
          w.status, w.owner, w.resolution, w.created_at as "createdAt", w.updated_at as "updatedAt",
          coalesce(s.hours, 1) as "slaHours", w.created_at + make_interval(hours => coalesce(s.hours, 1)) as "dueAt",
          case when p.self_excluded or coalesce(p.self_excluded_until > now(), false) then 'self_excluded'
            when coalesce(p.rg_level, 0) >= 2 or coalesce(p.rg_hold_until > now(), false) or p.risk_score > 50 or p.responsible_pause_active or coalesce(p.responsible_pause_until > now(), false) or p.deposit_limit_active then 'responsible_gaming'
            when w.kind = 'payment' then 'payment_pending' else 'service_request' end as "accountSituation",
          (coalesce(p.marketing_consent->>'whatsapp','false') = 'true' and p.opted_out_at is null) as "whatsappConsent",
          (coalesce(p.marketing_consent->>'email','false') = 'true') as "emailConsent",
          (coalesce(p.marketing_consent->>'sms','false') = 'true' and p.opted_out_at is null) as "smsConsent",
          (p.self_excluded or coalesce(p.self_excluded_until > now(), false) or coalesce(p.rg_level,0) >= 2 or coalesce(p.rg_hold_until > now(), false)
            or p.risk_score > 50 or p.responsible_pause_active or coalesce(p.responsible_pause_until > now(), false) or p.deposit_limit_active) as "offerBlockedByResponsibleGaming",
          case when p.self_excluded or coalesce(p.self_excluded_until > now(), false) then 0
            when coalesce(p.rg_level,0) >= 2 or coalesce(p.rg_hold_until > now(), false) or p.risk_score > 50 or p.responsible_pause_active or coalesce(p.responsible_pause_until > now(), false) or p.deposit_limit_active then 1
            when w.kind = 'payment' then 2 else 3 end as priority
        from vip_service_work w join players p on p.id = w.player_id join brands b on b.id = w.brand_id
        left join transactions t on w.kind = 'payment' and (t.kind || ':' || t.transaction_id) = w.transaction_id and t.player_id = w.player_id and t.brand_id = w.brand_id
        left join vip_service_sla s on s.tenant_id = w.tenant_id and s.brand_id = w.brand_id and s.value_tier = case when p.value_tier = 'diamante' then 'diamante' else 'ouro' end
        where true ${filter} ${statusFilter}
          and (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null)
          and (w.kind <> 'payment' or exists (select 1 from transactions t where t.brand_id = w.brand_id and t.player_id = w.player_id and (t.kind || ':' || t.transaction_id) = w.transaction_id and ((t.kind='deposit' and t.status='iniciado') or (t.kind='withdrawal' and t.status in ('solicitado','pendente')) or (t.kind='chargeback' and t.status='registrado'))))
        order by priority asc, w.created_at asc limit 500`);
      const vipPlayers = await rows(tx, sql`select id, brand_id as "brandId", name, value_tier as "valueTier", (early_whale_at is not null) as "earlyWhale" from players p where (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null) ${scope} order by p.name nulls last limit 200`);
      return { items: result, vipPlayers };
    });
  }

  async create(user: SessionUser, body: z.infer<typeof ticketSchema>, ip?: string) {
    this.checkBrand(user, body.brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const player = await one(tx, sql`select id from players where id = ${body.playerId} and brand_id = ${body.brandId} and (value_tier in ('ouro','diamante') or early_whale_at is not null)`);
      if (!player) throw notFound("jogador VIP desta casa");
      const ticket = await one(tx, sql`insert into vip_service_work (tenant_id, brand_id, player_id, kind, title) values (${user.tenantId}, ${body.brandId}, ${body.playerId}, 'service', ${body.title}) returning id`);
      await this.audit.log(tx, user.tenantId, user, "vip_service.created", { type: "vip_service", id: ticket!.id }, { brandId: body.brandId, playerId: body.playerId }, ip);
      return { id: ticket!.id };
    });
  }

  async update(user: SessionUser, id: string, body: z.infer<typeof workSchema>, ip?: string) {
    if (!uuid.safeParse(id).success) throw badRequest("item inválido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const current = await one(tx, sql`select brand_id from vip_service_work where id = ${id}`);
      if (!current) throw notFound("item da fila VIP");
      this.checkBrand(user, current.brand_id);
      if (body.status === "resolved" && !body.resolution?.trim()) throw badRequest("informe o que foi verificado antes de resolver");
      const result = await one(tx, sql`update vip_service_work set status = coalesce(${body.status ?? null}, status), owner = case when ${body.owner === undefined} then owner else ${body.owner ?? null} end, resolution = case when ${body.resolution === undefined} then resolution else ${body.resolution ?? null} end, updated_at = now(), resolved_at = case when coalesce(${body.status ?? null}, status) in ('resolved','dismissed') then now() else null end where id = ${id} returning status, owner`);
      await this.audit.log(tx, user.tenantId, user, "vip_service.updated", { type: "vip_service", id }, { ...body, brandId: current.brand_id }, ip);
      return { ok: true, ...result };
    });
  }

  /** Oferta iniciada na fila VIP vira ação auditada pendente; nunca envia diretamente. */
  async proposeOffer(user: SessionUser, id: string, body: z.infer<typeof offerSchema>, ip?: string) {
    if (!uuid.safeParse(id).success) throw badRequest("item inválido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const work = await one(tx, sql`
        select w.id, w.brand_id, w.player_id, p.language, p.self_excluded,p.self_excluded_until,coalesce(p.rg_level, 0)::int as rg_level,
          p.rg_hold_until,p.responsible_pause_active,p.responsible_pause_until,p.deposit_limit_active,p.risk_score,p.opted_out_at,p.marketing_consent,p.phone_enc,p.phone_hash,p.email_enc,
          (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null) as is_vip
        from vip_service_work w join players p on p.id = w.player_id
        where w.id = ${id}`);
      if (!work) throw notFound("item da fila VIP");
      this.checkBrand(user, work.brand_id);
      if (!work.is_vip) throw notFound("jogador VIP desta casa");

      // Elegibilidade muda enquanto um item fica na fila. Recuse já a proposta para os bloqueios conhecidos;
      // a aprovação volta a passar pelo queueMulti, que revalida consentimento, RG, opt-out e limites no envio.
      const now = new Date();
      if (playerResponsibleBlock(work, now)) {
        throw new ApiException(409, "vip_offer_blocked", "oferta indisponível por jogo responsável", { reason: "responsible_gaming" });
      }
      const consentKey = body.channel === "whatsapp" ? "whatsapp" : body.channel;
      const consent = (work.marketing_consent as Record<string, unknown> | null)?.[consentKey] === true;
      const hasAddress = body.channel === "whatsapp" || body.channel === "sms" ? !!work.phone_enc && !!work.phone_hash : !!work.email_enc;
      const optedOut = body.channel === "whatsapp"
        ? !!work.opted_out_at || !!(await one(tx, sql`select 1 from contact_opt_outs where phone_hash = ${work.phone_hash} and opted_out`))
        : !!(await one(tx, sql`select 1 from channel_opt_outs where player_id = ${work.player_id} and channel = ${body.channel}`));
      if (!consent || !hasAddress || optedOut) {
        throw new ApiException(409, "vip_offer_blocked", "canal sem consentimento ou endereço disponível", { reason: "consent" });
      }

      const payload = {
        channel: body.channel, text: body.text, language: work.language ?? user.locale ?? "pt-BR",
        sourceType: "vip_service_queue", vipWorkId: id,
      };
      const action = await one(tx, sql`
        insert into ai_actions (tenant_id, brand_id, player_id, kind, status, title, payload_enc, created_by)
        values (${user.tenantId}, ${work.brand_id}, ${work.player_id}, 'send_message', 'sugerida', ${body.title}, ${this.crypto.encrypt(JSON.stringify(payload))}, ${user.id})
        returning id`);
      await this.audit.log(tx, user.tenantId, user, "ai.action_proposed", { type: "ai_action", id: action!.id },
        { channel: body.channel, sourceType: "vip_service_queue", vipWorkId: id }, ip);
      return { id: action!.id, status: "sugerida" as const };
    });
  }

  async settings(user: SessionUser, brandId: string) {
    this.checkBrand(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const values = await rows(tx, sql`select value_tier, hours from vip_service_sla where brand_id = ${brandId}`);
      const map = new Map(values.map((x) => [x.value_tier, Number(x.hours)]));
      return { ouro: map.get("ouro") ?? 1, diamante: map.get("diamante") ?? 1 };
    });
  }

  async putSettings(user: SessionUser, brandId: string, body: z.infer<typeof slaSchema>, ip?: string) {
    this.checkBrand(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      for (const [tier, hours] of Object.entries(body)) await tx.execute(sql`insert into vip_service_sla (tenant_id, brand_id, value_tier, hours) values (${user.tenantId}, ${brandId}, ${tier}, ${hours}) on conflict (tenant_id, brand_id, value_tier) do update set hours = excluded.hours, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "vip_service.sla_updated", { type: "brand", id: brandId }, body, ip);
      return body;
    });
  }
}

@Controller("money/vip-service-queue")
export class VipServiceQueueController {
  constructor(private readonly service: VipServiceQueueService) {}
  @Get() @RequirePermission("queue.read")
  list(@CurrentUser() user: SessionUser, @Query() q: Record<string, string>) { return this.service.list(user, q.brandId, q.status); }
  @Post() @RequirePermission("queue.read") @HttpCode(201)
  create(@Req() req: AuthedRequest, @Body() body: unknown) { return this.service.create(req.user, parseBody(ticketSchema, body), req.ip); }
  @Patch(":id") @RequirePermission("players.write") @HttpCode(200)
  update(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) { return this.service.update(req.user, id, parseBody(workSchema, body), req.ip); }
  @Post(":id/offer") @RequirePermission("players.write") @HttpCode(201)
  offer(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) { return this.service.proposeOffer(req.user, id, parseBody(offerSchema, body), req.ip); }
  @Get(":brandId/settings") @RequirePermission("queue.read")
  settings(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) { return this.service.settings(user, brandId); }
  @Patch(":brandId/settings") @RequirePermission("settings.manage") @HttpCode(200)
  putSettings(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) { return this.service.putSettings(req.user, brandId, parseBody(slaSchema, body), req.ip); }
}
