import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../../auth/permissions.js";
import { parseBody } from "../../common/http.js";
import { SmsService, smsConfigSchema, smsCostsSchema, smsEstimateSchema } from "./sms.service.js";
import { ChannelsService } from "../channels.service.js";

/** Canal SMS (provedor do dono): configuracao, tabela de custo, estimativa, opt-out e webhook assinado de recibos. */
@Controller()
export class SmsController {
  constructor(private readonly sms: SmsService, private readonly channels: ChannelsService) {}

  @Put("brands/:brandId/channels/sms")
  @RequirePermission("settings.manage")
  put(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.channels.putSms(req.user, brandId, parseBody(smsConfigSchema, body), req.ip);
  }

  @Post("brands/:brandId/channels/sms/test")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  test(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.channels.sendSmsTest(req.user, brandId, parseBody(z.object({ to: z.string().trim().min(8).max(20), text: z.string().trim().min(1).max(400).default("CRM SMS test") }), body));
  }

  @Post("brands/:brandId/channels/sms/webhook-secret")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  rotate(@Req() req: AuthedRequest, @Param("brandId") brandId: string) {
    return this.sms.rotateWebhookSecret(req.user, brandId, req.ip);
  }

  @Get("brands/:brandId/channels/sms/costs")
  @RequirePermission("settings.manage")
  costs(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.sms.getCosts(u, brandId);
  }

  @Put("brands/:brandId/channels/sms/costs")
  @RequirePermission("settings.manage")
  putCosts(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sms.putCosts(req.user, brandId, parseBody(smsCostsSchema, body), req.ip);
  }

  @Post("brands/:brandId/channels/sms/estimate")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  estimate(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sms.estimate(u, brandId, parseBody(smsEstimateSchema, body));
  }

  @Get("brands/:brandId/channels/sms/optouts")
  @RequirePermission("settings.manage")
  optouts(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) {
    return this.sms.listOptOuts(u, brandId);
  }

  @Post("brands/:brandId/channels/sms/optouts")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  addOptOut(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sms.addOptOut(req.user, brandId, parseBody(z.object({ phone: z.string().trim().min(8).max(20) }), body).phone, req.ip);
  }

  @Delete("brands/:brandId/channels/sms/optouts/:id")
  @RequirePermission("settings.manage")
  removeOptOut(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("id") id: string) {
    return this.sms.removeOptOut(req.user, brandId, id, req.ip);
  }

  /** Recibos de entrega e respostas (PARAR/STOP) do provedor. Assinado: x-timestamp + x-signature = sha256=HMAC(segredo, "{ts}.{corpo}"). */
  @Public()
  @Post("public/sms/:brandId/receipt")
  @HttpCode(200)
  receipt(@Req() req: AuthedRequest & { headers: Record<string, string | string[] | undefined>; rawBody?: Buffer; body: unknown }, @Param("brandId") brandId: string) {
    return this.sms.handleWebhook(brandId, req.headers, req.rawBody, req.body);
  }
}
