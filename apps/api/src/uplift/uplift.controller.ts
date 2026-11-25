import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { notFound, parseBody } from "../common/http.js";
import { UpliftService, settingsSchema } from "./uplift.service.js";
import { FreeRoundsService, compareSchema } from "./free-rounds.service.js";
import { OutboundActionsService, endpointBody } from "./actions.service.js";
import { AutomationCopyService, copySchema } from "./copy.service.js";

/** V15-19: id invalido vira 404 (antes: Number("x") = NaN -> erro 500 no banco). */
const parseLogId = (id: string): number => { if (!/^\d{1,15}$/.test(id)) throw notFound("registro"); return Number(id); };
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const controlsSchema = z.object({ controlPct: z.number().min(0).max(50).nullable().optional(), autoPause: z.boolean().nullable().optional() });
const variantsSchema = z.object({ variants: z.array(z.object({ bonusId: z.string().uuid(), capPct: z.number().min(1).max(100).nullable().optional() })).max(10) });
const suppressSchema = z.object({ segments: z.array(z.string().max(200)).max(500).optional() });


/** Motores 2 e 3 (prova de lucro, piloto automatico, bonus desperdicado) + rodadas gratis. Ler: profit.read; alterar: profit.manage. */
@Controller()
export class UpliftController {
  constructor(private readonly svc: UpliftService, private readonly fr: FreeRoundsService, private readonly actions: OutboundActionsService, private readonly copy: AutomationCopyService) {}

  @Get("uplift/settings") @RequirePermission("profit.read")
  settings(@CurrentUser() u: SessionUser) { return this.svc.getSettings(u); }
  @Put("uplift/settings") @RequirePermission("profit.manage")
  putSettings(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.putSettings(req.user, parseBody(settingsSchema, b), req.ip); }

  @Get("uplift/proof") @RequirePermission("profit.read")
  proof(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.svc.proof(u, str(q.brandId)); }
  @Put("uplift/automations/:id/controls") @RequirePermission("profit.manage")
  controls(@Req() req: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.svc.setControls(req.user, id, parseBody(controlsSchema, b), req.ip); }
  @Post("uplift/run") @RequirePermission("profit.manage") @HttpCode(200)
  async run(@CurrentUser() u: SessionUser) { return { ran: await this.svc.runTenant(u.tenantId, true) }; }

  // ------------------------------------------------------------------ levar automacao provada para outras casas (rascunho, re-medicao obrigatoria)
  @Post("uplift/automations/:id/copy/preview") @RequirePermission("profit.manage") @HttpCode(200)
  copyPreview(@CurrentUser() u: SessionUser, @Param("id") id: string, @Body() b: unknown) { return this.copy.preview(u, id, parseBody(copySchema, b).brandIds); }
  @Post("uplift/automations/:id/copy") @RequirePermission("profit.manage") @HttpCode(200)
  copyDo(@Req() req: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.copy.copy(req.user, id, parseBody(copySchema, b).brandIds, req.ip); }
  @Get("uplift/automations/:id/copies") @RequirePermission("profit.read")
  copiesOf(@CurrentUser() u: SessionUser, @Param("id") id: string) { return this.copy.copies(u, id); }
  @Get("uplift/copies") @RequirePermission("profit.read")
  copiesAll(@CurrentUser() u: SessionUser) { return this.copy.copies(u); }

  @Get("uplift/variants/:campaignId") @RequirePermission("profit.read")
  variants(@CurrentUser() u: SessionUser, @Param("campaignId") id: string) { return this.svc.getVariants(u, id); }
  @Put("uplift/variants/:campaignId") @RequirePermission("profit.manage")
  setVariants(@Req() req: AuthedRequest, @Param("campaignId") id: string, @Body() b: unknown) { return this.svc.setVariants(req.user, id, parseBody(variantsSchema, b).variants, req.ip); }
  @Post("uplift/variants/:campaignId/reallocate") @RequirePermission("profit.manage") @HttpCode(200)
  realloc(@CurrentUser() u: SessionUser, @Param("campaignId") id: string) { return this.svc.reallocateNow(u, id); }

  @Get("uplift/waste") @RequirePermission("profit.read")
  waste(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.svc.waste(u, str(q.brandId)); }
  @Post("uplift/waste/suppress") @RequirePermission("profit.manage") @HttpCode(200)
  suppress(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.suppressSegments(req.user, parseBody(suppressSchema, b ?? {}).segments, req.ip); }
  @Get("uplift/rules") @RequirePermission("profit.read")
  rules(@CurrentUser() u: SessionUser) { return this.svc.listRules(u); }
  @Post("uplift/rules") @RequirePermission("profit.manage")
  createRule(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.createRule(req.user, parseBody(UpliftService.ruleSchema, b), req.ip); }
  @Patch("uplift/rules/:id") @RequirePermission("profit.manage")
  patchRule(@Req() req: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.svc.patchRule(req.user, id, parseBody(UpliftService.ruleSchema, b), req.ip); }
  @Delete("uplift/rules/:id") @RequirePermission("profit.manage")
  delRule(@Req() req: AuthedRequest, @Param("id") id: string) { return this.svc.patchRule(req.user, id, { active: false }, req.ip); }

  @Get("uplift/log") @RequirePermission("profit.read")
  log(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.svc.logList(u, Number(q.limit) || 100); }
  @Post("uplift/log/:id/undo") @RequirePermission("profit.manage") @HttpCode(200)
  undo(@Req() req: AuthedRequest, @Param("id") id: string) { return this.svc.undo(req.user, parseLogId(id), req.ip); }

  // ------------------------------------------------------------------ rodadas gratis
  @Get("free-rounds/games") @RequirePermission("profit.read")
  games(@CurrentUser() u: SessionUser) { return this.fr.games(u); }
  @Get("free-rounds/compare") @RequirePermission("profit.read")
  compare(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.fr.compare(u, parseBody(compareSchema, q)); }

  @Get("brands/:brandId/actions-endpoint") @RequirePermission("profit.manage")
  getEndpoint(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) { return this.actions.getEndpoint(u, brandId); }
  @Put("brands/:brandId/actions-endpoint") @RequirePermission("profit.manage")
  putEndpoint(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() b: unknown) { return this.actions.putEndpoint(req.user, brandId, parseBody(endpointBody, b), req.ip); }
  @Get("actions") @RequirePermission("profit.read")
  actionsList(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.actions.list(u, str(q.brandId)); }
  @Post("actions/:id/retry") @RequirePermission("profit.manage") @HttpCode(200)
  retry(@CurrentUser() u: SessionUser, @Param("id") id: string) { return this.actions.retry(u, id); }
}
