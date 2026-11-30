import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { MoneyService } from "./money.service.js";
import { DailyQueueService, outcomeSchema, reassignSchema } from "./daily-queue.service.js";
import { TeamCommissionService, teamRuleSchema } from "./team-commission.service.js";
import { ReportsService, subscriptionSchema } from "./reports.service.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v ? Number(v) : undefined);
const releaseSchema = z.object({ note: z.string().trim().min(3).max(1000) });

/** Fase 4 — camada de dinheiro (spec docs/specs/fase4-camada-de-dinheiro.md). Formatos no README. */
@Controller()
export class MoneyController {
  constructor(
    private readonly money: MoneyService,
    private readonly queue: DailyQueueService,
    private readonly team: TeamCommissionService,
    private readonly reports: ReportsService,
  ) {}

  // ------------------------------------------------------------------ fila do dia
  @Get("queue")
  @RequirePermission("queue.read")
  getQueue(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.queue.get(u, { userId: str(q.userId), day: str(q.day) });
  }

  @Get("queue/overview")
  @RequirePermission("teams.manage")
  overview(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.queue.overview(u, { day: str(q.day) });
  }

  @Post("queue/items/:id/outcome")
  @RequirePermission("queue.read")
  @HttpCode(200)
  outcome(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.queue.outcome(req.user, id, parseBody(outcomeSchema, body), req.ip);
  }

  @Post("queue/items/:id/reassign")
  @RequirePermission("teams.manage")
  @HttpCode(200)
  reassign(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.queue.reassign(req.user, id, parseBody(reassignSchema, body), req.ip);
  }

  // ------------------------------------------------------------------ painéis (dashboard.read)
  @Get("money/concentration")
  @RequirePermission("dashboard.read")
  concentration(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.concentration(u, { brandId: str(q.brandId), days: num(q.days) });
  }

  @Get("money/bonus-health")
  @RequirePermission("dashboard.read")
  bonusHealth(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.bonusHealth(u, { brandId: str(q.brandId), days: num(q.days) });
  }

  @Get("money/payments")
  @RequirePermission("dashboard.read")
  payments(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.payments(u, { brandId: str(q.brandId), hours: num(q.hours), days: num(q.days) });
  }

  @Get("money/chargebacks")
  @RequirePermission("dashboard.read")
  chargebacks(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.chargebacks(u, { brandId: str(q.brandId), days: num(q.days) });
  }

  @Get("money/withdrawals")
  @RequirePermission("dashboard.read")
  withdrawals(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.withdrawals(u, { brandId: str(q.brandId), days: num(q.days) });
  }

  @Get("money/cohorts")
  @RequirePermission("dashboard.read")
  cohorts(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.cohorts(u, {
      brandId: str(q.brandId), by: str(q.by), base: str(q.base), groupBy: str(q.groupBy), campaign: str(q.campaign),
      influencerId: str(q.influencerId), country: str(q.country), from: str(q.from), to: str(q.to),
    });
  }

  @Get("money/responsible-gaming")
  @RequirePermission("dashboard.read")
  rg(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.responsibleGaming(u, { brandId: str(q.brandId), days: num(q.days) });
  }

  @Get("money/alerts")
  @RequirePermission("dashboard.read")
  alerts(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.money.alerts(u, { brandId: str(q.brandId), kind: str(q.kind), open: str(q.open), limit: num(q.limit) });
  }

  @Post("money/alerts/:id/ack")
  @RequirePermission("dashboard.read")
  @HttpCode(200)
  ack(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.money.ackAlert(u, id);
  }

  // ------------------------------------------------------------------ jogo responsável e caçador de bônus
  @Post("players/:id/rg/release")
  @RequirePermission("rg.release")
  @HttpCode(200)
  releaseHarm(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.money.releaseHarm(req.user, id, parseBody(releaseSchema, body).note, req.ip);
  }

  @Post("players/:id/bonus-hunter/release")
  @RequirePermission("rg.release")
  @HttpCode(200)
  releaseHunter(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.money.releaseBonusHunter(req.user, id, parseBody(releaseSchema, body).note, req.ip);
  }

  // ------------------------------------------------------------------ 提成
  @Get("team-commission")
  @RequirePermission("queue.read")
  teamCommission(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.team.period(u, { period: str(q.period), brandId: str(q.brandId) });
  }

  @Get("team-commission/attributions")
  @RequirePermission("queue.read")
  attributions(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.team.attributions(u, { period: str(q.period), brandId: str(q.brandId), agentId: str(q.agentId), result: str(q.result) });
  }

  @Put("teams/:id/commission-rule")
  @RequirePermission("teams.manage")
  setRule(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.team.setRule(req.user, id, parseBody(teamRuleSchema, body), req.ip);
  }

  // ------------------------------------------------------------------ 日报
  @Get("reports/daily")
  @RequirePermission("dashboard.read")
  daily(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.reports.daily(u, { scope: str(q.scope), scopeId: str(q.scopeId), brandId: str(q.brandId), date: str(q.date), locale: str(q.locale) });
  }

  @Get("reports/daily/history")
  @RequirePermission("dashboard.read")
  history(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.reports.history(u, { userId: str(q.userId), limit: num(q.limit) });
  }

  @Get("reports/subscriptions")
  @RequirePermission("dashboard.read")
  subs(@CurrentUser() u: SessionUser) {
    return this.reports.listSubscriptions(u);
  }

  @Post("reports/subscriptions")
  @RequirePermission("dashboard.read")
  createSub(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.reports.createSubscription(req.user, parseBody(subscriptionSchema, body), req.ip);
  }

  @Delete("reports/subscriptions/:id")
  @RequirePermission("dashboard.read")
  deleteSub(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.reports.deleteSubscription(u, id);
  }
}
