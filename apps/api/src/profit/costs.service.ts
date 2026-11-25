import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { badRequest, forbidden, notFound, parseBody } from "../common/http.js";
import { hasAllBrands } from "../auth/permissions.js";
import { ensureCostDefaults } from "./profit.service.js";

const pct = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/).refine((v) => Number(v) <= 100, "ate 100");
const money = z.string().regex(/^\d{1,14}(\.\d{1,8})?$/);
const cur = z.string().regex(/^[A-Z0-9]{3,10}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const settingsSchema = z.object({ defaultRoyaltyPct: pct.optional(), defaultPaymentPct: pct.optional(), defaultPaymentFixed: money.optional() });
export const providerSchema = z.object({
  provider: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/), name: z.string().trim().min(1).max(120),
  royaltyPct: pct, isCreatorStudio: z.boolean().optional(), prioritized: z.boolean().optional(),
});
export const providerPatchSchema = providerSchema.partial();
export const gameSchema = z.object({
  gameId: z.string().trim().min(1).max(128), provider: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/),
  name: z.string().trim().max(120).nullable().optional(), rtp: z.string().regex(/^\d{1,2}(\.\d{1,3})?$/).refine((v) => Number(v) >= 50 && Number(v) <= 99.9, "RTP entre 50 e 99,9").nullable().optional(),
  /** Categoria do jogo (slots, crash, mesa...): usada na afinidade da recomendacao. */
  category: z.string().trim().toLowerCase().max(64).nullable().optional(),
  /** Taxa de rodada gratis do provedor, em % sobre o valor apostado (0 em jogo do criador). */
  fsProviderFeePct: z.string().regex(/^\d{1,3}(\.\d{1,3})?$/).refine((v) => Number(v) <= 100, "0 a 100").optional(),
});
export const feeSchema = z.object({
  method: z.string().trim().toLowerCase().min(1).max(64), direction: z.enum(["deposit", "withdraw"]), pct: pct.default("0"), fixed: money.default("0"), currency: cur,
});
export const taxSchema = z.object({
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/), base: z.enum(["ggr", "stake"]), rate: z.string().regex(/^(0(\.\d{1,6})?|1(\.0+)?)$/, "taxa entre 0 e 1 (0.12 = 12%)"),
  validFrom: day, validTo: day.nullable().optional(), monthlyMinimum: money.default("0"), currency: cur,
});

const RES = ["providers", "games", "payment-fees", "taxes"] as const;
export type CostResource = (typeof RES)[number];

@Injectable()
export class CostsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  /** V15-8: custos, taxas e royalties valem para o tenant inteiro: so quem enxerga todas as casas altera. */
  private needAll(user: SessionUser) { if (!hasAllBrands(user)) throw forbidden("custos globais: exige acesso a todas as casas"); }

  private res(r: string): CostResource {
    if (!(RES as readonly string[]).includes(r)) throw notFound("recurso de custo");
    return r as CostResource;
  }

  async list(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await ensureCostDefaults(tx, user.tenantId);
      const s = await one(tx, sql`select default_royalty_pct::text as r, default_payment_pct::text as p, default_payment_fixed::text as f from cost_settings`);
      return {
        settings: { defaultRoyaltyPct: s!.r, defaultPaymentPct: s!.p, defaultPaymentFixed: s!.f },
        providers: (await rows(tx, sql`select id::text as id, provider, name, royalty_pct::text as "royaltyPct", is_creator_studio as "isCreatorStudio", prioritized from cost_providers order by is_creator_studio desc, provider`)),
        games: (await rows(tx, sql`select id::text as id, game_id as "gameId", provider, name, rtp::text as rtp, category, fs_provider_fee_pct::text as "fsProviderFeePct" from cost_games order by game_id`)),
        paymentFees: (await rows(tx, sql`select id::text as id, method, direction, pct::text as pct, fixed::text as fixed, currency from cost_payment_fees order by method, direction`)),
        taxes: (await rows(tx, sql`select id::text as id, country, base, rate::text as rate, to_char(valid_from,'YYYY-MM-DD') as "validFrom", to_char(valid_to,'YYYY-MM-DD') as "validTo", monthly_minimum::text as "monthlyMinimum", currency from cost_country_taxes order by country, valid_from desc`)),
      };
    });
  }

  async putSettings(user: SessionUser, body: unknown, ip?: string) {
    this.needAll(user);
    const b = parseBody(settingsSchema, body);
    await this.db.withTenant(user.tenantId, async (tx) => {
      await ensureCostDefaults(tx, user.tenantId);
      await tx.execute(sql`update cost_settings set default_royalty_pct = coalesce(${b.defaultRoyaltyPct ?? null}::numeric, default_royalty_pct),
        default_payment_pct = coalesce(${b.defaultPaymentPct ?? null}::numeric, default_payment_pct),
        default_payment_fixed = coalesce(${b.defaultPaymentFixed ?? null}::numeric, default_payment_fixed), updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "profit.costs.settings", { type: "cost_settings" }, b, ip);
    });
    return this.list(user);
  }

  /** Criar (ou substituir, pela chave natural) uma linha. */
  async upsert(user: SessionUser, resource: string, body: unknown, ip?: string) {
    this.needAll(user);
    const r = this.res(resource);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await ensureCostDefaults(tx, user.tenantId);
      const t = user.tenantId;
      let row;
      if (r === "providers") {
        const b = parseBody(providerSchema, body);
        row = await one(tx, sql`insert into cost_providers (tenant_id, provider, name, royalty_pct, is_creator_studio, prioritized)
          values (${t}, ${b.provider}, ${b.name}, ${b.royaltyPct}::numeric, ${b.isCreatorStudio ?? false}, ${b.prioritized ?? false})
          on conflict (tenant_id, provider) do update set name = excluded.name, royalty_pct = excluded.royalty_pct, is_creator_studio = excluded.is_creator_studio,
            prioritized = excluded.prioritized, updated_at = now() returning id::text as id`);
      } else if (r === "games") {
        const b = parseBody(gameSchema, body);
        row = await one(tx, sql`insert into cost_games (tenant_id, game_id, provider, name, rtp, category, fs_provider_fee_pct) values (${t}, ${b.gameId}, ${b.provider}, ${b.name ?? null}, ${b.rtp ?? null}::numeric, ${b.category ?? null}, coalesce(${b.fsProviderFeePct ?? null}::numeric, 0))
          on conflict (tenant_id, game_id) do update set provider = excluded.provider, name = excluded.name, rtp = excluded.rtp, category = excluded.category,
            fs_provider_fee_pct = coalesce(${b.fsProviderFeePct ?? null}::numeric, cost_games.fs_provider_fee_pct), updated_at = now() returning id::text as id`);
      } else if (r === "payment-fees") {
        const b = parseBody(feeSchema, body);
        row = await one(tx, sql`insert into cost_payment_fees (tenant_id, method, direction, pct, fixed, currency) values (${t}, ${b.method}, ${b.direction}, ${b.pct}::numeric, ${b.fixed}::numeric, ${b.currency})
          on conflict (tenant_id, method, direction) do update set pct = excluded.pct, fixed = excluded.fixed, currency = excluded.currency, updated_at = now() returning id::text as id`);
      } else {
        const b = parseBody(taxSchema, body);
        if (b.validTo && b.validTo < b.validFrom) throw badRequest("validTo deve ser >= validFrom");
        row = await one(tx, sql`insert into cost_country_taxes (tenant_id, country, base, rate, valid_from, valid_to, monthly_minimum, currency)
          values (${t}, ${b.country}, ${b.base}, ${b.rate}::numeric, ${b.validFrom}::date, ${b.validTo ?? null}::date, ${b.monthlyMinimum}::numeric, ${b.currency})
          on conflict (tenant_id, country, valid_from) do update set base = excluded.base, rate = excluded.rate, valid_to = excluded.valid_to,
            monthly_minimum = excluded.monthly_minimum, currency = excluded.currency, updated_at = now() returning id::text as id`);
      }
      await this.audit.log(tx, t, user, `profit.costs.${r}.upsert`, { type: "cost", id: row?.id }, body as Record<string, unknown>, ip);
      return { id: row?.id };
    });
  }

  /** Edicao parcial por id (hoje usada para alternar prioridade e ajustar royalty do provedor). */
  async patchProvider(user: SessionUser, id: string, body: unknown, ip?: string) {
    this.needAll(user);
    const b = parseBody(providerPatchSchema, body);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await one(tx, sql`select id from cost_providers where id = ${id}::uuid`);
      if (!cur) throw notFound("provedor");
      await tx.execute(sql`update cost_providers set name = coalesce(${b.name ?? null}, name), royalty_pct = coalesce(${b.royaltyPct ?? null}::numeric, royalty_pct),
        is_creator_studio = coalesce(${b.isCreatorStudio ?? null}::boolean, is_creator_studio), prioritized = coalesce(${b.prioritized ?? null}::boolean, prioritized), updated_at = now()
        where id = ${id}::uuid`);
      await this.audit.log(tx, user.tenantId, user, "profit.costs.providers.update", { type: "cost", id }, b, ip);
      return { id };
    });
  }

  async remove(user: SessionUser, resource: string, id: string, ip?: string) {
    this.needAll(user);
    const r = this.res(resource);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw badRequest("id invalido");
    const table = { providers: "cost_providers", games: "cost_games", "payment-fees": "cost_payment_fees", taxes: "cost_country_taxes" }[r];
    return this.db.withTenant(user.tenantId, async (tx) => {
      const d = await rows(tx, sql`delete from ${sql.raw(table)} where id = ${id}::uuid returning id`);
      if (!d.length) throw notFound("linha");
      await this.audit.log(tx, user.tenantId, user, `profit.costs.${r}.delete`, { type: "cost", id }, {}, ip);
      return { ok: true };
    });
  }
}
export type { Tx };
