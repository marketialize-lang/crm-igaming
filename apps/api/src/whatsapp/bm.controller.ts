import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { BmService, bmConnectSchema, bmPatchSchema, bmPricingSchema, bmTemplateCreateSchema } from "./bm.service.js";

/** BM de disparo (WABA do proprio dono): conectar, re-sincronizar, modelos da Meta, tabela de precos e painel. */
@Controller()
export class BmController {
  constructor(private readonly bm: BmService) {}

  @Get("brands/:brandId/wa/bms")
  @RequirePermission("settings.manage")
  list(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.bm.list(u, brandId);
  }

  @Post("brands/:brandId/wa/bms")
  @RequirePermission("settings.manage")
  connect(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.bm.connect(req.user, brandId, parseBody(bmConnectSchema, body), req.ip);
  }

  @Get("wa/bms/:id")
  @RequirePermission("settings.manage")
  get(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.bm.get(u, id);
  }

  @Patch("wa/bms/:id")
  @RequirePermission("settings.manage")
  update(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.bm.update(req.user, id, parseBody(bmPatchSchema, body), req.ip);
  }

  @Delete("wa/bms/:id")
  @HttpCode(204)
  @RequirePermission("settings.manage")
  async remove(@Req() req: AuthedRequest, @Param("id") id: string): Promise<void> {
    await this.bm.remove(req.user, id, req.ip);
  }

  /** Re-sincronizar: valida o token, atualiza numeros (qualidade/tier) e modelos. */
  @Post("wa/bms/:id/sync")
  @HttpCode(202)
  @RequirePermission("settings.manage")
  sync(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.bm.resync(u, id);
  }

  @Put("wa/bms/:id/pricing")
  @RequirePermission("settings.manage")
  pricing(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.bm.setPricing(req.user, id, parseBody(bmPricingSchema, body), req.ip);
  }

  @Get("wa/bms/:id/dashboard")
  @RequirePermission("dashboard.read")
  dashboard(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.bm.dashboard(u, id);
  }

  @Get("wa/bms/:id/templates")
  @RequirePermission("players.read")
  templates(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.bm.listTemplates(u, id);
  }

  @Post("wa/bms/:id/templates")
  @RequirePermission("settings.manage")
  createTemplate(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.bm.createTemplate(req.user, id, parseBody(bmTemplateCreateSchema, body), req.ip);
  }

  /** Atualiza o status dos modelos (aprovado/recusado + motivo) na Meta. */
  @Post("wa/bms/:id/templates/sync")
  @HttpCode(202)
  @RequirePermission("settings.manage")
  syncTemplates(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.bm.resync(u, id);
  }
}
