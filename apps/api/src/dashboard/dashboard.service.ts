import { Injectable } from "@nestjs/common";
import { now as clockNow } from "../common/clock.js";
import { arr } from "../db/db.service.js";
import { sql, type SQL } from "drizzle-orm";
import { BOARD_ORDER, type DashboardSummary, type SessionUser, type Temperature } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { forbidden } from "../common/http.js";

function pct(cur: number, prev: number): number | null {
  if (!prev) return null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

/**
 * Dashboard. "Hoje" = dia no fuso da casa (ou UTC quando "todas as casas").
 * Valores em moeda base do dono.
 * 2o deposito: taxa = jogadores com >=2 depositos / jogadores com >=1. Janela de 48h: dos que fizeram o 1o deposito
 * ha mais de 48h, quantos fizeram o 2o dentro de 48h. Alerta abaixo de 15% (com pelo menos 20 depositantes).
 */
@Injectable()
export class DashboardService {
  constructor(private readonly db: DbService) {}

  async summary(user: SessionUser, brandId?: string, from?: string, to?: string): Promise<DashboardSummary> {
    if (brandId && !allowedBrand(user, brandId)) throw forbidden("sem acesso a esta casa");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = brandId ? await one(tx, sql`select settings from brands where id = ${brandId}`) : null;
      const tz: string = brand?.settings?.timezone ?? "UTC";
      const pb: SQL = brandId
        ? sql`p.brand_id = ${brandId}`
        : user.brandIds === "all" ? sql`true` : sql`p.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`;
      const tb: SQL = brandId
        ? sql`t.brand_id = ${brandId}`
        : user.brandIds === "all" ? sql`true` : sql`t.brand_id = any(${arr(user.brandIds as string[])}::uuid[])`;
      const nowTs = sql`${clockNow().toISOString()}::timestamptz`;
      const today = sql`(${nowTs} at time zone ${tz})::date`;
      const day = (col: SQL) => sql`(${col} at time zone ${tz})::date`;

      const base = (await one(tx, sql`select base_currency from tenants where id = ${user.tenantId}`))?.base_currency ?? "USD";

      const dep = await one(tx, sql`
        select
          coalesce(sum(amount_base) filter (where t.kind='deposit' and t.status='confirmado' and ${day(sql`t.occurred_at`)} = ${today}),0)::text as dep_today,
          coalesce(sum(amount_base) filter (where t.kind='deposit' and t.status='confirmado' and ${day(sql`t.occurred_at`)} = ${today} - 1),0)::text as dep_yday,
          coalesce(sum(amount_base) filter (where t.kind='withdrawal' and t.status='pago' and ${day(sql`t.occurred_at`)} = ${today}),0)::text as wd_today,
          coalesce(sum(amount_base) filter (where t.kind='withdrawal' and t.status='pago' and ${day(sql`t.occurred_at`)} = ${today} - 1),0)::text as wd_yday,
          coalesce(sum(amount_base) filter (where t.kind='chargeback' and ${day(sql`t.occurred_at`)} = ${today}),0)::text as cb_today,
          coalesce(sum(amount_base) filter (where t.kind='chargeback' and ${day(sql`t.occurred_at`)} = ${today} - 1),0)::text as cb_yday,
          count(*) filter (where t.kind='deposit' and t.status='iniciado' and ${day(sql`t.first_seen_at`)} = ${today})::int as pend_n,
          coalesce(sum(amount_base) filter (where t.kind='deposit' and t.status='iniciado' and ${day(sql`t.first_seen_at`)} = ${today}),0)::text as pend_v
        from transactions t where ${tb}`);

      const pl = await one(tx, sql`
        select
          count(*) filter (where ${day(sql`p.first_deposit_at`)} = ${today})::int as ftd_today,
          count(*) filter (where ${day(sql`p.first_deposit_at`)} = ${today} - 1)::int as ftd_yday,
          count(*) filter (where ${day(sql`p.registered_at`)} = ${today})::int as reg_today,
          count(*) filter (where ${day(sql`p.registered_at`)} = ${today} - 1)::int as reg_yday,
          coalesce(sum(p.revenue_at_risk_base),0)::text as risk,
          count(*) filter (where p.registered_at is not null or p.deposit_count > 0)::int as registered,
          count(*) filter (where p.deposit_count >= 1)::int as ftd,
          count(*) filter (where p.deposit_count >= 2)::int as second,
          count(*) filter (where p.deposit_count >= 3)::int as third,
          avg(extract(epoch from (p.first_deposit_at - p.registered_at)))
            filter (where p.first_deposit_at is not null and p.registered_at is not null and p.first_deposit_at >= p.registered_at) as avg_ttfd,
          count(*) filter (where p.first_deposit_at < ${nowTs} - interval '48 hours')::int as ftd_old,
          count(*) filter (where p.first_deposit_at < ${nowTs} - interval '48 hours'
                             and p.second_deposit_at is not null and p.second_deposit_at - p.first_deposit_at <= interval '48 hours')::int as second_in_window,
          count(*) filter (where p.deposit_count = 1 and p.first_deposit_at >= ${nowTs} - interval '48 hours')::int as awaiting
        from players p where ${pb}`);

      const fromD = from ? from.slice(0, 10) : null;
      const toD = to ? to.slice(0, 10) : null;
      const byDay = await rows(tx, sql`
        with days as (
          select generate_series(coalesce(${fromD}::date, ${today} - 13), coalesce(${toD}::date, ${today}), interval '1 day')::date as d
        )
        select to_char(days.d, 'YYYY-MM-DD') as date,
               coalesce(sum(t.amount_base),0)::text as value, count(t.id)::int as count
        from days left join transactions t
          on ${day(sql`t.occurred_at`)} = days.d and t.kind = 'deposit' and t.status = 'confirmado' and ${tb}
        group by days.d order by days.d`);

      const dist = await rows(tx, sql`select p.temperature, count(*)::int as n from players p where ${pb} group by p.temperature`);

      const sources = await rows(tx, sql`
        select case when p.source_type in ('organic','unknown') then '' else coalesce(p.source_label, '') end as label, p.source_type as type,
               count(*) filter (where p.deposit_count >= 1)::int as ftd, coalesce(sum(p.total_deposited_base),0)::text as dep
        from players p where ${pb} group by 1, 2 order by coalesce(sum(p.total_deposited_base),0) desc, 3 desc limit 10`);

      const byBrand = await rows(tx, sql`
        select b.id, b.name,
               coalesce((select sum(t.amount_base) from transactions t where t.brand_id = b.id and t.kind='deposit' and t.status='confirmado'
                          and (t.occurred_at at time zone (b.settings->>'timezone'))::date = (${nowTs} at time zone (b.settings->>'timezone'))::date),0)::text as dep,
               (select count(*) from players p where p.brand_id = b.id
                  and (p.first_deposit_at at time zone (b.settings->>'timezone'))::date = (${nowTs} at time zone (b.settings->>'timezone'))::date)::int as ftd
        from brands b order by b.created_at`);

      const depToday = Number(dep!.dep_today), depY = Number(dep!.dep_yday);
      // Liquido = depositos - saques pagos - chargebacks (QA D3)
      const netToday = depToday - Number(dep!.wd_today) - Number(dep!.cb_today), netY = depY - Number(dep!.wd_yday) - Number(dep!.cb_yday);
      const ftd = pl!.ftd as number;
      const secondRate = ftd ? Math.round(((pl!.second as number) / ftd) * 1000) / 1000 : null;
      const windowRate = pl!.ftd_old ? Math.round(((pl!.second_in_window as number) / pl!.ftd_old) * 1000) / 1000 : null;
      const end = toD ?? clockNow().toISOString().slice(0, 10);
      return {
        baseCurrency: base,
        period: { from: byDay[0]?.date ?? end, to: byDay[byDay.length - 1]?.date ?? end },
        depositsToday: { value: depToday.toFixed(2), deltaPct: pct(depToday, depY) },
        ftdToday: { value: pl!.ftd_today, deltaPct: pct(pl!.ftd_today, pl!.ftd_yday) },
        registrationsToday: { value: pl!.reg_today, deltaPct: pct(pl!.reg_today, pl!.reg_yday) },
        netDepositsToday: { value: netToday.toFixed(2), deltaPct: pct(netToday, netY) },
        pendingDepositsToday: { count: dep!.pend_n, valueBase: Number(dep!.pend_v).toFixed(2) },
        revenueAtRiskBase: Number(pl!.risk).toFixed(2),
        depositsByDay: byDay.map((d) => ({ date: d.date, valueBase: Number(d.value).toFixed(2), count: d.count })),
        temperatureDistribution: BOARD_ORDER.map((t: Temperature) => ({ temperature: t, count: dist.find((d) => d.temperature === t)?.n ?? 0 })),
        funnel: { registered: pl!.registered, ftd, second: pl!.second, thirdPlus: pl!.third },
        avgTimeToFirstDepositSec: pl!.avg_ttfd === null ? null : Math.round(Number(pl!.avg_ttfd)),
        secondDeposit: {
          rate: secondRate,
          withinWindowRate: windowRate,
          awaitingCount: pl!.awaiting,
          alert: secondRate !== null && ftd >= 20 && secondRate < 0.15,
        },
        topSources: sources.map((s) => ({ label: s.label ?? "", type: s.type, ftd: s.ftd, depositedBase: Number(s.dep).toFixed(2) })),
        byBrand: byBrand
          .filter((b) => allowedBrand(user, b.id) && (!brandId || b.id === brandId))
          .map((b) => ({ brandId: b.id, name: b.name, depositsTodayBase: Number(b.dep).toFixed(2), ftdToday: b.ftd })),
      };
    });
  }
}
