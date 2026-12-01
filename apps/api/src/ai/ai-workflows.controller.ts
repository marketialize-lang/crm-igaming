import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, parseBody } from "../common/http.js";
import { AiAgentsService } from "./ai-agents.js";
import { AiMediaService, brandVisualSchema, imageSchema, mediaDecisionSchema } from "./ai-media.js";
import { AiWorkflowsService, campaignDraftSchema, decisionSchema, gamificationPlanSchema, operationReviewSchema } from "./ai-workflows.js";

const workflowKinds = ["campaign", "image", "operation", "gamification"] as const;
const limit = { default: { limit: 10, ttl: 60_000 } };

@Controller("ai")
@RequirePermission("settings.manage")
export class AiWorkflowsController {
  constructor(private readonly workflows: AiWorkflowsService, private readonly agents: AiAgentsService, private readonly media: AiMediaService) {}

  @Get("workflows/choices")
  choices(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string, @Query("kind") rawKind: string) {
    const kind = rawKind as typeof workflowKinds[number];
    if (!workflowKinds.includes(kind)) throw badRequest("função inválida");
    return this.agents.panelChoices(user, brandId, kind);
  }

  @Post("agents/:id/campaign-draft")
  @Throttle(limit)
  campaign(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.workflows.campaign(req.user, id, parseBody(campaignDraftSchema, body), req.ip);
  }

  @Get("campaign-drafts/approved")
  approvedCampaigns(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string) {
    return this.workflows.approvedCampaigns(user, brandId);
  }

  @Get("operations/tasks")
  tasks(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string) {
    return this.workflows.tasks(user, brandId);
  }

  @Post("campaign-drafts/:id/decision")
  @HttpCode(200)
  decision(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.workflows.decideCampaign(req.user, id, parseBody(decisionSchema, body).approve, req.ip);
  }

  @Post("agents/:id/operations-review")
  @HttpCode(200)
  @Throttle(limit)
  operations(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.workflows.reviewOperations(req.user, id, parseBody(operationReviewSchema, body), req.ip);
  }

  @Post("agents/:id/gamification-plan")
  @HttpCode(200)
  @Throttle(limit)
  gamification(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.workflows.gamificationPlan(req.user, id, parseBody(gamificationPlanSchema, body), req.ip);
  }

  @Get("media")
  library(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string, @Query("channels") channels?: string) {
    return this.media.list(user, brandId, channels);
  }

  @Get("media/:id/versions")
  versions(@CurrentUser() user: SessionUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.media.versions(user, id);
  }

  @Post("media/:id/decision")
  @HttpCode(200)
  decideMedia(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.media.decide(req.user, id, parseBody(mediaDecisionSchema, body), req.ip);
  }

  @Post("media/:id/restore")
  @HttpCode(201)
  restoreMedia(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.media.restore(req.user, id, req.ip);
  }

  @Get("media/:id")
  async asset(@CurrentUser() user: SessionUser, @Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const image = await this.media.file(user, id);
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).type("image/png").send(image);
  }

  @Get("visuals/:brandId")
  visuals(@CurrentUser() user: SessionUser, @Param("brandId", ParseUUIDPipe) brandId: string) {
    return this.media.visuals(user, brandId);
  }

  @Put("visuals/:brandId")
  updateVisuals(@Req() req: AuthedRequest, @Param("brandId", ParseUUIDPipe) brandId: string, @Body() body: unknown) {
    return this.media.saveVisuals(req.user, brandId, parseBody(brandVisualSchema, body), req.ip);
  }

  @Post("agents/:id/images")
  @Throttle({ default: { limit: 4, ttl: 60_000 } })
  generateImage(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.media.generate(req.user, id, parseBody(imageSchema, body), req.ip);
  }
}

/** Signed, expiring image fetch for Meta Cloud. The bearer capability is scoped to one approved WhatsApp asset. */
@Controller("public/whatsapp/media")
export class AiMediaPublicController {
  constructor(private readonly media: AiMediaService) {}

  @Public()
  @Get(":id")
  async file(@Param("id", ParseUUIDPipe) id: string, @Query("token") token: string | undefined, @Res() res: Response) {
    const image = await this.media.publicMediaFile(id, token);
    res.set({ "Cache-Control": "private, no-store, max-age=0", "X-Content-Type-Options": "nosniff", "Content-Length": String(image.length) }).type("image/png").send(image);
  }
}
