import { Body, Controller, Get, HttpStatus, Patch, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, forbidden, parseBody } from "../common/http.js";
import { tenantSettings } from "../common/tenant-settings.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { rows } from "../db/db.service.js";

const patchSchema = z.object({
  security: z.object({ require2faForAdmins: z.boolean() }).partial().optional(),
  messaging: z.object({ dailyLimitPerPerson: z.number().int().min(1).max(20) }).partial().optional(),
});

/** Configuracoes do dono (tenants.settings): politica de 2FA e limite diario de mensagens por pessoa. */
@Controller("tenant")
export class TenantSettingsController {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly realtime: RealtimeService) {}

  @Get("settings")
  @RequirePermission("users.manage")
  get(@CurrentUser() user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await tenantSettings(tx, user.tenantId);
      return { security: { require2faForAdmins: s.security.require2faForAdmins }, messaging: s.messaging };
    });
  }

  @Patch("settings")
  @RequirePermission("users.manage")
  async patch(@Req() req: AuthedRequest, @Body() body: unknown) {
    const user = req.user;
    if (user.role !== "owner" && user.role !== "admin") throw forbidden("so dono ou admin");
    const b = parseBody(patchSchema, body);
    // Para nao trancar a propria conta: so liga a politica quem ja usa 2FA.
    if (b.security?.require2faForAdmins && !user.twoFactorEnabled) {
      throw new ApiException(HttpStatus.CONFLICT, "2fa_required_first", "ative o 2FA na sua conta antes de exigir de todos");
    }
    const res = await this.db.withTenant(user.tenantId, async (tx) => {
      const cur = (await one(tx, sql`select settings from tenants where id = ${user.tenantId}`))?.settings ?? {};
      // F3-14: so o dono desliga a politica de 2FA obrigatorio.
      if (b.security?.require2faForAdmins === false && cur.security?.require2faForAdmins && user.role !== "owner") {
        throw forbidden("so o dono desliga a exigencia de 2FA");
      }
      const next = {
        ...cur,
        ...(b.security ? { security: { ...(cur.security ?? {}), ...b.security } } : {}),
        ...(b.messaging ? { messaging: { ...(cur.messaging ?? {}), ...b.messaging } } : {}),
      };
      await tx.execute(sql`update tenants set settings = ${JSON.stringify(next)}::jsonb where id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "tenant.settings_update", { type: "tenant", id: user.tenantId }, b, req.ip);
      const s = await tenantSettings(tx, user.tenantId);
      // F3-4/B-4: politica ligada -> derruba na hora o WebSocket de dono/admin sem 2FA.
      const locked = s.security.require2faForAdmins
        ? (await rows(tx, sql`select id from users where role in ('owner','admin') and totp_enabled_at is null and active`)).map((r) => r.id as string)
        : [];
      return { view: { security: { require2faForAdmins: s.security.require2faForAdmins }, messaging: s.messaging }, locked };
    });
    for (const id of res.locked) this.realtime.disconnectUser(id);
    return res.view;
  }
}
