import { Body, Controller, Get, Param, Put, Query, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { GamesService, policySchema } from "./games.service.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Lucro por jogo + recomendacao de jogos. Ler: profit.read; ligar/desligar prioridade e tolerancia: profit.manage. */
@Controller()
export class GamesController {
  constructor(private readonly svc: GamesService) {}

  @Get("games/overview") @RequirePermission("profit.read")
  overview(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.svc.overview(u, { brandId: str(q.brandId ?? q.brand), country: str(q.country), from: str(q.from), to: str(q.to) });
  }
  @Get("games/policy/:brandId") @RequirePermission("profit.read")
  policy(@CurrentUser() u: SessionUser, @Param("brandId") brandId: string) { return this.svc.getPolicy(u, brandId); }
  @Put("games/policy/:brandId") @RequirePermission("profit.manage")
  putPolicy(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() b: unknown) { return this.svc.putPolicy(req.user, brandId, parseBody(policySchema, b), req.ip); }
  @Get("games/recommend/:playerId") @RequirePermission("profit.read")
  recommend(@CurrentUser() u: SessionUser, @Param("playerId") playerId: string, @Query() q: Record<string, unknown>) {
    return this.svc.recommend(u, playerId, Math.min(20, Math.max(1, Number(q.limit) || 5)));
  }
}
