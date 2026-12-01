import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { agentSchema, AiAgentsService, conversationRunSchema, factorySchema, houseRulesSchema, knowledgeSchema } from "./ai-agents.js";
import { AGENT_EXAMPLES, AGENT_MANUALS } from "./ai-training.js";

@Controller("ai")
export class AiAgentsController {
  constructor(private readonly agents: AiAgentsService) {}

  @Get("agents")
  @RequirePermission("settings.manage")
  list(@CurrentUser() user: SessionUser) {
    return this.agents.list(user);
  }

  @Get("agents/choices")
  @RequirePermission("players.write")
  choices(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string) {
    return this.agents.choices(user, brandId);
  }

  @Get("agents/:id/versions")
  @RequirePermission("settings.manage")
  versions(@CurrentUser() user: SessionUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.agents.versions(user, id);
  }

  @Post("agents")
  @RequirePermission("settings.manage")
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.agents.save(req.user, parseBody(agentSchema, body), undefined, req.ip);
  }

  @Patch("agents/:id")
  @RequirePermission("settings.manage")
  update(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.save(req.user, parseBody(agentSchema, body), id, req.ip);
  }

  @Post("agents/factory")
  @RequirePermission("settings.manage")
  factory(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.agents.installFactory(req.user, parseBody(factorySchema, body).brandId, req.ip);
  }

  @Get("agents/guides")
  @RequirePermission("settings.manage")
  guides() { return { manuals: AGENT_MANUALS, examples: AGENT_EXAMPLES }; }

  @Get("agents/health")
  @RequirePermission("settings.manage")
  health(@CurrentUser() user: SessionUser) { return this.agents.health(user); }

  @Get("agents/house-rules")
  @RequirePermission("settings.manage")
  houseRules(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string) {
    return this.agents.houseRules(user, brandId);
  }

  @Put("agents/house-rules")
  @RequirePermission("settings.manage")
  saveHouseRules(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.agents.saveHouseRules(req.user, parseBody(houseRulesSchema, body), req.ip);
  }

  @Get("agents/knowledge")
  @RequirePermission("settings.manage")
  knowledge(@CurrentUser() user: SessionUser, @Query("brandId", ParseUUIDPipe) brandId: string) {
    return this.agents.knowledge(user, brandId);
  }

  @Post("agents/knowledge")
  @RequirePermission("settings.manage")
  addKnowledge(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.agents.saveKnowledge(req.user, parseBody(knowledgeSchema, body), undefined, req.ip);
  }

  @Patch("agents/knowledge/:id")
  @RequirePermission("settings.manage")
  editKnowledge(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.saveKnowledge(req.user, parseBody(knowledgeSchema, body), id, req.ip);
  }

  @Post("agents/:id/conversation")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequirePermission("players.write")
  runConversation(@Req() req: AuthedRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.agents.runConversation(req.user, id, parseBody(conversationRunSchema, body), req.ip);
  }
}
