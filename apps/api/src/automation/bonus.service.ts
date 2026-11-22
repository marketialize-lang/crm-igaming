import { Body, Controller, Get, Injectable, Param, Patch, Post, Query } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { iso, notFound, parseBody } from "../common/http.js";

export const BONUS_TYPES = ["deposito", "cashback", "free_spins", "aposta_gratis", "outro"] as const;

const bonusSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(BONUS_TYPES),
  /** Texto que aparece em {bonus}: "100% ate R$ 200", "50 giros". */
  value: z.string().trim().min(1).max(200),
  /** Aparece em {codigo_bonus}. */
  code: z.string().trim().max(64).nullable().optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().optional(),
  rulesText: z.string().max(4000).nullable().optional(),
  active: z.boolean().optional(),
});

export interface BonusView {
  id: string;
  brandId: string;
  name: string;
  type: (typeof BONUS_TYPES)[number];
  value: string;
  code: string | null;
  validUntil: string | null;
  rulesText: string | null;
  active: boolean;
  createdAt: string;
}

const toView = (r: Row): BonusView => ({
  id: r.id, brandId: r.brand_id, name: r.name, type: r.type, value: r.value, code: r.code ?? null,
  validUntil: iso(r.valid_until), rulesText: r.rules_text ?? null, active: r.active, createdAt: iso(r.created_at)!,
});

/** Catalogo de bonus criado pela casa. O credito na conta do jogador e feito pela propria casa. */
@Injectable()
export class BonusService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService) {}

  list(user: SessionUser, brandId: string, includeInactive = false): Promise<BonusView[]> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`select * from bonus_catalog where brand_id = ${brandId} ${includeInactive ? sql`` : sql`and active`} order by created_at desc`);
      return r.map(toView);
    });
  }

  create(user: SessionUser, brandId: string, b: z.infer<typeof bonusSchema>): Promise<BonusView> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await one(tx, sql`
        insert into bonus_catalog (tenant_id, brand_id, name, type, value, code, valid_until, rules_text, active, created_by)
        values (${user.tenantId}, ${brandId}, ${b.name}, ${b.type}, ${b.value}, ${b.code ?? null}, ${b.validUntil ?? null},
                ${b.rulesText ?? null}, ${b.active ?? true}, ${user.id})
        returning *`);
      await this.audit.log(tx, user.tenantId, user, "bonus.create", { type: "bonus", id: r!.id }, { brandId, name: b.name });
      return toView(r!);
    });
  }

  update(user: SessionUser, id: string, b: Partial<z.infer<typeof bonusSchema>>): Promise<BonusView> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("bonus");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select * from bonus_catalog where id = ${id}`);
      if (!cur) throw notFound("bonus");
      await this.brands.getBrand(tx, cur.brand_id, user);
      const r = await one(tx, sql`
        update bonus_catalog set
          name = ${b.name ?? cur.name}, type = ${b.type ?? cur.type}, value = ${b.value ?? cur.value},
          code = ${b.code !== undefined ? b.code : cur.code}, valid_until = ${b.validUntil !== undefined ? b.validUntil : cur.valid_until},
          rules_text = ${b.rulesText !== undefined ? b.rulesText : cur.rules_text}, active = ${b.active ?? cur.active}, updated_at = now()
        where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "bonus.update", { type: "bonus", id }, { fields: Object.keys(b) });
      return toView(r!);
    });
  }

  /** Quem recebeu cada bonus x quem depositou depois (janela de 72h) x valor. */
  report(user: SessionUser, brandId: string): Promise<{ bonusId: string; name: string; offered: number; depositors: number; conversion: number | null; depositedBase: string }[]> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const r = await rows(tx, sql`
        with o as (
          select bo.bonus_id, bo.player_id, min(bo.offered_at) as offered_at from bonus_offers bo
          where bo.brand_id = ${brandId} group by bo.bonus_id, bo.player_id
        ), d as (
          select o.bonus_id, o.player_id, coalesce(sum(t.amount_base), 0) as dep, count(t.*) as n
          from o left join transactions t on t.player_id = o.player_id and t.kind = 'deposit' and t.status = 'confirmado'
            and t.occurred_at > o.offered_at and t.occurred_at <= o.offered_at + interval '72 hours'
          group by o.bonus_id, o.player_id
        )
        select b.id, b.name, count(d.player_id)::int as offered, count(*) filter (where d.n > 0)::int as depositors,
               coalesce(sum(d.dep), 0) as dep
        from bonus_catalog b left join d on d.bonus_id = b.id
        where b.brand_id = ${brandId} group by b.id, b.name order by offered desc`);
      return r.map((x) => ({
        bonusId: x.id, name: x.name, offered: x.offered, depositors: x.depositors,
        conversion: x.offered ? Math.round((x.depositors / x.offered) * 1000) / 10 : null, depositedBase: Number(x.dep).toFixed(2),
      }));
    });
  }
}

@Controller()
export class BonusController {
  constructor(private readonly svc: BonusService) {}

  @Get("brands/:brandId/bonuses")
  @RequirePermission("players.read")
  list(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Query("all") all?: string) {
    return this.svc.list(u, brandId, all === "1");
  }

  @Post("brands/:brandId/bonuses")
  @RequirePermission("settings.manage")
  create(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.svc.create(u, brandId, parseBody(bonusSchema, body));
  }

  @Patch("bonuses/:id")
  @RequirePermission("settings.manage")
  update(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.update(u, id, parseBody(bonusSchema.partial(), body));
  }

  @Get("brands/:brandId/bonuses/report")
  @RequirePermission("dashboard.read")
  report(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.svc.report(u, brandId);
  }
}
