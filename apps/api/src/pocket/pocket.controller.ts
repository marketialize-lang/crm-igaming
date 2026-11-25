import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, parseBody } from "../common/http.js";
import { PocketService, linkCodeSchema, linkPatchSchema, telegramSchema, ttsSchema, whatsappSchema } from "./pocket.service.js";

/** Configuracoes > Chefe no bolso (painel) e webhooks publicos dos canais (autenticados por segredo/assinatura, sem cookie). */
@Controller()
export class PocketController {
  constructor(private readonly svc: PocketService) {}

  @Get("pocket") @RequirePermission("profit.read")
  config(@CurrentUser() u: SessionUser) { return this.svc.getConfig(u); }
  @Put("pocket/telegram") @RequirePermission("users.manage")
  telegram(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.putTelegram(req.user, parseBody(telegramSchema, b), req.ip); }
  @Put("pocket/whatsapp") @RequirePermission("users.manage")
  whatsapp(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.putWhatsapp(req.user, parseBody(whatsappSchema, b), req.ip); }
  @Delete("pocket/channels/:channel") @RequirePermission("users.manage")
  removeChannel(@Req() req: AuthedRequest, @Param("channel") c: string) { return this.svc.deleteChannel(req.user, c, req.ip); }
  @Put("pocket/tts") @RequirePermission("users.manage")
  tts(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.putTts(req.user, parseBody(ttsSchema, b), req.ip); }
  @Post("pocket/link-code") @RequirePermission("profit.read") @HttpCode(200)
  linkCode(@Req() req: AuthedRequest, @Body() b: unknown) { return this.svc.createLinkCode(req.user, parseBody(linkCodeSchema, b), req.ip); }
  @Patch("pocket/links/:id") @RequirePermission("profit.read")
  patchLink(@Req() req: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.svc.patchLink(req.user, id, parseBody(linkPatchSchema, b), req.ip); }
  @Delete("pocket/links/:id") @RequirePermission("profit.read")
  deleteLink(@Req() req: AuthedRequest, @Param("id") id: string) { return this.svc.deleteLink(req.user, id, req.ip); }
  @Post("pocket/links/:id/test") @RequirePermission("profit.read") @HttpCode(200)
  test(@CurrentUser() u: SessionUser, @Param("id") id: string) { return this.svc.sendTest(u, id); }

  // ---- webhooks publicos (fora do CSRF: prefixo /public/)
  @Public() @Post("public/pocket/telegram/:hook") @HttpCode(200)
  async telegramHook(@Param("hook") hook: string, @Req() req: Request, @Body() b: unknown) {
    await this.svc.telegramWebhook(hook, req.headers["x-telegram-bot-api-secret-token"] as string | undefined, b);
    return { ok: true };
  }
  @Public() @Get("public/pocket/whatsapp/:hook") @Header("content-type", "text/plain")
  async whatsappVerify(@Param("hook") hook: string, @Query() q: Record<string, unknown>) {
    const c = await this.svc.whatsappVerify(hook, q);
    if (c === null) throw new ApiException(403, "forbidden", "verificacao recusada");
    return c;
  }
  @Public() @Post("public/pocket/whatsapp/:hook") @HttpCode(200)
  async whatsappHook(@Param("hook") hook: string, @Req() req: RawBodyRequest<Request>, @Body() b: unknown) {
    await this.svc.whatsappWebhook(hook, req.rawBody, req.headers["x-hub-signature-256"] as string | undefined, b);
    return { ok: true };
  }
}
