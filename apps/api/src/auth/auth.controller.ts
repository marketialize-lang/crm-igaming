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

const loginSchema = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200) });
const meSchema = z.object({ locale: z.enum(LOCALES).optional(), name: z.string().min(1).max(120).optional() });

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<SessionUser> {
    const { email, password } = parseBody(loginSchema, body);
    const { token, user } = await this.auth.login(email, password, req.ip, req.headers["user-agent"]);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: config.isProd,
      path: "/",
      maxAge: config.sessionTtlHours * 3_600_000,
    });
    return user;
  }

  @Post("logout")
  @HttpCode(204)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(req.user, req.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: "/" });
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
