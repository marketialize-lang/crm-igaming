import { Body, Controller, Get, Injectable, Param, Patch, Post, Query } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { badRequest, iso, notFound, parseBody } from "../common/http.js";

export const BONUS_TYPES = ["deposito", "cashback", "free_spins", "aposta_gratis", "outro", "rodadas_gratis"] as const;

const bonusBase = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(BONUS_TYPES),
  /** Texto que aparece em {bonus}: "100% ate R$ 200", "50 giros". */
  value: z.string().trim().min(1).max(200),
  /** Aparece em {codigo_bonus}. */
  code: z.string().trim().max(64).nullable().optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().optional(),
  rulesText: z.string().max(4000).nullable().optional(),
  active: z.boolean().optional(),
  /** Valor numerico maximo do bonus (na moeda da casa): base da conversao ao levar a automacao para outra casa. */
  amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/).nullable().optional(),
  amountCurrency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullable().optional(),
  /** Tipo `rodadas_gratis`: jogo (de cost_games), numero de rodadas e valor por rodada. */
  freeRounds: z.object({ gameId: z.string().trim().min(1).max(128), rounds: z.number().int().min(1).max(10_000), valuePerRound: z.string().regex(/^\d{1,12}(\.\d{1,8})?$/), currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional() }).nullable().optional(),
});
const bonusSchema = bonusBase.superRefine((b, ctx) => {
  if (b.type === "rodadas_gratis" && !b.freeRounds) ctx.addIssue({ code: "custom", path: ["freeRounds"], message: "rodadas gratis exige jogo, rodadas e valor por rodada" });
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
  freeRounds: { gameId: string; rounds: number; valuePerRound: string; currency: string | null } | null;
  amount: string | null;
  amountCurrency: string | null;
}

const toView = (r: Row): BonusView => ({
  amount: r.amount == null ? null : String(r.amount), amountCurrency: r.amount_currency ?? null,
  id: r.id, brandId: r.brand_id, name: r.name, type: r.type, value: r.value, code: r.code ?? null,
  validUntil: iso(r.valid_until), rulesText: r.rules_text ?? null, active: r.active, createdAt: iso(r.created_at)!,
  freeRounds: r.type === "rodadas_gratis" && r.fs_game_id ? { gameId: r.fs_game_id, rounds: r.fs_rounds, valuePerRound: String(r.fs_value_per_round).replace(/0+$/, "").replace(/\.$/, ""), currency: r.fs_currency ?? null } : null,
});

async function assertGame(tx: Tx, gameId: string) {
  if (!(await one(tx, sql`select 1 from cost_games where game_id = ${gameId}`))) throw badRequest(`jogo ${gameId} nao cadastrado em Configuracoes > Custos`);
}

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
      const fr = b.type === "rodadas_gratis" ? b.freeRounds! : null;
      if (fr) await assertGame(tx, fr.gameId);
      const r = await one(tx, sql`
        insert into bonus_catalog (tenant_id, brand_id, name, type, value, code, valid_until, rules_text, active, created_by, fs_game_id, fs_rounds, fs_value_per_round, fs_currency, amount, amount_currency)
        values (${user.tenantId}, ${brandId}, ${b.name}, ${b.type}, ${b.value}, ${b.code ?? null}, ${b.validUntil ?? null},
                ${b.rulesText ?? null}, ${b.active ?? true}, ${user.id}, ${fr?.gameId ?? null}, ${fr?.rounds ?? null}, ${fr?.valuePerRound ?? null}, ${fr?.currency ?? null}, ${b.amount ?? null}, ${b.amount === undefined || b.amount === null ? null : (b.amountCurrency ?? null)})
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
      const type = b.type ?? cur.type;
      const fr = type === "rodadas_gratis" ? (b.freeRounds !== undefined ? b.freeRounds : cur.fs_game_id ? { gameId: cur.fs_game_id, rounds: cur.fs_rounds, valuePerRound: String(cur.fs_value_per_round), currency: cur.fs_currency } : null) : null;
      if (type === "rodadas_gratis" && !fr) throw badRequest("rodadas gratis exige jogo, rodadas e valor por rodada");
      if (fr) await assertGame(tx, fr.gameId);
      const r = await one(tx, sql`
        update bonus_catalog set fs_game_id = ${fr?.gameId ?? null}, fs_rounds = ${fr?.rounds ?? null}, fs_value_per_round = ${fr?.valuePerRound ?? null}, fs_currency = ${fr?.currency ?? null},
          name = ${b.name ?? cur.name}, type = ${b.type ?? cur.type}, value = ${b.value ?? cur.value},
          code = ${b.code !== undefined ? b.code : cur.code}, valid_until = ${b.validUntil !== undefined ? b.validUntil : cur.valid_until},
          rules_text = ${b.rulesText !== undefined ? b.rulesText : cur.rules_text},
          amount = ${b.amount !== undefined ? b.amount : cur.amount}, amount_currency = ${b.amountCurrency !== undefined ? b.amountCurrency : cur.amount_currency}, active = ${b.active ?? cur.active}, updated_at = now()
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
    return this.svc.update(u, id, parseBody(bonusBase.partial(), body));
  }

  @Get("brands/:brandId/bonuses/report")
  @RequirePermission("dashboard.read")
  report(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.svc.report(u, brandId);
  }
}
