import { Body, Controller, Get, HttpStatus, Patch, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, forbidden, parseBody } from "../common/http.js";
import { tenantSettings } from "../common/tenant-settings.js";

const patchSchema = z.object({
  security: z.object({ require2faForAdmins: z.boolean() }).partial().optional(),
  messaging: z.object({ dailyLimitPerPerson: z.number().int().min(1).max(20) }).partial().optional(),
});

/** Configuracoes do dono (tenants.settings): politica de 2FA e limite diario de mensagens por pessoa. */
@Controller("tenant")
export class TenantSettingsController {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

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
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = (await one(tx, sql`select settings from tenants where id = ${user.tenantId}`))?.settings ?? {};
      const next = {
        ...cur,
        ...(b.security ? { security: { ...(cur.security ?? {}), ...b.security } } : {}),
        ...(b.messaging ? { messaging: { ...(cur.messaging ?? {}), ...b.messaging } } : {}),
      };
      await tx.execute(sql`update tenants set settings = ${JSON.stringify(next)}::jsonb where id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "tenant.settings_update", { type: "tenant", id: user.tenantId }, b, req.ip);
      const s = await tenantSettings(tx, user.tenantId);
      return { security: { require2faForAdmins: s.security.require2faForAdmins }, messaging: s.messaging };
    });
  }
}
