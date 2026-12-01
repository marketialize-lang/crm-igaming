import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import {
  InfluencersService,
  dealSchema,
  deliverySchema,
  fraudDecisionSchema,
  influencerCreateSchema,
  influencerPatchSchema,
  linkSchema,
  relinkSchema,
} from "./influencers.service.js";
import { CommissionService, commentSchema, paySchema, previewDealSchema } from "./commission.service.js";

import { StatementLinkService, statementLinkContest, statementLinkCreate, statementLinkRead } from "./statement-link.service.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Influenciadores (spec fase 3 §2–6). */
@Controller()
export class InfluencersController {
  constructor(private readonly inf: InfluencersService, private readonly comm: CommissionService, private readonly statementLinks: StatementLinkService) {}

  // ------------------------------------------------------------------ cadastro
  @Get("influencers")
  @RequirePermission("influencers.read")
  list(@CurrentUser() user: SessionUser, @Query() q: Record<string, unknown>) {
    return this.inf.list(user, { brandId: str(q.brandId), status: str(q.status), parentId: str(q.parentId), q: str(q.q) });
  }

  @Post("influencers")
  @RequirePermission("influencers.manage")
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.inf.create(req.user, parseBody(influencerCreateSchema, body), req.ip);
  }

  @Get("influencers/unknown-refs")
  @RequirePermission("influencers.read")
  unknownRefs(@CurrentUser() user: SessionUser, @Query("brandId") brandId?: string) {
    return this.inf.unknownRefs(user, str(brandId));
  }

  @Get("influencers/ranking")
  @RequirePermission("influencers.read")
  ranking(@CurrentUser() user: SessionUser, @Query() q: Record<string, unknown>) {
    return this.comm.ranking(user, { brandId: str(q.brandId), period: str(q.period), sort: str(q.sort) });
  }

  @Post("influencers/fraud-cases/:playerId/decision")
  @RequirePermission("influencers.approve")
  @HttpCode(200)
  decide(@Req() req: AuthedRequest, @Param("playerId") playerId: string, @Body() body: unknown) {
    return this.inf.decideFraud(req.user, playerId, parseBody(fraudDecisionSchema, body), req.ip);
  }

  @Get("influencers/:id")
  @RequirePermission("influencers.read")
  get(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.inf.get(user, id);
  }

  @Patch("influencers/:id")
  @RequirePermission("influencers.manage")
  update(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.inf.update(req.user, id, parseBody(influencerPatchSchema, body), req.ip);
  }

  @Get("influencers/:id/overview")
  @RequirePermission("influencers.read")
  overview(@CurrentUser() user: SessionUser, @Param("id") id: string, @Query("period") period?: string) {
    return this.comm.overview(user, id, str(period));
  }

  // ------------------------------------------------------------------ acordos
  @Get("influencers/:id/deals")
  @RequirePermission("influencers.read")
  deals(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.inf.deals(user, id);
  }

  @Post("influencers/:id/deals")
  @RequirePermission("influencers.manage")
  addDeal(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.inf.addDeal(req.user, id, parseBody(dealSchema, body), req.ip);
  }

  @Post("influencers/:id/deals/preview")
  @RequirePermission("influencers.read")
  @HttpCode(200)
  previewDeal(@CurrentUser() user: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.comm.previewDeal(user, id, parseBody(previewDealSchema, body));
  }

  // ------------------------------------------------------------------ links, entregas, vinculo
  @Get("influencers/:id/links")
  @RequirePermission("influencers.read")
  links(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.inf.listLinks(user, id);
  }

  @Post("influencers/:id/links")
  @RequirePermission("influencers.manage")
  addLink(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.inf.addLink(req.user, id, parseBody(linkSchema, body), req.ip);
  }

  @Post("influencers/:id/deliveries")
  @RequirePermission("influencers.manage")
  addDelivery(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.inf.addDelivery(req.user, id, parseBody(deliverySchema, body), req.ip);
  }

  @Get("influencers/:id/statement-link")
  @RequirePermission("influencers.approve")
  @Header("Cache-Control", "private, no-store")
  statementLink(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.statementLinks.status(user, id);
  }

  @Post("influencers/:id/statement-link")
  @RequirePermission("influencers.approve")
  @Header("Cache-Control", "private, no-store")
  createStatementLink(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.statementLinks.create(req.user, id, parseBody(statementLinkCreate, body).days, req.ip);
  }

  @Delete("influencers/:id/statement-link")
  @RequirePermission("influencers.approve")
  @HttpCode(204)
  revokeStatementLink(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.statementLinks.revoke(req.user, id, req.ip);
  }

  @Post("shared/influencer-statement")
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  readStatementLink(@Body() body: unknown) {
    return this.statementLinks.read(parseBody(statementLinkRead, body));
  }

  @Post("shared/influencer-statement/contest")
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  contestStatementLink(@Body() body: unknown) {
    return this.statementLinks.contest(parseBody(statementLinkContest, body));
  }

  @Get("influencers/:id/statements/:period")
  @RequirePermission("influencers.read")
  statementOf(@CurrentUser() user: SessionUser, @Param("id") id: string, @Param("period") period: string) {
    return this.comm.previewStatement(user, id, period);
  }

  @Post("players/:id/influencer")
  @RequirePermission("influencers.manage")
  @HttpCode(200)
  relink(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.inf.relink(req.user, id, parseBody(relinkSchema, body), req.ip);
  }

  // ------------------------------------------------------------------ por casa: selo, fraude, periodos
  @Get("brands/:id/influencers/quality")
  @RequirePermission("influencers.read")
  quality(@CurrentUser() user: SessionUser, @Param("id") brandId: string) {
    return this.comm.quality(user, brandId);
  }

  @Get("brands/:id/influencers/fraud-cases")
  @RequirePermission("influencers.read")
  fraudCases(@CurrentUser() user: SessionUser, @Param("id") brandId: string, @Query("status") status?: string) {
    const s = (["aberto", "confirmado", "descartado", "todos"] as const).find((x) => x === status) ?? "aberto";
    return this.inf.fraudCases(user, brandId, s);
  }

  @Get("brands/:id/commission/periods")
  @RequirePermission("influencers.read")
  periods(@CurrentUser() user: SessionUser, @Param("id") brandId: string) {
    return this.comm.periods(user, brandId);
  }

  @Get("brands/:id/commission/periods/:period")
  @RequirePermission("influencers.read")
  period(@CurrentUser() user: SessionUser, @Param("id") brandId: string, @Param("period") period: string) {
    return this.comm.statementsOfPeriod(user, brandId, period);
  }

  @Post("brands/:id/commission/periods/:period/close")
  @RequirePermission("influencers.approve")
  @HttpCode(200)
  close(@Req() req: AuthedRequest, @Param("id") brandId: string, @Param("period") period: string) {
    return this.comm.closePeriod(req.user, req.user.tenantId, brandId, period, { ip: req.ip });
  }

  @Get("brands/:id/commission/periods/:period/payouts.csv")
  @RequirePermission("influencers.pay")
  async payouts(@Req() req: AuthedRequest, @Param("id") brandId: string, @Param("period") period: string, @Res() res: Response) {
    await this.comm.payoutsCsv(req.user, brandId, period, res, req.ip);
  }

  // ------------------------------------------------------------------ extrato
  @Get("commission/statements/:id")
  @RequirePermission("influencers.read")
  statement(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.comm.getStatement(user, id);
  }

  @Get("commission/statements/:id/verify")
  @RequirePermission("influencers.read")
  verify(@CurrentUser() user: SessionUser, @Param("id") id: string) {
    return this.comm.verify(user, id);
  }

  @Get("commission/statements/:id/export.csv")
  @RequirePermission("influencers.read")
  async statementCsv(@Req() req: AuthedRequest, @Param("id") id: string, @Res() res: Response) {
    await this.comm.statementCsv(req.user, id, res, req.ip);
  }

  @Post("commission/statements/:id/approve")
  @RequirePermission("influencers.approve")
  @HttpCode(200)
  approve(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.comm.approve(req.user, id, req.ip);
  }

  @Post("commission/statements/:id/pay")
  @RequirePermission("influencers.pay")
  @HttpCode(200)
  pay(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.comm.pay(req.user, id, parseBody(paySchema, body), req.ip);
  }

  @Post("commission/statements/:id/contest")
  @RequirePermission("influencers.manage")
  @HttpCode(200)
  contest(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.comm.contest(req.user, id, parseBody(commentSchema, body).comment, req.ip);
  }

  @Post("commission/statements/:id/resolve")
  @RequirePermission("influencers.manage")
  @HttpCode(200)
  resolve(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.comm.resolve(req.user, id, parseBody(commentSchema, body).comment, req.ip);
  }
}
