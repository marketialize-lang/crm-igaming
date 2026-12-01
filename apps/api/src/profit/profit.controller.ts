import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { ProfitService } from "./profit.service.js";
import { CostsService } from "./costs.service.js";
import { QueueService } from "../queue/queue.service.js";
import { ProfitReportsService, profitReportPreferenceSchema } from "./profit-reports.service.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v !== "" ? Number(v) : undefined);
const recalcSchema = z.object({ brandId: z.string().optional(), from: z.string().optional(), to: z.string().optional() });
const tagSchema = z.object({ playerIds: z.array(z.string().uuid()).min(1).max(1000), tag: z.literal("sem_bonus").default("sem_bonus") });

/** Motor 1 — Lucro real. Ler: profit.read (dono, admin e gestor). Editar custos, recalcular e aplicar tag: profit.manage (dono/admin). */
@Controller()
export class ProfitController {
  constructor(private readonly profit: ProfitService, private readonly costs: CostsService, private readonly queue: QueueService, private readonly reports: ProfitReportsService) {}

  @Get("profit/reports/preferences")
  @RequirePermission("profit.read")
  reportPreferences(@CurrentUser() u: SessionUser) { return this.reports.preferences(u); }

  @Put("profit/reports/preferences")
  @RequirePermission("profit.read")
  reportPreferencesSave(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.reports.savePreferences(req.user, parseBody(profitReportPreferenceSchema, body), req.ip);
  }

  @Get("profit/summary")
  @RequirePermission("profit.read")
  summary(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.profit.summary(u, { brandId: str(q.brandId ?? q.brand), country: str(q.country), from: str(q.from), to: str(q.to), scenario: str(q.scenario), pct: num(q.pct) });
  }

  @Get("profit/waterfall/entries")
  @RequirePermission("profit.read")
  waterfallEntries(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.profit.waterfallEntries(u, { stage: str(q.stage) ?? "", brandId: str(q.brandId ?? q.brand), country: str(q.country), from: str(q.from), to: str(q.to) });
  }

  @Get("profit/players")
  @RequirePermission("profit.read")
  players(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.profit.players(u, {
      brandId: str(q.brandId ?? q.brand), country: str(q.country), from: str(q.from), to: str(q.to), order: str(q.order),
      page: num(q.page), pageSize: num(q.pageSize), lossOnly: q.lossOnly === "1" || q.lossOnly === "true",
    });
  }

  @Get("profit/games")
  @RequirePermission("profit.read")
  games(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.profit.games(u, { brandId: str(q.brandId ?? q.brand), country: str(q.country), from: str(q.from), to: str(q.to) });
  }

  @Post("profit/recalc")
  @RequirePermission("profit.manage")
  @HttpCode(202)
  async recalc(@CurrentUser() u: SessionUser, @Body() body: unknown) {
    const p = await this.profit.prepareRecalc(u, parseBody(recalcSchema, body ?? {}));
    return this.queue.enqueueProfitRecalc(u.tenantId, p.brandId, p.from, p.to);
  }

  @Post("profit/players/tag")
  @RequirePermission("profit.manage", "players.write")
  @HttpCode(200)
  tag(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parseBody(tagSchema, body);
    return this.profit.tagPlayers(req.user, b.playerIds, b.tag, req.ip);
  }

  // ------------------------------------------------------------------ tabelas de custo
  @Get("profit/costs")
  @RequirePermission("profit.read")
  listCosts(@CurrentUser() u: SessionUser) {
    return this.costs.list(u);
  }

  @Put("profit/costs/settings")
  @RequirePermission("profit.manage")
  putSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.costs.putSettings(req.user, body, req.ip);
  }

  @Post("profit/costs/:resource")
  @RequirePermission("profit.manage")
  @HttpCode(200)
  upsert(@Req() req: AuthedRequest, @Param("resource") resource: string, @Body() body: unknown) {
    return this.costs.upsert(req.user, resource, body, req.ip);
  }

  @Patch("profit/costs/providers/:id")
  @RequirePermission("profit.manage")
  patchProvider(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.costs.patchProvider(req.user, id, body, req.ip);
  }

  @Delete("profit/costs/:resource/:id")
  @RequirePermission("profit.manage")
  remove(@Req() req: AuthedRequest, @Param("resource") resource: string, @Param("id") id: string) {
    return this.costs.remove(req.user, resource, id, req.ip);
  }
}
