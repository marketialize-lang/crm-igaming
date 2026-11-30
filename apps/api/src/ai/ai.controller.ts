import { Body, Controller, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { tokenAccountSchema } from "./ai-tokens.js";
import { AI_LANGS, AiService, aiSettingsSchema } from "./ai.service.js";

const lang = z.enum(AI_LANGS);
const managerSchema = z.object({ lang: lang.optional(), brandId: z.string().uuid().optional() });
const askSchema = z.object({ question: z.string().trim().min(3).max(500), lang: lang.optional() });
const writeSchema = z.object({
  goal: z.string().trim().min(3).max(800),
  tone: z.enum(["amigavel", "profissional", "direto", "caloroso", "vip"]).default("amigavel"),
  channel: z.enum(["whatsapp", "email", "sms", "push", "popup"]).default("whatsapp"),
  langs: z.array(lang).min(1).max(4).default(["pt-BR", "en", "zh-CN"]),
  offer: z.string().trim().max(300).optional(),
});
const translateSchema = z.object({ text: z.string().trim().min(1).max(4000), target: lang, direction: z.enum(["incoming", "outgoing"]).default("incoming") });
const LIMIT = { default: { limit: 30, ttl: 60_000 } };

/** Agente de IA com chave propria (BYOK): configuracao, funcoes e acoes que dependem de aprovacao. */
@Controller("ai")
export class AiController {
  constructor(private readonly ai: AiService) {}

  @Get("status")
  @RequirePermission("players.read")
  status(@CurrentUser() u: SessionUser) {
    return this.ai.status(u);
  }

  @Get("settings")
  @RequirePermission("settings.manage")
  settings(@CurrentUser() u: SessionUser) {
    return this.ai.getSettings(u);
  }

  @Put("settings")
  @RequirePermission("settings.manage")
  putSettings(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.putSettings(req.user, parseBody(aiSettingsSchema, body), req.ip);
  }

  @Post("test")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @RequirePermission("settings.manage")
  test(@Req() req: AuthedRequest) {
    return this.ai.test(req.user, req.ip);
  }

  @Get("token-account")
  @RequirePermission("users.manage")
  async tokenAccount(@CurrentUser() u: SessionUser) {
    return { account: await this.ai.getTokenAccount(u) };
  }

  @Put("token-account")
  @RequirePermission("users.manage")
  putTokenAccount(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.putTokenAccount(req.user, parseBody(tokenAccountSchema, body), req.ip);
  }

  @Get("usage")
  @RequirePermission("settings.manage")
  usage(@CurrentUser() u: SessionUser) {
    return this.ai.usage(u);
  }

  @Post("manager")
  @HttpCode(200)
  @Throttle(LIMIT)
  @RequirePermission("players.write")
  manager(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.managerOfDay(req.user, parseBody(managerSchema, body), req.ip);
  }

  @Post("ask")
  @HttpCode(200)
  @Throttle(LIMIT)
  @RequirePermission("dashboard.read")
  ask(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.ask(req.user, parseBody(askSchema, body), req.ip);
  }

  @Post("write")
  @HttpCode(200)
  @Throttle(LIMIT)
  @RequirePermission("players.write")
  write(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.write(req.user, parseBody(writeSchema, body), req.ip);
  }

  @Post("translate")
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RequirePermission("players.write")
  translate(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.ai.translate(req.user, parseBody(translateSchema, body), req.ip);
  }

  @Get("actions")
  @RequirePermission("dashboard.read")
  actions(@CurrentUser() u: SessionUser) {
    return this.ai.listActions(u);
  }

  @Post("actions/:id/approve")
  @HttpCode(200)
  @RequirePermission("players.write")
  approve(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.ai.decide(req.user, id, "approve", req.ip);
  }

  @Post("actions/:id/reject")
  @HttpCode(200)
  @RequirePermission("players.write")
  reject(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.ai.decide(req.user, id, "reject", req.ip);
  }
}
