import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { PixelService, pixelPutSchema, pixelTestSchema } from "./pixel.service.js";

/** Pixel da Meta por casa (spec fase 3 §7; docs/CONTRATO-META-CAPI.md). */
@Controller("brands/:id/pixel")
export class PixelController {
  constructor(private readonly pixel: PixelService) {}

  @Get()
  @RequirePermission("pixel.manage")
  get(@CurrentUser() user: SessionUser, @Param("id") brandId: string) {
    return this.pixel.getConfig(user, brandId);
  }

  @Put()
  @RequirePermission("pixel.manage")
  put(@Req() req: AuthedRequest, @Param("id") brandId: string, @Body() body: unknown) {
    return this.pixel.putConfig(req.user, brandId, parseBody(pixelPutSchema, body), req.ip);
  }

  @Post("test")
  @RequirePermission("pixel.manage")
  @HttpCode(202)
  test(@Req() req: AuthedRequest, @Param("id") brandId: string, @Body() body: unknown) {
    return this.pixel.sendTest(req.user, brandId, parseBody(pixelTestSchema, body ?? {}), req.ip);
  }

  @Get("log")
  @RequirePermission("pixel.manage")
  log(@CurrentUser() user: SessionUser, @Param("id") brandId: string, @Query() q: Record<string, unknown>) {
    return this.pixel.listLog(user, brandId, q);
  }

  @Post("log/:logId/resend")
  @RequirePermission("pixel.manage")
  @HttpCode(202)
  resend(@Req() req: AuthedRequest, @Param("id") brandId: string, @Param("logId") logId: string) {
    return this.pixel.resend(req.user, brandId, logId, req.ip);
  }

  @Get("health")
  @RequirePermission("pixel.manage")
  health(@CurrentUser() user: SessionUser, @Param("id") brandId: string) {
    return this.pixel.health(user, brandId);
  }
}
