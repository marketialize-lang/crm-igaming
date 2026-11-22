import { Body, Controller, Get, HttpCode, Patch, Post, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { z } from "zod";
import { LOCALES, type SessionUser } from "@crm/shared";
import { AuthService } from "./auth.service.js";
import { CurrentUser, Public, type AuthedRequest } from "./permissions.js";
import { SESSION_COOKIE } from "./auth.guard.js";
import { parseBody } from "../common/http.js";
import { config } from "../config.js";

const loginSchema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200), totp: z.string().max(20).optional() });
const codeSchema = z.object({ code: z.string().min(6).max(20), password: z.string().min(1).max(200).optional() });
/** F3-8: com 2FA ja ligado, trocar exige senha + codigo atual. */
const setup2faSchema = z.object({ password: z.string().min(1).max(200).optional(), code: z.string().min(6).max(20).optional() }).default({});
const disable2faSchema = z.object({ password: z.string().min(1).max(200), code: z.string().min(6).max(20) });
const meSchema = z.object({ locale: z.enum(LOCALES).optional(), name: z.string().min(1).max(120).optional() });
const passwordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(10).max(200) });
/** Cookie Secure sempre que o painel for https (nao so com NODE_ENV=production) — A1 / B-5. */
export const secureCookie = () => config.isProd || config.publicBaseUrl.startsWith("https:");

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie(),
    path: "/",
    maxAge: config.sessionTtlHours * 3_600_000,
  });
}

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: Number(process.env.LOGIN_RATE_PER_MINUTE ?? 10), ttl: 60_000 } })
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SessionUser> {
    const { email, password, totp } = parseBody(loginSchema, body);
    const cf = req.headers["cf-ipcountry"];
    const country = typeof cf === "string" && /^[A-Z]{2}$/.test(cf) ? cf : undefined;
    const { token, user } = await this.auth.login(email, password, req.ip, req.headers["user-agent"], country, totp);
    setSessionCookie(res, token);
    return user;
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(req.user, req.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }

  /** Troca de senha (obrigatoria no 1o acesso de usuarios criados com senha temporaria). */
  @Post("password")
  @HttpCode(204)
  async password(@Req() req: AuthedRequest, @Body() body: unknown): Promise<void> {
    const b = parseBody(passwordSchema, body);
    await this.auth.changePassword(req.user, req.sessionId, b.currentPassword, b.newPassword, req.ip);
  }

  /** 2FA (TOTP): gera segredo + URL otpauth:// (o painel mostra o QR). */
  @Post("2fa/setup")
  @HttpCode(200)
  setup2fa(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.auth.setup2fa(req.user, parseBody(setup2faSchema, body ?? {}), req.ip);
  }

  @Post("2fa/enable")
  @HttpCode(200)
  enable2fa(@Req() req: AuthedRequest, @Body() body: unknown) {
    const b = parseBody(codeSchema, body);
    return this.auth.enable2fa(req.user, b.code, req.ip, req.sessionId, b.password);
  }

  @Post("2fa/disable")
  @HttpCode(204)
  async disable2fa(@Req() req: AuthedRequest, @Body() body: unknown): Promise<void> {
    const b = parseBody(disable2faSchema, body);
    await this.auth.disable2fa(req.user, b.password, b.code, req.ip);
  }

  @Get("me")
  me(@CurrentUser() user: SessionUser): SessionUser {
    return user;
  }

  @Patch("me")
  updateMe(@CurrentUser() user: SessionUser, @Body() body: unknown): Promise<SessionUser> {
    return this.auth.updateMe(user, parseBody(meSchema, body));
  }
}
