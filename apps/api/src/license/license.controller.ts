import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, Post, Req, Res } from "@nestjs/common";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { safeEqual, type SessionUser } from "@crm/shared";
import { CurrentUser, Public, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, forbidden, parseBody } from "../common/http.js";
import { DbService, one } from "../db/db.service.js";
import { LicenseService, type Entitlement } from "./license.service.js";
import { SignupService, signupSchema, trialSignupSchema, verifySchema, HOSTED_TRIAL_NOTICE } from "./signup.service.js";
import { TrialService } from "./trial.service.js";
import { AuthService } from "../auth/auth.service.js";
import { setSessionCookie } from "../auth/auth.controller.js";
import { config } from "../config.js";
import { appVersion } from "../common/version.js";

const installSchema = z.object({ key: z.string().min(20).max(8000) });
const extendSchema = z.object({ days: z.number().int().min(1).max(60).default(7) });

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

/** Cadastro publico (formato completo). Mantido por compatibilidade; o painel novo usa /trial/*. */
@Controller("signup")
export class SignupController {
  constructor(private readonly signup: SignupService, private readonly auth: AuthService) {}

  /** Textos do aviso (dados no servidor do fornecedor) para o formulario. */
  @Public()
  @Get("notice")
  notice() {
    return trialNotice();
  }

  @Public()
  @Throttle({ default: { limit: Number(process.env.SIGNUP_RATE_PER_MINUTE ?? 5), ttl: 60_000 } })
  @Post()
  @HttpCode(202)
  start(@Body() body: unknown, @Req() req: Request) {
    return this.signup.start(parseBody(signupSchema, body), req.ip);
  }

  @Public()
  @Throttle({ default: { limit: Number(process.env.SIGNUP_RATE_PER_MINUTE ?? 5) * 2, ttl: 60_000 } })
  @Post("verify")
  @HttpCode(201)
  async verify(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return verifyAndLogin(this.signup, this.auth, body, req, res);
  }
}

/** Teste gratis de 7 dias (docs/OPERACAO-TRIAL.md §8). O codigo chega por e-mail; a verificacao ja inicia a sessao. */
@Controller("trial")
export class TrialController {
  constructor(private readonly signup: SignupService, private readonly auth: AuthService) {}

  @Public()
  @Get("notice")
  notice() {
    return trialNotice();
  }

  @Public()
  @Throttle({ default: { limit: Number(process.env.SIGNUP_RATE_PER_MINUTE ?? 5), ttl: 60_000 } })
  @Post("signup")
  @HttpCode(202)
  start(@Body() body: unknown, @Req() req: Request) {
    return this.signup.start(parseBody(trialSignupSchema, body), req.ip);
  }

  @Public()
  @Throttle({ default: { limit: Number(process.env.SIGNUP_RATE_PER_MINUTE ?? 5) * 2, ttl: 60_000 } })
  @Post("verify")
  @HttpCode(201)
  verify(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return verifyAndLogin(this.signup, this.auth, body, req, res);
  }
}

function trialNotice() {
  return { enabled: config.deploymentMode === "hosted_trial", trialDays: config.trialDays, graceDays: config.trialGraceDays, notice: HOSTED_TRIAL_NOTICE };
}

async function verifyAndLogin(signup: SignupService, auth: AuthService, body: unknown, req: Request, res: Response) {
  const out = await signup.verify(parseBody(verifySchema, body));
  const token = await auth.createSession(out.tenantId, out.userId, req.ip, req.headers["user-agent"]);
  setSessionCookie(res, token);
  return out;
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

/** Painel do vendedor (tenant dono da instancia hospedada): testes gratis, "+7 dias", "Apagar agora", leads. */
@Controller("vendor/trials")
export class VendorTrialsController {
  constructor(private readonly trial: TrialService) {}

  @Get()
  list(@CurrentUser() u: SessionUser) {
    return this.trial.list(u);
  }

  @Get("leads.csv")
  async leads(@Req() req: AuthedRequest, @Res() res: Response) {
    const csv = await this.trial.leadsCsv(req.user, req.ip);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="leads-teste-gratis.csv"`);
    res.send(csv);
  }

  @Post(":tenantId/extend")
  @HttpCode(200)
  extend(@Req() req: AuthedRequest, @Param("tenantId") tenantId: string, @Body() body: unknown) {
    return this.trial.extend(req.user, tenantId, parseBody(extendSchema, body ?? {}).days, req.ip);
  }

  @Delete(":tenantId")
  @HttpCode(204)
  async purge(@Req() req: AuthedRequest, @Param("tenantId") tenantId: string): Promise<void> {
    await this.trial.purgeNow(req.user, tenantId, req.ip);
  }
}
