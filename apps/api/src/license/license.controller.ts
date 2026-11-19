import { Body, Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { z } from "zod";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, type AuthedRequest } from "../auth/permissions.js";
import { forbidden, parseBody } from "../common/http.js";
import { DbService, one } from "../db/db.service.js";
import { LicenseService, type Entitlement } from "./license.service.js";
import { SignupService, signupSchema, verifySchema, HOSTED_TRIAL_NOTICE } from "./signup.service.js";
import { config } from "../config.js";

const installSchema = z.object({ key: z.string().min(20).max(8000) });

@Controller()
export class LicenseController {
  constructor(private readonly license: LicenseService, private readonly db: DbService) {}

  /** Status do plano para o painel: dias restantes, somente leitura, limites. */
  @Get("plan/status")
  async status(@CurrentUser() user: SessionUser): Promise<Entitlement & { brandsUsed: number; installationId?: string }> {
    const e = await this.license.entitlement(user.tenantId);
    const c = await this.db.withTenant(user.tenantId, (tx) => one(tx, sql`select count(*) filter (where not is_demo)::int as n from brands`));
    const out: Entitlement & { brandsUsed: number; installationId?: string } = { ...e, brandsUsed: c?.n ?? 0 };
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

@Controller("signup")
export class SignupController {
  constructor(private readonly signup: SignupService) {}

  /** Textos do aviso (dados no servidor do fornecedor) para o formulario. */
  @Public()
  @Get("notice")
  notice() {
    return { enabled: config.deploymentMode === "hosted_trial", trialDays: config.trialDays, graceDays: config.trialGraceDays, notice: HOSTED_TRIAL_NOTICE };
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
  verify(@Body() body: unknown) {
    return this.signup.verify(parseBody(verifySchema, body));
  }
}
