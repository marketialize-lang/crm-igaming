import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, parseBody } from "../common/http.js";
import {
  WaService, accountCreateSchema, accountPatchSchema, convPatchSchema, optInSchema, optOutSchema, pauseSchema, replySchema, riskSchema, templatePatchSchema, templateSchema,
} from "./wa.service.js";

/** WhatsApp (contrato docs/CONTRATO-WHATSAPP.md): numeros, modelos, politica, Pausar tudo, caixa de entrada, opt-out/opt-in. */
@Controller()
export class WaController {
  constructor(private readonly wa: WaService) {}

  // ---- numeros
  @Get("brands/:brandId/wa/accounts")
  @RequirePermission("settings.manage")
  accounts(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.wa.listAccounts(u, brandId);
  }

  @Post("brands/:brandId/wa/accounts")
  @RequirePermission("settings.manage")
  createAccount(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.wa.createAccount(req.user, brandId, parseBody(accountCreateSchema, body), req.ip);
  }

  @Patch("wa/accounts/:id")
  @RequirePermission("settings.manage")
  updateAccount(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.updateAccount(req.user, id, parseBody(accountPatchSchema, body), req.ip);
  }

  @Post("wa/accounts/:id/accept-risk")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  acceptRisk(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.acceptRisk(req.user, id, parseBody(riskSchema, body), req.ip);
  }

  @Delete("wa/accounts/:id")
  @HttpCode(204)
  @RequirePermission("settings.manage")
  async removeAccount(@Req() req: AuthedRequest, @Param("id") id: string): Promise<void> {
    await this.wa.removeAccount(req.user, id, req.ip);
  }

  @Post("wa/accounts/:id/connect")
  @HttpCode(202)
  @RequirePermission("settings.manage")
  connect(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.accountCommand(u, id, "connect");
  }

  @Post("wa/accounts/:id/logout")
  @HttpCode(202)
  @RequirePermission("settings.manage")
  logout(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.accountCommand(u, id, "logout");
  }

  @Post("wa/accounts/:id/templates/sync")
  @HttpCode(202)
  @RequirePermission("settings.manage")
  sync(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.accountCommand(u, id, "sync");
  }

  @Get("wa/accounts/:id/qr")
  @RequirePermission("settings.manage")
  qr(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.qr(u, id);
  }

  @Get("wa/accounts/:id/meta-templates")
  @RequirePermission("settings.manage")
  metaTemplates(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.metaTemplates(u, id);
  }

  @Get("brands/:brandId/wa/health")
  @RequirePermission("dashboard.read")
  health(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Query("days") days?: string) {
    return this.wa.health(u, brandId, Number(days ?? 7) || 7);
  }

  // ---- modelos
  @Get("brands/:brandId/templates")
  @RequirePermission("players.read")
  templates(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.wa.listTemplates(u, brandId);
  }

  @Post("brands/:brandId/templates")
  @RequirePermission("settings.manage")
  createTemplate(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.wa.createTemplate(u, brandId, parseBody(templateSchema, body));
  }

  @Patch("templates/:id")
  @RequirePermission("settings.manage")
  updateTemplate(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.updateTemplate(u, id, parseBody(templatePatchSchema, body));
  }

  // ---- politica e pausa
  @Get("brands/:brandId/wa/policy")
  @RequirePermission("settings.manage")
  policy(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.wa.getPolicy(u, brandId);
  }

  @Put("brands/:brandId/wa/policy")
  @RequirePermission("settings.manage")
  setPolicy(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.wa.setPolicy(req.user, brandId, body, req.ip);
  }

  @Post("brands/:brandId/automation/pause")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  pause(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.wa.pause(req.user, [brandId], parseBody(pauseSchema, body ?? {}).reason, req.ip);
  }

  @Post("brands/:brandId/automation/resume")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  resume(@Req() req: AuthedRequest, @Param("brandId") brandId: string) {
    return this.wa.resume(req.user, [brandId], req.ip);
  }

  /** "Pausar tudo" de todas as casas que o usuario ve. */
  @Post("automation/pause-all")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  pauseAll(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.wa.pause(req.user, "all", parseBody(pauseSchema, body ?? {}).reason, req.ip);
  }

  @Post("automation/resume-all")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  resumeAll(@Req() req: AuthedRequest) {
    return this.wa.resume(req.user, "all", req.ip);
  }

  // ---- caixa de entrada
  @Get("wa/conversations")
  @RequirePermission("players.read")
  conversations(@CurrentUser() u: SessionUser, @Query() q: Record<string, string>) {
    for (const stamp of [q.from, q.to]) if (stamp && (!Number.isFinite(Date.parse(stamp)) || !/^\d{4}-\d{2}-\d{2}T/.test(stamp))) throw badRequest("data inválida para o filtro de conversas");
    if (q.from && q.to && q.from > q.to) throw badRequest("o início do período deve ser anterior ao fim");
    return this.wa.listConversations(u, {
      brandId: q.brandId && q.brandId !== "all" ? q.brandId : undefined, status: q.status, assigneeId: q.assigneeId,
      unread: q.unread === "1", cursor: q.cursor, limit: q.limit ? Number(q.limit) : undefined, from: q.from, to: q.to,
    });
  }

  @Get("wa/conversations/:id/messages")
  @RequirePermission("players.read")
  messages(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.messages(u, id);
  }

  @Post("wa/conversations/:id/reply")
  @HttpCode(202)
  @RequirePermission("players.write")
  reply(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.reply(u, id, parseBody(replySchema, body).text);
  }

  @Post("wa/conversations/:id/read")
  @HttpCode(200)
  @RequirePermission("players.write")
  read(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.wa.markRead(u, id);
  }

  @Patch("wa/conversations/:id")
  @RequirePermission("players.write")
  patchConversation(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.patchConversation(u, id, parseBody(convPatchSchema, body));
  }

  // ---- opt-out / opt-in
  @Post("players/:id/opt-out")
  @HttpCode(200)
  @RequirePermission("players.write")
  optOut(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.optOut(req.user, id, parseBody(optOutSchema, body ?? {}).reason, req.ip);
  }

  @Post("players/:id/opt-in")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  optIn(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wa.optIn(req.user, id, parseBody(optInSchema, body), req.ip);
  }

  @Get("brands/:brandId/wa/opt-in-requests")
  @RequirePermission("players.read")
  optInRequests(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.wa.optInRequests(u, brandId);
  }
}
