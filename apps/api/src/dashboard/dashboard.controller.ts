import { Controller, Get, Query } from "@nestjs/common";
import type { DashboardSummary, SessionUser } from "@crm/shared";
import { DashboardService } from "./dashboard.service.js";
import { CurrentUser, RequirePermission } from "../auth/permissions.js";
import { badRequest } from "../common/http.js";

@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dash: DashboardService) {}

  @Get("summary")
  @RequirePermission("dashboard.read")
  summary(@CurrentUser() user: SessionUser, @Query() q: Record<string, string>): Promise<DashboardSummary> {
    const brandId = q.brandId && q.brandId !== "all" ? q.brandId : undefined;
    if (brandId && !/^[0-9a-f-]{36}$/i.test(brandId)) throw badRequest("brandId invalido");
    for (const d of [q.from, q.to]) {
      if (!d) continue;
      const stamp = Date.parse(`${d}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== d) throw badRequest("data invalida (AAAA-MM-DD)");
    }
    if (q.from && q.to && q.from > q.to) throw badRequest("o início do período deve ser anterior ao fim");
    if (q.from && q.to && (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 > 365) throw badRequest("o período máximo é de 366 dias");
    return this.dash.summary(user, brandId, q.from, q.to, q.timezone);
  }
}
