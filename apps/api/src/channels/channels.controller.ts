import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { ChannelsService, emailConfigSchema, emailTemplateSchema, popupConfigSchema, pushConfigSchema } from "./channels.service.js";

/** Canais gratuitos (e-mail, Web Push, pop-up): configuracao por casa, modelos de e-mail e relatorio por canal. */
@Controller()
export class ChannelsController {
  constructor(private readonly ch: ChannelsService) {}

  @Get("brands/:brandId/channels")
  @RequirePermission("settings.manage")
  config(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.ch.getConfig(u, brandId);
  }

  @Put("brands/:brandId/channels/email")
  @RequirePermission("settings.manage")
  email(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.ch.putEmail(req.user, brandId, parseBody(emailConfigSchema, body), req.ip);
  }

  @Post("brands/:brandId/channels/email/test")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  emailTest(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.ch.sendTest(u, brandId, parseBody(z.object({ to: z.string().email().max(254) }), body).to);
  }

  /** V11-8: revoga os tokens do site de um jogador (devolve a nova versao a assinar). */
  @Post("brands/:brandId/channels/site-tokens/:externalId/revoke")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  revokeTokens(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("externalId") externalId: string) {
    return this.ch.revokeSiteTokens(req.user, brandId, externalId, req.ip);
  }

  @Put("brands/:brandId/channels/push")
  @RequirePermission("settings.manage")
  push(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.ch.putPush(req.user, brandId, parseBody(pushConfigSchema, body), req.ip);
  }

  @Put("brands/:brandId/channels/popup")
  @RequirePermission("settings.manage")
  popup(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.ch.putPopup(req.user, brandId, parseBody(popupConfigSchema, body), req.ip);
  }

  @Get("brands/:brandId/email-templates")
  @RequirePermission("players.read")
  templates(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.ch.listTemplates(u, brandId);
  }

  @Post("brands/:brandId/email-templates")
  @RequirePermission("settings.manage")
  createTemplate(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.ch.createTemplate(u, brandId, parseBody(emailTemplateSchema, body));
  }

  @Patch("email-templates/:id")
  @RequirePermission("settings.manage")
  updateTemplate(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.ch.updateTemplate(u, id, parseBody(emailTemplateSchema.partial(), body));
  }

  @Delete("email-templates/:id")
  @HttpCode(204)
  @RequirePermission("settings.manage")
  async deleteTemplate(@CurrentUser() u: SessionUser, @Param("id") id: string): Promise<void> {
    await this.ch.deleteTemplate(u, id);
  }

  /** Relatorio por canal da casa (ultimos `days` dias; depositos ate `window` dias depois do envio). */
  @Get("brands/:brandId/channels/report")
  @RequirePermission("dashboard.read")
  report(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Query("days") days?: string, @Query("window") window?: string) {
    return this.ch.brandReport(u, brandId, Number(days ?? 30) || 30, Number(window ?? 7) || 7);
  }

  @Get("campaigns/:id/channels-report")
  @RequirePermission("dashboard.read")
  campaignReport(@CurrentUser() u: SessionUser, @Param("id") id: string, @Query("days") days?: string) {
    return this.ch.scopeReport(u, "campaign", id, Number(days ?? 7) || 7);
  }

  @Get("journeys/:id/channels-report")
  @RequirePermission("dashboard.read")
  journeyReport(@CurrentUser() u: SessionUser, @Param("id") id: string, @Query("days") days?: string) {
    return this.ch.scopeReport(u, "journey", id, Number(days ?? 7) || 7);
  }
}
