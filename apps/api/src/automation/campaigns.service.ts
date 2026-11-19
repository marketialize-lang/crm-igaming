import { Body, Controller, Get, HttpCode, Injectable, Logger, Param, Patch, Post, Query } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { TEMPERATURES, type PlayerFilters, type SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { ROLE_PERMISSIONS } from "../auth/permissions.js";
import { badRequest, iso, notFound, parseBody } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { buildWhere } from "../players/players.service.js";
import { OutboundService } from "./outbound.service.js";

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

const messageSchema = z.object({
  body: z.record(z.string().min(2).max(10), z.string().max(4000)).refine((b) => Object.values(b).some((t) => t.trim()), "mensagem vazia"),
  bonusId: z.string().uuid().nullable().optional(),
  linkUrl: z.string().url().max(2000).nullable().optional(),
  templateId: z.string().uuid().nullable().optional(),
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  filters: campaignFiltersSchema.default({}),
  message: messageSchema,
  /** % do publico que NAO recebe (grupo de controle) para medir o efeito real. */
  controlPct: z.number().int().min(0).max(50).default(10),
  scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
});
const patchSchema = z.object({
  name: z.string().trim().min(1).max(120), filters: campaignFiltersSchema, message: messageSchema,
  controlPct: z.number().int().min(0).max(50), scheduledFor: z.string().datetime({ offset: true }).nullable(),
}).partial();

const view = (r: Row) => ({
  id: r.id, brandId: r.brand_id, name: r.name, status: r.status, filters: r.filters, message: r.message, controlPct: r.control_pct,
  scheduledFor: iso(r.scheduled_for), startedAt: iso(r.started_at), completedAt: iso(r.completed_at), createdBy: r.created_by, createdAt: iso(r.created_at),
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

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService, private readonly outbound: OutboundService) {}

  private where(user: SessionUser, brandId: string, f: z.infer<typeof campaignFiltersSchema>, extra: SQL[] = []): SQL {
    const now = clockNow();
    const conds: SQL[] = [...extra];
    if (f.minDeposits !== undefined) conds.push(sql`p.deposit_count >= ${f.minDeposits}`);
    if (f.maxDeposits !== undefined) conds.push(sql`p.deposit_count <= ${f.maxDeposits}`);
    if (f.daysSinceLastDepositMin !== undefined) conds.push(sql`p.last_deposit_at <= ${new Date(now.getTime() - f.daysSinceLastDepositMin * 86_400_000)}`);
    if (f.daysSinceLastDepositMax !== undefined) conds.push(sql`p.last_deposit_at >= ${new Date(now.getTime() - f.daysSinceLastDepositMax * 86_400_000)}`);
    const pf: PlayerFilters = { ...f, brandId } as PlayerFilters;
    return buildWhere(user, pf, conds);
  }

  private async load(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("campanha");
    const c = await one(tx, sql`select * from campaigns where id = ${id}`);
    if (!c) throw notFound("campanha");
    await this.brands.getBrand(tx, c.brand_id, user);
    return c;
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
      await this.assertRefs(tx, brandId, b.message);
      const r = await one(tx, sql`
        insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct, scheduled_for, created_by)
        values (${user.tenantId}, ${brandId}, ${b.name}, 'rascunho', ${JSON.stringify(b.filters)}::jsonb, ${JSON.stringify(b.message)}::jsonb,
                ${b.controlPct}, ${b.scheduledFor ?? null}, ${user.id})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "campaign.create", { type: "campaign", id: r!.id }, { brandId, name: b.name });
      return view(r!);
    });
  }

  update(user: SessionUser, id: string, b: z.infer<typeof patchSchema>) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (c.status !== "rascunho" && c.status !== "agendada") throw badRequest("campanha ja enviada nao pode ser editada");
      if (b.message) await this.assertRefs(tx, c.brand_id, b.message);
      const r = await one(tx, sql`
        update campaigns set name = ${b.name ?? c.name}, filters = ${JSON.stringify(b.filters ?? c.filters)}::jsonb,
               message = ${JSON.stringify(b.message ?? c.message)}::jsonb, control_pct = ${b.controlPct ?? c.control_pct},
               scheduled_for = ${b.scheduledFor !== undefined ? b.scheduledFor : c.scheduled_for}
        where id = ${id} returning *`);
      return view(r!);
    });
  }

  /** Previa: tamanho do publico, quantos ficam no controle e quantos ja se sabe que serao suprimidos (sem celular, sem consentimento, autoexcluido). */
  preview(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      const w = this.where(user, c.brand_id, c.filters);
      const r = await one(tx, sql`
        select count(*)::int as audience,
               count(*) filter (where abs(hashtext(${c.id}::text || p.id::text)) % 100 < ${c.control_pct})::int as control,
               count(*) filter (where p.phone_hash is null)::int as no_phone,
               count(*) filter (where coalesce((p.marketing_consent->>'whatsapp')::boolean, false) = false or p.opted_out_at is not null)::int as no_consent,
               count(*) filter (where p.self_excluded)::int as self_excluded,
               count(*) filter (where p.rg_hold_until > now() or p.rg_level >= 3)::int as risk_locked
        from players p ${w}`);
      return {
        audience: r!.audience, control: r!.control, test: r!.audience - r!.control,
        knownSuppressed: { sem_celular: r!.no_phone, opt_out_ou_sem_opt_in: r!.no_consent, autoexcluido: r!.self_excluded, trava_de_risco: r!.risk_locked },
      };
    });
  }

  /** Envia agora (ou agenda, se scheduledFor estiver no futuro). */
  async send(user: SessionUser, id: string): Promise<ReturnType<typeof view> & { recipients?: number; queued?: number; suppressed?: number }> {
    const c = await this.db.withTenant(user.tenantId, async (tx) => {
      const c = await this.load(tx, user, id);
      if (c.status !== "rascunho" && c.status !== "agendada") throw badRequest("campanha ja enviada ou cancelada");
      if (c.scheduled_for && new Date(c.scheduled_for).getTime() > clockNow().getTime()) {
        const r = await one(tx, sql`update campaigns set status = 'agendada' where id = ${id} returning *`);
        await this.audit.log(tx, user.tenantId, user, "campaign.schedule", { type: "campaign", id }, { at: iso(c.scheduled_for) });
        return { scheduled: r! };
      }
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
    const c = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select * from campaigns where id = ${id}`));
    const now = clockNow();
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
          if (!ins || grp === "controle") continue;
          const m = await this.outbound.queueMessage(tx, {
            tenantId: user.tenantId, brandId: c!.brand_id, settings, playerId: p.id, body: c!.message.body, bonusId: c!.message.bonusId ?? null,
            linkUrl: c!.message.linkUrl ?? null, templateId: c!.message.templateId ?? null, sourceType: "campaign", sourceId: id, campaignId: id,
            category: "marketing", deferrable: true, now,
          });
          await tx.execute(sql`update campaign_recipients set message_id = ${m.messageId} where campaign_id = ${id} and player_id = ${p.id}`);
          if (m.status === "na_fila") out.queued++;
          else out.suppressed++;
        }
        if (list.length) last = list[list.length - 1]!.id;
        return list.length;
      });
      if (n < 500) break;
    }
    await this.db.withTenant(user.tenantId, (tx) => tx.execute(sql`update campaigns set status = 'concluida', completed_at = ${clockNow()} where id = ${id}`));
    if (out.queued) await this.outbound.dispatchDue(user.tenantId).catch(() => undefined);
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
