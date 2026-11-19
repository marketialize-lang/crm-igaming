import { Injectable } from "@nestjs/common";
import { now as clockNow } from "../common/clock.js";
import { sql } from "drizzle-orm";
import { computeTemperature, nextTemperatureChangeAt, type Temperature } from "@crm/shared";
import { one, type Tx } from "../db/db.service.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";
import { DEFAULT_VALUE_TIERS } from "../brands/brands.service.js";
import { computeRisk, valueTier } from "./risk.js";

const DAY = 86_400_000;

export interface RecomputeResult {
  playerId: string;
  brandId: string;
  from: Temperature;
  to: Temperature;
  changed: boolean;
  nextEvalAt: Date | null;
  depositCountBefore: number;
  depositCount: number;
}

/** Taxa de cambio: 1 unidade de `currency` em moeda base do tenant (null se desconhecida). */
export async function rateToBase(tx: Tx, tenantId: string, currency: string | null | undefined, at: Date): Promise<number | null> {
  if (!currency) return null;
  const t = await one(tx, sql`select base_currency from tenants where id = ${tenantId}`);
  if (t && t.base_currency === currency) return 1;
  const r = await one(tx, sql`
    select rate_to_base from fx_rates where currency = ${currency} and date <= ${at.toISOString().slice(0, 10)}::date
    order by date desc limit 1`);
  if (r) return Number(r.rate_to_base);
  // sem taxa para a data: usa a mais antiga disponivel
  const any = await one(tx, sql`select rate_to_base from fx_rates where currency = ${currency} order by date asc limit 1`);
  return any ? Number(any.rate_to_base) : null;
}

/**
 * Recalcula TODOS os numeros do jogador a partir das transacoes (fonte da verdade).
 * Assim eventos fora de ordem ou atrasados sempre levam ao mesmo resultado.
 */
@Injectable()
export class StatsService {
  async recompute(tx: Tx, playerId: string, settings: BrandSettingsExt, now: Date = clockNow(), opts: { manualUserId?: string } = {}): Promise<RecomputeResult | null> {
    const p = await one(tx, sql`select id, tenant_id, brand_id, temperature, locked, deposit_count from players where id = ${playerId} for update`);
    if (!p) return null;
    const brandRate = (await rateToBase(tx, p.tenant_id, settings.currency, now)) ?? 0;
    const nowIso = now.toISOString();

    const agg = await one(tx, sql`
      with d as (
        select occurred_at, amount, currency, amount_base,
               row_number() over (order by occurred_at) as rn
        from transactions where player_id = ${playerId} and kind = 'deposit' and status = 'confirmado'
      )
      select count(*)::int as cnt,
             coalesce(sum(case when currency = ${settings.currency} then amount
                               else coalesce(amount_base, 0) / nullif(${brandRate}::numeric, 0) end), 0)::text as total,
             coalesce(sum(amount_base), 0)::text as total_base,
             min(occurred_at) as first_at,
             max(occurred_at) as last_at,
             max(occurred_at) filter (where rn = 2) as second_at,
             count(*) filter (where occurred_at > ${nowIso}::timestamptz - interval '7 days' and occurred_at <= ${nowIso}::timestamptz)::int as d7,
             count(*) filter (where occurred_at > ${nowIso}::timestamptz - interval '30 days' and occurred_at <= ${nowIso}::timestamptz)::int as d30
      from d`);
    const other = await one(tx, sql`
      select
        (select count(*)::int from transactions where player_id = ${playerId} and kind = 'deposit' and status = 'iniciado') as pending,
        (select coalesce(sum(case when currency = ${settings.currency} then amount
                                  else coalesce(amount_base, 0) / nullif(${brandRate}::numeric, 0) end), 0)::text
           from transactions where player_id = ${playerId} and kind = 'withdrawal' and status = 'pago') as withdrawn,
        (select count(*)::int from transactions where player_id = ${playerId} and kind = 'chargeback') as chargebacks,
        (select coalesce(sum(amount_base), 0)::text from transactions where player_id = ${playerId} and kind = 'chargeback') as chargeback_base,
        (select coalesce(sum(amount_base), 0)::text from transactions where player_id = ${playerId} and kind = 'withdrawal' and status = 'pago') as withdrawn_base`);

    const cnt: number = agg!.cnt;
    const lastAt: Date | null = agg!.last_at;
    const firstAt: Date | null = agg!.first_at;
    const avgInterval = cnt >= 2 && firstAt && lastAt ? (lastAt.getTime() - firstAt.getTime()) / DAY / (cnt - 1) : null;
    const rules = settings.temperatureRules;
    const tInput = { now, depositCount: cnt, lastDepositAt: lastAt, deposits7d: agg!.d7 };
    const from = p.temperature as Temperature;
    const to: Temperature = p.locked ? from : computeTemperature(tInput, rules);
    const changed = from !== to;

    const daysSince = lastAt ? (now.getTime() - lastAt.getTime()) / DAY : null;
    // QA D3: total bruto continua igual; ticket medio, selo de valor e receita em risco usam o valor que de fato ficou
    // (depositos - chargebacks). Saques nao entram aqui (sao dinheiro do jogador, nao estorno).
    const totalBase = Math.max(0, Number(agg!.total_base) - Number(other!.chargeback_base));
    const risk = computeRisk({
      temperature: to,
      depositCount: cnt,
      daysSinceLastDeposit: daysSince,
      avgIntervalDays: avgInterval,
      avgDepositBase: cnt ? totalBase / cnt : 0,
    });
    const tier = valueTier(totalBase, settings.valueTiers ?? DEFAULT_VALUE_TIERS);

    // Proxima reavaliacao: quando a temperatura muda sozinha; e no maximo 1x/dia enquanto houver deposito nos ultimos 30 dias
    // (mantem contadores de 7/30 dias e risco atualizados).
    let next: Date | null = p.locked ? null : nextTemperatureChangeAt(tInput, rules);
    if (!p.locked && lastAt && now.getTime() - lastAt.getTime() < 31 * DAY) {
      const daily = new Date(now.getTime() + DAY);
      if (!next || daily < next) next = daily;
    }

    await tx.execute(sql`
      update players set
        deposit_count = ${cnt},
        total_deposited = ${agg!.total}::numeric,
        total_deposited_base = ${agg!.total_base}::numeric,
        total_withdrawn = ${other!.withdrawn}::numeric,
        first_deposit_at = ${firstAt},
        second_deposit_at = ${agg!.second_at},
        last_deposit_at = ${lastAt},
        deposits_7d = ${agg!.d7},
        deposits_30d = ${agg!.d30},
        avg_interval_days = ${avgInterval},
        pending_deposits = ${other!.pending},
        chargebacks = ${other!.chargebacks},
        chargeback_total_base = ${other!.chargeback_base}::numeric,
        withdrawn_base = ${other!.withdrawn_base}::numeric,
        net_deposited_base = ${agg!.total_base}::numeric - ${other!.withdrawn_base}::numeric - ${other!.chargeback_base}::numeric,
        temperature = ${to},
        temperature_since = case when ${changed} then ${nowIso}::timestamptz else temperature_since end,
        next_eval_at = ${next},
        risk_score = ${risk.riskScore},
        revenue_at_risk_base = ${risk.revenueAtRiskBase},
        value_tier = ${tier},
        updated_at = now()
      where id = ${playerId}`);
    if (changed) {
      await tx.execute(sql`
        insert into temperature_history (tenant_id, brand_id, player_id, from_temp, to_temp, manual, user_id, at)
        values (${p.tenant_id}, ${p.brand_id}, ${playerId}, ${from}, ${to}, ${!!opts.manualUserId}, ${opts.manualUserId ?? null}, ${nowIso})`);
    }
    return { playerId, brandId: p.brand_id, from, to, changed, nextEvalAt: next, depositCountBefore: p.deposit_count, depositCount: cnt };
  }
}
