import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { SessionUser } from "@crm/shared";
import { can, CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, forbidden, parseBody } from "../common/http.js";
import { ANALYSIS_KINDS, AiAnalysesService, ownerAnalysisSchema, partnerAnalysisSchema, setupAnalysisSchema, setupScreenSchema, type AnalysisKind } from "./ai-analyses.js";
import { AiAgentsService } from "./ai-agents.js";

const limit = { default: { limit: 20, ttl: 60_000 } };

@Controller("ai/analyses")
export class AiAnalysesController {
  constructor(private readonly agents: AiAgentsService, private readonly analyses: AiAnalysesService) {}

  @Get("choices")
  choices(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string, @Query("kind") rawKind: string) {
    if (!ANALYSIS_KINDS.includes(rawKind as AnalysisKind)) throw badRequest("função de análise inválida");
    const kind = rawKind as AnalysisKind;
    if (kind === "setup_assistance" && user.role !== "owner" && user.role !== "admin") throw forbidden();
    if (kind === "owner_analysis" && !can(user, "dashboard.read")) throw forbidden();
    if (kind === "partner_analysis" && !can(user, "influencers.read")) throw forbidden();
    return this.agents.panelChoices(user, brandId, kind);
  }

  @Post(":id/owner")
  @RequirePermission("dashboard.read")
  @HttpCode(200)
  @Throttle(limit)
  owner(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.analyses.owner(req.user, id, parseBody(ownerAnalysisSchema, body), req.ip);
  }

  @Post(":id/partner")
  @RequirePermission("influencers.read")
  @HttpCode(200)
  @Throttle(limit)
  partner(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.analyses.partner(req.user, id, parseBody(partnerAnalysisSchema, body), req.ip);
  }

  @Post(":id/setup")
  @HttpCode(200)
  @Throttle(limit)
  setup(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.analyses.setup(req.user, id, parseBody(setupAnalysisSchema, body), req.ip);
  }

  @Post(":id/setup/screen")
  @HttpCode(200)
  @Throttle(limit)
  setupScreen(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.analyses.setupScreen(req.user, id, parseBody(setupScreenSchema, body), req.ip);
  }
}
