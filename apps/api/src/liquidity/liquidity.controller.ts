import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { balanceSchema, channelCreateSchema, channelPatchSchema, LiquidityService, payoutSettingsSchema, topupSchema } from "./liquidity.service.js";

const defaultsSchema = z.object({ brandId: z.string().uuid() }).transform((b) => b.brandId);
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v !== "" ? Number(v) : undefined);

/** Radar de liquidez de saque. Ler (saldos, limites, recargas): profit.read (dono, admin e gestor; V15-5). Cadastrar canais, informar saldo, registrar recarga e configurar: settings.manage (dono, admin e gestor). */
@Controller()
export class LiquidityController {
  constructor(private readonly liq: LiquidityService) {}

  @Get("payout/radar")
  @RequirePermission("profit.read")
  radar(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.liq.radar(u, { brandId: str(q.brandId), promoPct: num(q.promoPct), offline: str(q.offline)?.split(",").filter(Boolean), days: num(q.days) });
  }

  @Get("payout/settings")
  @RequirePermission("profit.read")
  settings(@CurrentUser() u: SessionUser) {
    return this.liq.getSettings(u);
  }

  @Put("payout/settings")
  @RequirePermission("settings.manage")
  putSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.liq.putSettings(req.user, parseBody(payoutSettingsSchema, body), req.ip);
  }

  @Post("payout/channels")
  @RequirePermission("settings.manage")
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.liq.createChannel(req.user, parseBody(channelCreateSchema, body), req.ip);
  }

  @Post("payout/channels/defaults")
  @RequirePermission("settings.manage")
  @HttpCode(200)
  defaults(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.liq.createDefaults(req.user, parseBody(defaultsSchema, body), req.ip);
  }

  @Patch("payout/channels/:id")
  @RequirePermission("settings.manage")
  patch(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.liq.patchChannel(req.user, id, parseBody(channelPatchSchema, body), req.ip);
  }

  @Delete("payout/channels/:id")
  @RequirePermission("settings.manage")
  remove(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.liq.deleteChannel(req.user, id, req.ip);
  }

  @Post("payout/channels/:id/balance")
  @RequirePermission("settings.manage")
  @HttpCode(200)
  balance(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.liq.setBalance(req.user, id, parseBody(balanceSchema, body), req.ip);
  }

  @Post("payout/channels/:id/topups")
  @RequirePermission("settings.manage")
  topup(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.liq.addTopup(req.user, id, parseBody(topupSchema, body), req.ip);
  }

  @Get("payout/channels/:id/topups")
  @RequirePermission("profit.read")
  topups(@CurrentUser() u: SessionUser, @Param("id") id: string) {
    return this.liq.listTopups(u, id);
  }
}
