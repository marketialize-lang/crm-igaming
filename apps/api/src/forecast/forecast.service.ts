import { Body, Controller, Get, HttpCode, Injectable, Post, Put, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand, CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, forbidden, iso, notFound, parseBody } from "../common/http.js";
import { campaignFiltersSchema } from "../automation/campaigns.service.js";
import { computeForecast, loadMoneySettings, saveSnapshot, type MoneySettings } from "./forecast-core.js";
import { promisedVsDelivered, type Band } from "./forecast-math.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const simulateSchema = z.object({
  brandId: z.string().uuid().optional(),
  kind: z.enum(["campaign", "journey"]).default("campaign"),
  automationId: z.string().uuid().optional(),
  filters: campaignFiltersSchema.optional(),
  controlPct: z.number().min(0).max(50).optional(),
  bonusId: z.string().uuid().nullable().optional(),
  channel: z.string().max(30).optional(),
  audienceOverride: z.number().int().min(0).max(100_000_000).optional(),
  bonusCostPerPlayer: z.number().min(0).max(1e9).optional(),
  messageCost: z.number().min(0).max(1e12).optional(),
  /** Congela o resultado como "prometido" da automacao (so com automationId). */
  save: z.boolean().optional(),
});

export const moneySettingsSchema = z.object({
  licenseCostMonth: z.number().min(0).max(1e12).nullable(),
  priorReturnPct: z.number().min(0).max(100),
  priorBaselinePct: z.number().min(0).max(100),
  priorMarginPct: z.number().min(0).max(100),
  priorBonusPct: z.number().min(0).max(1000),
  priorDepositsPerReturner: z.number().min(0.1).max(1000),
  whaleRecoverPct: z.number().min(0).max(100),
  stallLossPct: z.number().min(0).max(100),
  migratePct: z.number().min(0).max(100),
}).partial();

export const settingsView = (m: MoneySettings) => ({
  licenseCostMonth: m.licenseCostMonth, priorReturnPct: m.prior.returnPct, priorBaselinePct: m.prior.baselinePct, priorMarginPct: m.prior.marginPct,
  priorBonusPct: m.prior.bonusPct, priorDepositsPerReturner: m.prior.depositsPerReturner,
  whaleRecoverPct: m.whaleRecoverPct, stallLossPct: m.stallLossPct, migratePct: m.migratePct,
});

@Injectable()
export class ForecastService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  getSettings(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => settingsView(await loadMoneySettings(tx, user.tenantId)));
  }

  async putSettings(user: SessionUser, b: z.infer<typeof moneySettingsSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = settingsView(await loadMoneySettings(tx, user.tenantId));
      const m = { ...cur, ...b };
      await tx.execute(sql`
        update money_settings set license_cost_month = ${m.licenseCostMonth}, prior_return_pct = ${m.priorReturnPct}, prior_baseline_pct = ${m.priorBaselinePct},
          prior_margin_pct = ${m.priorMarginPct}, prior_bonus_pct = ${m.priorBonusPct}, prior_deposits = ${m.priorDepositsPerReturner},
          whale_recover_pct = ${m.whaleRecoverPct}, stall_loss_pct = ${m.stallLossPct}, migrate_pct = ${m.migratePct}, updated_at = now()
        where tenant_id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "money.settings", { type: "money_settings" }, { before: cur, after: b }, ip);
      return settingsView(await loadMoneySettings(tx, user.tenantId));
    });
  }

  /** POST /forecast/simulate — previsao com faixa p10-p90 antes de enviar. */
  async simulate(user: SessionUser, b: z.infer<typeof simulateSchema>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      let brandId = b.brandId;
      let kind = b.kind;
      if (b.automationId) {
        // a automacao define a casa; confere que existe e que o usuario enxerga a casa dela
        const c = kind === "campaign"
          ? await one(tx, sql`select brand_id from campaigns where id = ${b.automationId}`)
          : await one(tx, sql`select brand_id from journeys where id = ${b.automationId}`);
        if (!c) throw notFound(kind === "campaign" ? "campanha" : "regua");
        if (brandId && brandId !== c.brand_id) throw badRequest("a automacao e de outra casa");
        brandId = c.brand_id;
      }
      if (!brandId) throw badRequest("informe brandId ou automationId");
      if (!allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
      if (b.save && !b.automationId) throw badRequest("para salvar como prometido, informe a automacao (automationId)");
      kind = b.kind;
      const out = await computeForecast(tx, user, {
        brandId, kind, automationId: b.automationId ?? null, filters: b.filters as Record<string, any> | undefined, controlPct: b.controlPct ?? null,
        bonusId: b.bonusId, channel: b.channel ?? null, audienceOverride: b.audienceOverride ?? null, bonusCostPerPlayer: b.bonusCostPerPlayer ?? null, messageCost: b.messageCost ?? null,
      });
      let snapshotId: string | null = null;
      if (b.save) {
        snapshotId = await saveSnapshot(tx, user, out, "simulacao", b);
        await this.audit.log(tx, user.tenantId, user, "forecast.save", { type: kind, id: b.automationId! }, { net: out.result.netIncremental, weak: out.weak }, ip);
      }
      return { ...out, snapshotId };
    });
  }

  /** GET /forecast/delivered — prometido x entregue (lucro incremental medido pelo holdout) por automacao. */
  async delivered(user: SessionUser, q: { brandId?: string; automationId?: string }) {
    if (q.automationId && !UUID.test(q.automationId)) throw badRequest("automationId invalido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const snaps = await rows(tx, sql`
        select distinct on (s.automation_id) s.*, coalesce(c.name, j.name) as name
        from forecast_snapshots s left join campaigns c on c.id = s.automation_id left join journeys j on j.id = s.automation_id
        where true ${q.automationId ? sql`and s.automation_id = ${q.automationId}` : sql``} ${q.brandId ? sql`and s.brand_id = ${q.brandId}` : sql``}
        order by s.automation_id, s.created_at desc`);
      const items = [];
      for (const s of snaps) {
        if (!allowedBrand(user, s.brand_id)) continue;
        const p = await one(tx, sql`
          select state, n_treated, incremental_total::float8 as inc, diff::float8 as diff, ci_low::float8 as lo, ci_high::float8 as hi, days_observed, day::text as day
          from automation_proof where automation_id = ${s.automation_id} order by day desc limit 1`);
        const promised: Band = { p10: Number(s.net_p10), p50: Number(s.net_p50), p90: Number(s.net_p90) };
        const msg = Number(s.message_cost);
        const d = p ? { incremental: p.inc, ciLow: p.lo === null ? null : p.lo * p.n_treated, ciHigh: p.hi === null ? null : p.hi * p.n_treated, state: p.state as string, daysObserved: p.days_observed as number } : null;
        const cmp = promisedVsDelivered(promised, msg, d);
        items.push({
          automationId: s.automation_id, kind: s.automation_kind, brandId: s.brand_id, name: s.name ?? null, snapshotId: s.id, snapshotAt: iso(s.created_at), source: s.source, weak: s.weak,
          messageCost: msg, proofState: p?.state ?? "aprendendo", proofDay: p?.day ?? null, daysObserved: p?.days_observed ?? 0,
          measured: d ? { incremental: d.incremental, ciLow: d.ciLow, ciHigh: d.ciHigh } : null,
          ...cmp,
        });
      }
      return { items };
    });
  }
}

@Controller()
export class ForecastController {
  constructor(private readonly svc: ForecastService) {}

  @Post("forecast/simulate") @RequirePermission("profit.read") @HttpCode(200)
  simulate(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.simulate(req.user, parseBody(simulateSchema, b), req.ip); }
  @Get("forecast/delivered") @RequirePermission("profit.read")
  delivered(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.svc.delivered(u, { brandId: typeof q.brandId === "string" ? q.brandId : undefined, automationId: typeof q.automationId === "string" ? q.automationId : undefined });
  }
  @Get("money/settings") @RequirePermission("profit.read")
  settings(@CurrentUser() u: SessionUser) { return this.svc.getSettings(u); }
  @Put("money/settings") @RequirePermission("profit.manage")
  putSettings(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.putSettings(req.user, parseBody(moneySettingsSchema, b), req.ip); }
}
