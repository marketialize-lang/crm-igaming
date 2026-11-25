/**
 * Simulador de lucro antes do disparo — camada de dados (sem Nest, para a campanha poder congelar o "previsto" no disparo).
 * Ordem do calculo: 1) publico SEM autoexcluidos / risco de dano / pausa de risco; 2) menos o controle (holdout);
 * 3) historico da casa (holdout por segmento); 4) custo da oferta (rodadas gratis: RTP + taxa do provedor); 5) mensagens.
 */
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { one, rows, type Row, type Tx } from "../db/db.service.js";
import { now as clockNow } from "../common/clock.js";
import { config } from "../config.js";
import { loadUpliftSettings } from "../uplift/holdout.js";
import { freeRoundsCost } from "../uplift/stats.js";
import { campaignWhere } from "./audience.js";
import { DEFAULT_PRIOR, forecast, segmentEffect, type ForecastResult, type HistUnit, type Prior, type SegmentInput } from "./forecast-math.js";

export const DEFAULT_RTP = "96";

export interface MoneySettings {
  licenseCostMonth: number | null;
  prior: Prior;
  whaleRecoverPct: number; stallLossPct: number; migratePct: number;
}
export const toMoneySettings = (r: Row): MoneySettings => ({
  licenseCostMonth: r.license_cost_month === null || r.license_cost_month === undefined ? null : Number(r.license_cost_month),
  prior: { returnPct: Number(r.prior_return_pct), baselinePct: Number(r.prior_baseline_pct), marginPct: Number(r.prior_margin_pct), bonusPct: Number(r.prior_bonus_pct), depositsPerReturner: Number(r.prior_deposits) },
  whaleRecoverPct: Number(r.whale_recover_pct), stallLossPct: Number(r.stall_loss_pct), migratePct: Number(r.migrate_pct),
});
export async function loadMoneySettings(tx: Tx, tenantId: string): Promise<MoneySettings> {
  await tx.execute(sql`insert into money_settings (tenant_id) values (${tenantId}) on conflict do nothing`);
  return toMoneySettings((await one(tx, sql`select * from money_settings where tenant_id = ${tenantId}`))!);
}

export interface CoreInput {
  brandId: string;
  kind: "campaign" | "journey";
  automationId?: string | null;
  filters?: Record<string, any>;
  controlPct?: number | null;
  bonusId?: string | null;
  channel?: string | null;
  audienceOverride?: number | null;
  bonusCostPerPlayer?: number | null;
  messageCost?: number | null;
  /** Cache do historico (por casa/janela) para varias previsoes seguidas (Fila de dinheiro). */
  cache?: Map<string, Row[]>;
}

export interface ForecastOut {
  currency: string;
  brandId: string;
  kind: "campaign" | "journey";
  automationId: string | null;
  audience: { total: number; excluded: number; eligible: number; controlPct: number; treated: number; byTemperature: { key: string; eligible: number; treated: number; basis: string }[] };
  history: { minPerArm: number; windowDays: number; similarAutomations: number };
  offer: { bonusId: string | null; type: string | null; costPerPlayer: number | null; costSource: "informado" | "rodadas_gratis" | "historico" | "estimado"; rtpAssumed: boolean };
  messages: { cost: number; missing: boolean; channel: string | null; source: "informado" | "estimativa_da_campanha" | "gratis" | "sem_estimativa" };
  prior: Prior;
  result: ForecastResult;
  /** "estimativa fraca": menos da metade do publico tem historico suficiente. */
  weak: boolean;
  notes: string[];
}

const PAID_CHANNELS = new Set(["bm", "sms"]);
const day = (d: Date) => d.toISOString().slice(0, 10);

export async function toBase(tx: Tx, amount: number, currency: string | null | undefined, base: string, today: string): Promise<{ v: number; ok: boolean }> {
  if (!currency || currency === base) return { v: amount, ok: true };
  const r = await one(tx, sql`select crm_rate_to_base(${currency}, ${today}::date)::float8 as r`);
  return r?.r ? { v: amount * Number(r.r), ok: true } : { v: amount, ok: false };
}

/** Custo de mensagem de uma campanha ja estimada (BM + SMS) na moeda base. */
async function estimateCost(tx: Tx, est: any, base: string, today: string): Promise<{ cost: number; missing: boolean } | null> {
  if (!est) return null;
  let cost = 0, missing = false;
  if (typeof est.total === "number") {
    const c = await toBase(tx, est.total, est.currency, base, today);
    cost += c.v;
    if (!c.ok || (est.missingRates ?? []).length) missing = true;
  }
  for (const t of est.sms?.totals ?? []) cost += (await toBase(tx, Number(t.cost), t.currency, base, today)).v;
  if ((est.sms?.missingRates ?? []).length) missing = true;
  return { cost, missing };
}

export async function computeForecast(tx: Tx, user: SessionUser, inp: CoreInput): Promise<ForecastOut> {
  const now = clockNow(), today = day(now);
  const S = await loadUpliftSettings(tx, user.tenantId);
  const M = await loadMoneySettings(tx, user.tenantId);
  const base = (await one(tx, sql`select currency from player_profit_daily limit 1`))?.currency ?? config.baseCurrency;
  const notes: string[] = [];

  // ---------------------------------------------------------------- campanha salva: filtros, controle, oferta, canal e estimativa de custo
  let filters = inp.filters ?? {};
  let controlPct = inp.controlPct ?? null;
  let bonusId = inp.bonusId ?? null;
  let channel = inp.channel ?? null;
  let estimate: any = null;
  if (inp.automationId && inp.kind === "campaign") {
    const c = await one(tx, sql`select * from campaigns where id = ${inp.automationId} and brand_id = ${inp.brandId}`);
    if (c) {
      filters = inp.filters ?? c.filters ?? {};
      controlPct ??= c.control_pct;
      const msg = (c.message ?? {}) as Record<string, any>;
      bonusId ??= msg.bonusId ?? null;
      channel ??= c.bm_id ? "bm" : msg.channels?.includes("sms") && !msg.freeOnly ? "sms" : "gratis";
      estimate = c.estimate ?? null;
    }
  }
  if (controlPct === null) {
    const ctl = inp.automationId ? await one(tx, sql`select control_pct::float8 as p from automation_controls where automation_id = ${inp.automationId}`) : undefined;
    controlPct = ctl?.p ?? S.defaultControlPct;
  }
  const ctl = Math.max(S.minControlPct, controlPct ?? 0);
  // controle local + holdout global (independentes): quem fica de fora = 1 - (1 - local)(1 - global)
  const controlShare = 1 - (1 - ctl / 100) * (1 - S.globalHoldoutPct / 100);

  // ---------------------------------------------------------------- 1) publico; autoexcluidos e risco de dano saem ANTES de qualquer conta
  const RG = sql`(p.self_excluded or coalesce(p.rg_level, 0) >= 2 or coalesce(p.rg_hold_until > now(), false))`;
  let aud: Row[];
  if (inp.kind === "campaign") {
    aud = await rows(tx, sql`
      select coalesce(p.temperature, '') as temperature, count(*)::int as total, count(*) filter (where ${RG})::int as excluded,
             count(*) filter (where not ${RG})::int as eligible,
             coalesce(avg(case when p.deposit_count > 0 then p.total_deposited_base / p.deposit_count end) filter (where not ${RG}), 0)::float8 as ticket
      from players p ${campaignWhere(user, inp.brandId, filters as never)} group by 1`);
  } else if (inp.automationId) {
    // regua: quem entrou nos ultimos 30 dias = ritmo mensal esperado
    aud = await rows(tx, sql`
      select coalesce(p.temperature, '') as temperature, count(distinct p.id)::int as total, count(distinct p.id) filter (where ${RG})::int as excluded,
             count(distinct p.id) filter (where not ${RG})::int as eligible,
             coalesce(avg(case when p.deposit_count > 0 then p.total_deposited_base / p.deposit_count end) filter (where not ${RG}), 0)::float8 as ticket
      from journey_runs jr join players p on p.id = jr.player_id
      where jr.journey_id = ${inp.automationId} and jr.brand_id = ${inp.brandId} and jr.started_at > ${now}::timestamptz - interval '30 days' group by 1`);
    if (aud.length) notes.push("regua: publico = quem entrou nos ultimos 30 dias");
  } else aud = [];
  if (!aud.length && inp.audienceOverride) {
    const t = await one(tx, sql`select coalesce(avg(total_deposited_base / nullif(deposit_count, 0)), 0)::float8 as ticket from players where brand_id = ${inp.brandId} and deposit_count > 0`);
    aud = [{ temperature: "", total: inp.audienceOverride, excluded: 0, eligible: inp.audienceOverride, ticket: t?.ticket ?? 0 }];
    notes.push("publico informado manualmente (sem exclusao de risco: confira)");
  }
  const total = aud.reduce((s, a) => s + a.total, 0), excluded = aud.reduce((s, a) => s + a.excluded, 0);

  // ---------------------------------------------------------------- 3) historico: tratado x controle da propria casa, por temperatura
  let offerType: string | null = null;
  let offerRow: Row | undefined;
  if (bonusId) {
    offerRow = await one(tx, sql`select * from bonus_catalog where id = ${bonusId} and brand_id = ${inp.brandId}`);
    offerType = offerRow?.type ?? null;
  }
  const similar = offerType
    ? (await rows(tx, sql`select c.id from campaigns c join bonus_catalog b on b.id = nullif(c.message->>'bonusId', '')::uuid where c.brand_id = ${inp.brandId} and b.type = ${offerType} ${inp.automationId ? sql`and c.id <> ${inp.automationId}` : sql``}`)).map((r) => r.id as string)
    : [];
  const W = S.windowDays;
  const histKey = `${inp.brandId}|${today}|${W}|${inp.automationId ?? ""}`;
  let hist = inp.cache?.get(histKey);
  if (!hist) {
    hist = await rows(tx, sql`
    select coalesce(a.temperature, '') as temperature, (a.grp = 'tratado') as treated, a.automation_id,
           coalesce(sum(p.net_profit), 0)::float8 as net, coalesce(sum(p.bonus_cost), 0)::float8 as bc,
           (select count(*) from transactions t where t.player_id = a.player_id and t.kind = 'deposit' and t.status = 'confirmado'
              and t.occurred_at >= a.assigned_on and t.occurred_at < a.assigned_on + ${W}::int)::int as dc,
           (select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = a.player_id and t.kind = 'deposit' and t.status = 'confirmado'
              and t.occurred_at >= a.assigned_on and t.occurred_at < a.assigned_on + ${W}::int)::float8 as dv
    from automation_assignments a
    left join player_profit_daily p on p.player_id = a.player_id and p.date >= a.assigned_on and p.date < a.assigned_on + ${W}::int
    where a.brand_id = ${inp.brandId} and a.assigned_on + ${W}::int <= ${today}::date and a.assigned_on >= ${today}::date - 120
      ${inp.automationId ? sql`and a.automation_id <> ${inp.automationId}` : sql``}
    group by a.player_id, a.automation_id, a.grp, a.assigned_on, a.temperature`);
    inp.cache?.set(histKey, hist);
  }
  const sim = new Set(similar);
  const toUnit = (r: Row): HistUnit => ({ treated: r.treated, net: r.net, bc: r.bc, returned: r.dc > 0, depCount: r.dc, depValue: r.dv });
  const groupBy = (list: Row[]) => {
    const m = new Map<string, HistUnit[]>();
    for (const r of list) (m.get(r.temperature) ?? m.set(r.temperature, []).get(r.temperature)!).push(toUnit(r));
    return m;
  };
  const gAll = groupBy(hist), gSim = groupBy(hist.filter((r) => sim.has(r.automation_id)));

  // ---------------------------------------------------------------- 4) custo da oferta escolhida
  let offerCost: number | null = null, costSource: ForecastOut["offer"]["costSource"] = "estimado", rtpAssumed = false;
  if (inp.bonusCostPerPlayer !== null && inp.bonusCostPerPlayer !== undefined) { offerCost = inp.bonusCostPerPlayer; costSource = "informado"; }
  else if (offerRow?.type === "rodadas_gratis" && offerRow.fs_game_id && offerRow.fs_rounds && offerRow.fs_value_per_round) {
    const g = await one(tx, sql`
      select g.rtp::text as rtp, g.fs_provider_fee_pct::text as fee, coalesce(p.is_creator_studio, false) as creator
      from cost_games g left join cost_providers p on p.provider = g.provider where g.game_id = ${offerRow.fs_game_id}`);
    rtpAssumed = !g || g.rtp === null;
    const c = freeRoundsCost({ rounds: offerRow.fs_rounds, valuePerRound: String(offerRow.fs_value_per_round), rtpPct: g?.rtp ?? DEFAULT_RTP, providerFeePct: g?.creator ? "0" : (g?.fee ?? "0") });
    const conv = await toBase(tx, Number(c.total), offerRow.fs_currency, base, today);
    offerCost = conv.v;
    costSource = "rodadas_gratis";
    if (!conv.ok) notes.push("sem cambio para a moeda das rodadas gratis: valor usado sem conversao");
    if (rtpAssumed) notes.push(`RTP do jogo ${offerRow.fs_game_id} nao cadastrado: usado ${DEFAULT_RTP}%`);
    if (!g) notes.push(`jogo ${offerRow.fs_game_id} fora de Configuracoes > Custos: taxa do provedor considerada 0`);
  }

  // ---------------------------------------------------------------- segmentos (historico similar > historico geral > prior)
  const segs: SegmentInput[] = aud.map((a) => {
    const treated = a.eligible * (1 - controlShare);
    const sx = gSim.get(a.temperature) ? segmentEffect(gSim.get(a.temperature)!, S.segMinPlayers, S.winsorPct) : null;
    if (offerType && sx) return { key: a.temperature || "-", audience: treated, ticket: a.ticket, effect: sx, basis: "historico_similar" as const };
    const ax = gAll.get(a.temperature) ? segmentEffect(gAll.get(a.temperature)!, S.segMinPlayers, S.winsorPct) : null;
    if (ax) return { key: a.temperature || "-", audience: treated, ticket: a.ticket, effect: ax, basis: "historico_geral" as const };
    return { key: a.temperature || "-", audience: treated, ticket: a.ticket, effect: null, basis: "prior" as const };
  });
  if (!offerType && bonusId === null) notes.push("sem oferta escolhida: o custo de bonus segue o historico geral da casa");

  // ---------------------------------------------------------------- 5) mensagens
  let msgCost = 0, msgMissing = false, msgSource: ForecastOut["messages"]["source"] = "gratis";
  if (inp.messageCost !== null && inp.messageCost !== undefined) { msgCost = inp.messageCost; msgSource = "informado"; }
  else if (channel && PAID_CHANNELS.has(channel)) {
    const e = await estimateCost(tx, estimate, base, today);
    if (e) { msgCost = e.cost; msgMissing = e.missing; msgSource = "estimativa_da_campanha"; }
    else { msgMissing = true; msgSource = "sem_estimativa"; notes.push("canal pago sem estimativa de custo: calcule a estimativa da campanha (ou informe o custo) para o lucro liquido ficar completo"); }
  }

  const result = forecast({ segments: segs, prior: M.prior, offerCostPerPlayer: offerCost, messageCost: msgCost });
  if (result.weak) notes.push("estimativa fraca: sem historico suficiente (holdout) em boa parte do publico; usado prior conservador");
  const eligible = aud.reduce((s, a) => s + a.eligible, 0);
  return {
    currency: base, brandId: inp.brandId, kind: inp.kind, automationId: inp.automationId ?? null,
    audience: {
      total, excluded, eligible, controlPct: Math.round(controlShare * 1000) / 10, treated: Math.round(result.audience),
      byTemperature: segs.map((s) => ({ key: s.key, eligible: aud.find((a) => (a.temperature || "-") === s.key)?.eligible ?? 0, treated: Math.round(s.audience), basis: s.basis })),
    },
    history: { minPerArm: S.segMinPlayers, windowDays: W, similarAutomations: sim.size },
    offer: { bonusId, type: offerType, costPerPlayer: offerCost, costSource: offerCost === null ? (result.weak ? "estimado" : "historico") : costSource, rtpAssumed },
    messages: { cost: msgCost, missing: msgMissing, channel, source: msgSource },
    prior: M.prior, result, weak: result.weak, notes,
  };
}

/** Congela o previsto (base do "prometido x entregue"). */
export async function saveSnapshot(tx: Tx, user: SessionUser, out: ForecastOut, source: "simulacao" | "disparo", input: unknown): Promise<string | null> {
  if (!out.automationId) return null;
  const r = await one(tx, sql`
    insert into forecast_snapshots (tenant_id, brand_id, automation_kind, automation_id, created_by, source, net_p10, net_p50, net_p90, message_cost, weak, input, result)
    values (${user.tenantId}, ${out.brandId}, ${out.kind}, ${out.automationId}, ${/^[0-9a-f-]{36}$/i.test(user.id) && user.id !== "00000000-0000-0000-0000-000000000000" ? user.id : null}, ${source},
            ${out.result.netIncremental.p10}, ${out.result.netIncremental.p50}, ${out.result.netIncremental.p90}, ${out.messages.cost}, ${out.weak},
            ${JSON.stringify(input ?? {})}::jsonb, ${JSON.stringify(out)}::jsonb)
    returning id`);
  return r?.id ?? null;
}

/** Gancho do disparo: nunca derruba o envio (savepoint). */
export async function captureCampaignForecast(tx: Tx, user: SessionUser, c: Row): Promise<void> {
  try {
    // o que o dono viu ao simular ja e o "prometido": so congela no disparo se ainda nao houver previsto
    if (await one(tx, sql`select 1 from forecast_snapshots where automation_id = ${c.id} limit 1`)) return;
    await tx.transaction(async (sp) => {
      const out = await computeForecast(sp as unknown as Tx, user, { brandId: c.brand_id, kind: "campaign", automationId: c.id });
      await saveSnapshot(sp as unknown as Tx, user, out, "disparo", { auto: true });
    });
  } catch {
    /* previsao e informativa: falha nao bloqueia o envio */
  }
}
export { DEFAULT_PRIOR };
