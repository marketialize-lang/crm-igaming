import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { Public } from "../auth/permissions.js";
import { ApiException, parseBody } from "../common/http.js";
import { ChannelsService } from "./channels.service.js";
import { GamesService } from "../games/games.service.js";
import { verifyPlayerToken } from "./site-token.js";
import { FreeMissionsService } from "../missions/free-missions.service.js";

const subscribeSchema = z.object({
  subscription: z.object({ endpoint: z.string().url().max(2048), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }) }),
  userAgent: z.string().max(300).optional(),
  language: z.string().max(10).optional(),
});

/**
 * API publica para o SITE da casa (chamada pelo navegador do jogador). CORS aberto (ver bootstrap) e sem cookie/CSRF:
 *   X-Brand-Key: chave publica da casa
 *   Authorization: Bearer <token do jogador assinado pelo servidor da casa com HMAC-SHA256>   (veja site-token.ts / apps/site-sdk)
 */
@Controller("public/site")
export class SiteController {
  constructor(private readonly ch: ChannelsService, private readonly games: GamesService, private readonly missions: FreeMissionsService) {}

  private async auth(req: Request, needPlayer: true): Promise<{ tenantId: string; brandId: string; externalId: string; tokenVersion: number; missionClaims: import("./site-token.js").SiteMissionClaim[] }>;
  private async auth(req: Request, needPlayer: false): Promise<{ tenantId: string; brandId: string }>;
  private async auth(req: Request, needPlayer: boolean) {
    const pub = String(req.headers["x-brand-key"] ?? "") || undefined;
    const k = await this.ch.siteKey(pub, (req.ip ?? "?").replace(/^::ffff:/, ""));
    if (!needPlayer) return { tenantId: k.tenantId, brandId: k.brandId };
    const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""));
    const c = verifyPlayerToken(k.secret, pub!, bearer?.[1]);
    if (!c.ok) throw new ApiException(401, `token_${c.reason}`, "token do jogador invalido ou expirado");
    return { tenantId: k.tenantId, brandId: k.brandId, externalId: c.externalId, tokenVersion: c.version, missionClaims: c.missionClaims };
  }

  /** Configuracao para o SDK: chave publica VAPID e quais canais estao ligados. So precisa da chave da casa. */
  @Public()
  @Get("config")
  async config(@Req() req: Request) {
    const a = await this.auth(req, false);
    return this.ch.siteConfig(a.tenantId, a.brandId);
  }

  @Public()
  @Post("push/subscribe")
  @HttpCode(201)
  async subscribe(@Req() req: Request, @Body() body: unknown) {
    const a = await this.auth(req, true);
    return this.ch.siteSubscribe(a, a.externalId, parseBody(subscribeSchema, body));
  }

  @Public()
  @Post("push/unsubscribe")
  @HttpCode(200)
  async unsubscribe(@Req() req: Request, @Body() body: unknown) {
    const a = await this.auth(req, true);
    return this.ch.siteUnsubscribe(a, a.externalId, parseBody(z.object({ endpoint: z.string().url().max(2048) }), body).endpoint);
  }

  /** Central de preferencias do site: o jogador desliga um canal. */
  @Public()
  @Post("optout")
  @HttpCode(200)
  async optOut(@Req() req: Request, @Body() body: unknown) {
    const a = await this.auth(req, true);
    return this.ch.siteOptOut(a, a.externalId, parseBody(z.object({ channel: z.enum(["email", "webpush", "popup", "inbox"]) }), body).channel);
  }

  /** Caixa de mensagens do jogador, autenticada pelo token assinado da casa. */
  @Public()
  @Get("inbox")
  async inbox(@Req() req: Request) {
    const a = await this.auth(req, true);
    return this.ch.siteInbox(a, a.externalId);
  }

  @Public()
  @Post("inbox/:id/read")
  @HttpCode(200)
  async inboxRead(@Req() req: Request, @Param("id") id: string) {
    const a = await this.auth(req, true);
    const messageId = z.string().uuid().parse(id);
    return this.ch.siteInboxRead(a, a.externalId, messageId);
  }

  /** Vitrine/pop-up de jogos: ranking por afinidade do jogador logado, com RTP e selo "jogo do criador do CAIYUAN". Sem royalty/margem. */
  @Public()
  @Get("games/recommended")
  async recommendedGames(@Req() req: Request) {
    const a = await this.auth(req, true);
    const limit = Math.min(10, Math.max(1, Number((req.query as Record<string, unknown>).limit) || 5));
    return this.games.forSite(a.tenantId, a.brandId, await this.ch.siteResolvePlayer(a, a.externalId), limit);
  }

  /** Missões visíveis ao jogador autenticado no site. */
  @Public()
  @Get("missions")
  async missionsList(@Req() req: Request) {
    const a = await this.auth(req, true);
    const playerId = await this.ch.siteResolvePlayer(a, a.externalId);
    return this.missions.siteList(a, a.externalId, playerId, a.missionClaims);
  }

  /** Conclusão voluntária de orientação de jogo responsável; demais tarefas são verificadas por depósito ou declarações assinadas pela casa. */
  @Public()
  @Post("missions/:id/complete")
  @HttpCode(200)
  async missionComplete(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const a = await this.auth(req, true);
    const playerId = await this.ch.siteResolvePlayer(a, a.externalId);
    const confirmed = z.object({ readConfirmed: z.boolean().optional() }).parse(body ?? {});
    return this.missions.complete(a, a.externalId, playerId, id, a.missionClaims, confirmed.readConfirmed === true);
  }

  /** Proxima mensagem de pop-up pendente do jogador logado (ou { message: null }). */
  @Public()
  @Get("popup/next")
  async popupNext(@Req() req: Request) {
    const a = await this.auth(req, true);
    return this.ch.sitePopupNext(a, a.externalId);
  }

  /** Marca exibida/clicada (pop-up e Web Push). O token da mensagem vem no proprio payload: o service worker nao tem o token do jogador. */
  @Public()
  @Post("track")
  @HttpCode(200)
  track(@Body() body: unknown) {
    const b = parseBody(z.object({ token: z.string().max(200), event: z.enum(["shown", "clicked"]) }), body);
    return this.ch.siteTrack(b.token, b.event);
  }
}
