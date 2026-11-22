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
    for (const d of [q.from, q.to]) if (d && Number.isNaN(Date.parse(d))) throw badRequest("data invalida");
    return this.dash.summary(user, brandId, q.from, q.to);
  }
}
