/**
 * T18 · Supervisor de agentes: visão única de todos os agentes (consumo, falhas, última atividade) e pausa geral.
 * Escopo: só agentes cujas casas o usuário pode ver (mesma regra do criador de agentes).
 */
import { Body, Controller, Get, Injectable, Put, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { AuditService } from "../audit/audit.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { iso, parseBody } from "../common/http.js";
import { arr, DbService, one, rows } from "../db/db.service.js";
import { now as clockNow } from "../common/clock.js";

const pauseSchema = z.object({ paused: z.boolean() });

@Injectable()
export class AiSupervisorService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  overview(user: SessionUser) {
    const now = clockNow();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const week = new Date(now.getTime() - 7 * 86_400_000);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const scope = user.brandIds === "all" ? sql`true` : sql`
        exists (select 1 from ai_agent_brands b where b.agent_id = a.id) and
        not exists (select 1 from ai_agent_brands b where b.agent_id = a.id and not (b.brand_id = any(${arr(user.brandIds)}::uuid[])))`;
      const agents = await rows(tx, sql`
        select a.id, v.name, v.kind, a.enabled, a.current_version as version, v.autonomy, v.daily_tokens, v.monthly_tokens,
          array(select b.brand_id from ai_agent_brands b where b.agent_id = a.id order by b.brand_id) as brand_ids,
          coalesce(u.day_tokens, 0) as day_tokens, coalesce(u.month_tokens, 0) as month_tokens, coalesce(u.month_cost, 0) as month_cost,
          coalesce(u.calls, 0) as calls, coalesce(u.failures_7d, 0) as failures_7d, u.last_at
        from ai_agents a
        join ai_agent_versions v on v.agent_id = a.id and v.version = a.current_version
        left join lateral (
          select sum(input_tokens::bigint + output_tokens) filter (where created_at >= ${day} and ok) as day_tokens,
            sum(input_tokens::bigint + output_tokens) filter (where ok) as month_tokens,
            sum(cost_usd) filter (where ok)::float8 as month_cost,
            count(*) as calls,
            count(*) filter (where not ok and created_at >= ${week}) as failures_7d,
            max(created_at) as last_at
          from ai_usage where agent_id = a.id and created_at >= ${month}
        ) u on true
        where ${scope}
        order by v.name, a.id`);
      const settings = await one(tx, sql`select agents_paused_at, agents_paused_by from ai_settings where tenant_id = ${user.tenantId}`);
      const pending = await one(tx, sql`select count(*)::int as n from ai_actions where status = 'sugerida'
        and ${user.brandIds === "all" ? sql`true` : sql`brand_id = any(${arr(user.brandIds)}::uuid[])`}`);
      return {
        paused: !!settings?.agents_paused_at,
        pausedAt: settings?.agents_paused_at ? iso(settings.agents_paused_at) : null,
        pendingApprovals: Number(pending?.n ?? 0),
        agents: agents.map((a) => ({
          id: a.id, name: a.name, kind: a.kind, enabled: a.enabled, version: Number(a.version), autonomy: a.autonomy,
          brandIds: a.brand_ids, dailyTokens: Number(a.daily_tokens), monthlyTokens: Number(a.monthly_tokens),
          dayTokens: Number(a.day_tokens), monthTokens: Number(a.month_tokens), monthCostUsd: Number(a.month_cost),
          calls: Number(a.calls), failures7d: Number(a.failures_7d), lastActivityAt: a.last_at ? iso(a.last_at) : null,
        })),
      };
    });
  }

  setPause(user: SessionUser, paused: boolean, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const row = await one(tx, sql`select tenant_id from ai_settings where tenant_id = ${user.tenantId} for update`);
      if (!row) await tx.execute(sql`insert into ai_settings (tenant_id) values (${user.tenantId}) on conflict do nothing`);
      await tx.execute(paused
        ? sql`update ai_settings set agents_paused_at = coalesce(agents_paused_at, now()), agents_paused_by = ${user.id} where tenant_id = ${user.tenantId}`
        : sql`update ai_settings set agents_paused_at = null, agents_paused_by = null where tenant_id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, paused ? "ai.agents_paused" : "ai.agents_resumed", { type: "tenant", id: user.tenantId }, {}, ip);
      return { paused };
    });
  }
}

@Controller("ai/supervisor")
export class AiSupervisorController {
  constructor(private readonly sup: AiSupervisorService) {}

  @Get()
  @RequirePermission("settings.manage")
  overview(@CurrentUser() user: SessionUser) {
    return this.sup.overview(user);
  }

  @Put("pause")
  @RequirePermission("settings.manage")
  pause(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.sup.setPause(req.user, parseBody(pauseSchema, body).paused, req.ip);
  }
}
