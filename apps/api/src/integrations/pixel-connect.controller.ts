import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { z } from "zod";
import { PixelConnectService } from "./pixel-connect.service.js";

const limit = { default: { limit: 30, ttl: 60_000 } };
const configureSchema = z.object({ origins: z.array(z.string().url()).max(30), recordingMinutes: z.number().int().min(0).max(60).optional() }).strict();

@Controller("brands/:brandId/caiyuan-pixel")
export class PixelConnectController {
  constructor(private readonly pixel: PixelConnectService) {}

  @Get()
  @RequirePermission("settings.manage")
  setup(@CurrentUser() user: SessionUser, @Param("brandId", ParseUUIDPipe) brandId: string) {
    return this.pixel.setup(user, brandId);
  }

  @Put()
  @RequirePermission("settings.manage")
  configure(@Req() req: AuthedRequest, @Param("brandId", ParseUUIDPipe) brandId: string, @Body() body: unknown) {
    const value = parseBody(configureSchema, body);
    return this.pixel.configure(req.user, brandId, value.origins, value.recordingMinutes ?? 0, req.ip);
  }
}

@Controller("public/pixel")
export class PublicPixelController {
  constructor(private readonly pixel: PixelConnectService) {}

  @Get("pixel.js")
  @Public()
  @Throttle(limit)
  @Header("Content-Type", "application/javascript; charset=utf-8")
  @Header("Cache-Control", "public, max-age=900")
  script() { return this.pixel.script(); }

  @Get("config")
  @Public()
  @Throttle(limit)
  recording(@Query("key") key: string, @Headers("origin") origin?: string) {
    return this.pixel.publicRecording(key ?? "", origin);
  }

  @Post("event")
  @Public()
  @HttpCode(200)
  @Throttle(limit)
  event(@Body() body: unknown, @Headers("origin") origin?: string) {
    return this.pixel.publicEvent(body, origin);
  }
}
