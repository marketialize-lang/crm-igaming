import { Body, Controller, Get, HttpCode, Injectable, Param, Patch, Put, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand, CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, forbidden, notFound, parseBody } from "../common/http.js";
import { arr, DbService, one, rows } from "../db/db.service.js";

const uuid = z.string().uuid();
const changeSchema = z.object({ status: z.enum(["open", "in_progress", "resolved", "dismissed"]).optional(), owner: z.string().trim().max(120).nullable().optional(), resolution: z.string().trim().max(1000).nullable().optional() }).refine((x) => Object.keys(x).length > 0);
const slaSchema = z.object({ withdrawalHours: z.number().int().min(1).max(720) });

@Injectable()
export class PaymentExceptionsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  private checkBrand(user: SessionUser, brandId: string) {
    if (!uuid.safeParse(brandId).success) throw badRequest("casa inválida");
    if (!allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
  }

  async list(user: SessionUser, query: { brandId?: string; gateway?: string; source?: string; kind?: string; status?: string }) {
    if (query.brandId) this.checkBrand(user, query.brandId);
    const filter = query.brandId ? sql`and q.brand_id = ${query.brandId}` : sql``;
    const userBrandFilter = user.brandIds === "all" ? sql`` : sql`and t.brand_id = any(${arr(user.brandIds)}::uuid[])`;
    const gateway = query.gateway ? sql`and coalesce(q.gateway, '') = ${query.gateway}` : sql``;
    const source = query.source ? sql`and coalesce(p.source_type, p.source_label, 'unknown') = ${query.source}` : sql``;
    const kind = query.kind && ["deposit_pending", "withdrawal_delayed", "chargeback"].includes(query.kind) ? sql`and q.kind = ${query.kind}` : sql``;
    if (query.kind && !["deposit_pending", "withdrawal_delayed", "chargeback"].includes(query.kind)) throw badRequest("tipo inválido");
    const status = query.status && ["open", "in_progress", "resolved", "dismissed"].includes(query.status) ? sql`and coalesce(w.status, 'open') = ${query.status}` : sql`and coalesce(w.status, 'open') in ('open','in_progress')`;
    if (query.status && !["open", "in_progress", "resolved", "dismissed"].includes(query.status)) throw badRequest("status inválido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const result = await rows(tx, sql`
        with queue as (
          select t.tenant_id, t.brand_id, t.player_id, t.transaction_id, t.kind as tx_kind, t.status as tx_status,
            t.amount::text as amount, t.currency, t.method, t.gateway, t.reason, t.first_seen_at,
            coalesce(s.withdrawal_hours, 24) as sla_hours,
            case when t.kind = 'deposit' then 'deposit_pending'
              when t.kind = 'withdrawal' then 'withdrawal_delayed' else 'chargeback' end as kind
          from transactions t
          left join payment_exception_sla s on s.tenant_id = t.tenant_id and s.brand_id = t.brand_id
          where true ${userBrandFilter}
            and ((t.kind = 'deposit' and t.status = 'iniciado')
              or (t.kind = 'withdrawal' and t.status in ('solicitado','pendente') and t.first_seen_at <= now() - make_interval(hours => coalesce(s.withdrawal_hours, 24)))
              or t.kind = 'chargeback')
        )
        select q.brand_id as "brandId", b.name as "brandName", q.player_id as "playerId", q.transaction_id as "transactionId", q.kind,
          q.tx_status as "transactionStatus", q.amount, q.currency, q.method, q.gateway, q.reason,
          q.first_seen_at as "firstSeenAt", q.first_seen_at + make_interval(hours => q.sla_hours) as "dueAt",
          coalesce(w.status, 'open') as status, w.owner, w.resolution as "resolutionNote", w.updated_at as "updatedAt",
          coalesce(p.source_type, p.source_label, 'unknown') as source
        from queue q join brands b on b.id = q.brand_id join players p on p.id = q.player_id
        left join payment_exception_work w on w.tenant_id = q.tenant_id and w.brand_id = q.brand_id and w.kind = q.kind and w.transaction_id = q.transaction_id
        where true ${filter} ${gateway} ${source} ${kind} ${status}
        order by case when q.kind = 'chargeback' then 0 else 1 end, q.first_seen_at asc limit 500`);
      return { items: result };
    });
  }

  async update(user: SessionUser, body: z.infer<typeof changeSchema>, key: { brandId: string; kind: string; transactionId: string }, ip?: string) {
    this.checkBrand(user, key.brandId);
    if (!["deposit_pending", "withdrawal_delayed", "chargeback"].includes(key.kind) || !key.transactionId.trim()) throw badRequest("exceção inválida");
    if (body.status === "resolved" && !body.resolution?.trim()) throw badRequest("informe o motivo da resolução");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const exists = await one(tx, sql`select id from transactions where brand_id = ${key.brandId} and transaction_id = ${key.transactionId} and kind = ${key.kind === "deposit_pending" ? "deposit" : key.kind === "withdrawal_delayed" ? "withdrawal" : "chargeback"}`);
      if (!exists) throw notFound("transação");
      const r = await one(tx, sql`
        insert into payment_exception_work (tenant_id, brand_id, kind, transaction_id, status, owner, resolution, resolved_at)
        values (${user.tenantId}, ${key.brandId}, ${key.kind}, ${key.transactionId}, ${body.status ?? "open"}, ${body.owner ?? null}, ${body.resolution ?? null}, case when ${body.status ?? "open"} in ('resolved','dismissed') then now() else null end)
        on conflict (tenant_id, brand_id, kind, transaction_id) do update set
          status = coalesce(${body.status ?? null}, payment_exception_work.status), owner = case when ${body.owner === undefined} then payment_exception_work.owner else ${body.owner ?? null} end,
          resolution = case when ${body.resolution === undefined} then payment_exception_work.resolution else ${body.resolution ?? null} end,
          updated_at = now(), resolved_at = case when coalesce(${body.status ?? null}, payment_exception_work.status) in ('resolved','dismissed') then now() else null end
        returning status, owner, resolution`);
      await this.audit.log(tx, user.tenantId, user, "payment_exception.updated", { type: "payment_exception", id: `${key.brandId}:${key.kind}:${key.transactionId}` }, { ...body, brandId: key.brandId }, ip);
      return { ok: true, ...r };
    });
  }

  async settings(user: SessionUser, brandId: string) {
    this.checkBrand(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => ({ withdrawalHours: Number((await one(tx, sql`select withdrawal_hours from payment_exception_sla where brand_id = ${brandId}`))?.withdrawal_hours ?? 24) }));
  }

  async putSettings(user: SessionUser, brandId: string, hours: number, ip?: string) {
    this.checkBrand(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await one(tx, sql`insert into payment_exception_sla (tenant_id, brand_id, withdrawal_hours) values (${user.tenantId}, ${brandId}, ${hours}) on conflict (tenant_id, brand_id) do update set withdrawal_hours = excluded.withdrawal_hours, updated_at = now() returning withdrawal_hours`);
      await this.audit.log(tx, user.tenantId, user, "payment_exception.sla_updated", { type: "brand", id: brandId }, { withdrawalHours: hours }, ip);
      return { withdrawalHours: Number(r!.withdrawal_hours) };
    });
  }

  /** Chamado pelo agente de Operação para organizar exceções existentes; não altera o fluxo de pagamentos. */
  async syncForAgent(user: SessionUser, brandId: string) {
    this.checkBrand(user, brandId);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const r = await rows(tx, sql`
        insert into payment_exception_work (tenant_id, brand_id, kind, transaction_id)
        select t.tenant_id, t.brand_id,
          case when t.kind = 'deposit' then 'deposit_pending' when t.kind = 'withdrawal' then 'withdrawal_delayed' else 'chargeback' end,
          t.transaction_id
        from transactions t left join payment_exception_sla s on s.tenant_id = t.tenant_id and s.brand_id = t.brand_id
        where t.brand_id = ${brandId} and ((t.kind = 'deposit' and t.status = 'iniciado') or
          (t.kind = 'withdrawal' and t.status in ('solicitado','pendente') and t.first_seen_at <= now() - make_interval(hours => coalesce(s.withdrawal_hours, 24))) or t.kind = 'chargeback')
        on conflict do nothing returning transaction_id`);
      return { created: r.length };
    });
  }
}

@Controller("money/payment-exceptions")
export class PaymentExceptionsController {
  constructor(private readonly service: PaymentExceptionsService) {}
  @Get() @RequirePermission("queue.read")
  list(@CurrentUser() user: SessionUser, @Query() q: Record<string, string>) {
    return this.service.list(user, { brandId: q.brandId, gateway: q.gateway, source: q.source, kind: q.kind, status: q.status });
  }
  @Patch(":brandId/:kind/:transactionId") @RequirePermission("finance.manage") @HttpCode(200)
  update(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("kind") kind: string, @Param("transactionId") transactionId: string, @Body() body: unknown) {
    return this.service.update(req.user, parseBody(changeSchema, body), { brandId, kind, transactionId }, req.ip);
  }
  @Get(":brandId/settings") @RequirePermission("queue.read")
  settings(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) { return this.service.settings(user, brandId); }
  @Put(":brandId/settings") @RequirePermission("finance.manage") @HttpCode(200)
  putSettings(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) { return this.service.putSettings(req.user, brandId, parseBody(slaSchema, body).withdrawalHours, req.ip); }
}
