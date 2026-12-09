import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { safeEqual, type SessionUser } from "@crm/shared";
import { CurrentUser, Public, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, forbidden, parseBody } from "../common/http.js";
import { DbService, one } from "../db/db.service.js";
import { LicenseService, type Entitlement } from "./license.service.js";
import { TrialService } from "./trial.service.js";
import { AuthService } from "../auth/auth.service.js";
import { setSessionCookie } from "../auth/auth.controller.js";
import { config } from "../config.js";
import { appVersion } from "../common/version.js";

const installSchema = z.object({ key: z.string().min(20).max(8000) });

@Controller()
export class LicenseController {
  constructor(private readonly license: LicenseService, private readonly db: DbService) {}

  /** Status do plano para o painel: dias restantes, somente leitura, limites. */
  @Get("plan/status")
  async status(@CurrentUser() user: SessionUser): Promise<Entitlement & { brandsUsed: number; installationId?: string; trialStatus: "active" | "expired" | null; version: string }> {
    const e = await this.license.entitlement(user.tenantId);
    const c = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select count(*) filter (where not is_demo)::int as n from brands`));
    const out: Entitlement & { brandsUsed: number; installationId?: string; trialStatus: "active" | "expired" | null; version: string } = {
      ...e, version: appVersion(), brandsUsed: c?.n ?? 0, trialStatus: e.plan === "trial" ? (e.readOnly ? "expired" : "active") : null,
    };
    if (user.role === "owner" && config.deploymentMode === "self_hosted") out.installationId = await this.license.installationId();
    return out;
  }

  /** ID desta instalacao (o dono envia ao fornecedor para receber a licenca). */
  @Get("license/installation")
  async installation(@CurrentUser() user: SessionUser): Promise<{ installationId: string }> {
    if (user.role !== "owner") throw forbidden("so o dono");
    return { installationId: await this.license.installationId() };
  }

  @Post("license")
  install(@Req() req: AuthedRequest, @Body() body: unknown): Promise<Entitlement> {
    return this.license.install(req.user, parseBody(installSchema, body).key, req.ip);
  }
}

/** Ativacao privada: o token chega no corpo da requisicao e so pode ser consumido uma vez. */
@Controller("trial-invites")
export class TrialInviteController {
  constructor(private readonly trials: TrialService, private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("accept")
  @HttpCode(201)
  async accept(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parseBody(z.object({
      token: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/),
      name: z.string().trim().min(2).max(120),
      password: z.string().min(10).max(200),
      acceptHostedData: z.literal(true),
    }), body);
    const account = await this.trials.acceptOwnerInvite(input.token, input.name, input.password, req.ip);
    const session = await this.auth.createSession(account.tenantId, account.userId, req.ip, req.headers["user-agent"]);
    setSessionCookie(res, session);
    return { apiKey: account.apiKey ?? null };
  }
}

/**
 * Rotas internas do trial-feeder (rede interna do Docker; o proxy responde 404 para /api/v1/internal/*).
 * Authorization: Bearer TRIAL_FEEDER_TOKEN, comparado em tempo constante. Sem token configurado = rotas inexistentes.
 */
@Controller("internal/trial")
export class InternalTrialController {
  constructor(private readonly trial: TrialService) {}

  private check(auth: string | undefined) {
    const token = config.trialFeederToken;
    if (config.deploymentMode !== "hosted_trial" || token.length < 16) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "nao encontrado");
    const given = /^Bearer (.+)$/.exec(auth ?? "")?.[1] ?? "";
    if (!safeEqual(given, token)) throw new ApiException(HttpStatus.UNAUTHORIZED, "unauthorized", "token invalido");
  }

  @Public()
  @SkipThrottle()
  @Get("brands")
  async brands(@Headers("authorization") auth?: string) {
    this.check(auth);
    return { brands: await this.trial.feederBrands() };
  }

  @Public()
  @SkipThrottle()
  @Post("brands/:id/seeded")
  @HttpCode(200)
  async seeded(@Param("id") id: string, @Headers("authorization") auth?: string) {
    this.check(auth);
    if (!(await this.trial.markSeeded(id))) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "casa de teste nao encontrada");
    return { ok: true };
  }
}
