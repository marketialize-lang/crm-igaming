/**
 * Motor 2 — decisao por oferta de bonus (chamada pelo enfileirador de mensagens, sem DI): filtro de jogo responsavel PRIMEIRO,
 * depois orcamento, pausa do piloto, regras de supressao por segmento, controle global (holdout) e controle local da automacao.
 * Cada decisao de braco e gravada em `automation_assignments` (a primeira e definitiva: estavel mesmo se os % mudarem depois).
 */
import { sql } from "drizzle-orm";
import { one, rows, type Row, type Tx } from "../db/db.service.js";
import {
  bandOf, effectiveControlPct, inGlobalHoldout, inLocalControl, responsibleGameFilter, ruleMatches, type RgBlock, type SuppressionRule,
} from "./stats.js";

export interface UpliftSettings {
  globalHoldoutPct: number; defaultControlPct: number; minControlPct: number; autoPause: boolean; monthlyBudget: number | null; minReturn: number;
  explorationPct: number; variantCapPct: number; windowDays: number; minDays: number; minPlayersArm: number; segMinPlayers: number;
  winsorPct: number; alpha: number; bonusCap30d: number | null; lossBlockAmount: number | null; creatorPriority: boolean;
  budgetBlocked: boolean; budgetSpent: number; lastRunDay: string | null;
}
const n = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
export const toSettings = (r: Row): UpliftSettings => ({
  globalHoldoutPct: Number(r.global_holdout_pct), defaultControlPct: Number(r.default_control_pct), minControlPct: Number(r.min_control_pct),
  autoPause: !!r.auto_pause, monthlyBudget: n(r.monthly_budget), minReturn: Number(r.min_return), explorationPct: Number(r.exploration_pct),
  variantCapPct: Number(r.variant_cap_pct), windowDays: Number(r.window_days), minDays: Number(r.min_days), minPlayersArm: Number(r.min_players_arm),
  segMinPlayers: Number(r.seg_min_players), winsorPct: Number(r.winsor_pct), alpha: Number(r.alpha), bonusCap30d: n(r.bonus_cap_30d),
  lossBlockAmount: n(r.loss_block_amount), creatorPriority: !!r.creator_priority, budgetBlocked: !!r.budget_blocked, budgetSpent: Number(r.budget_spent),
  lastRunDay: r.last_run_day ? String(r.last_run_day instanceof Date ? r.last_run_day.toISOString().slice(0, 10) : r.last_run_day).slice(0, 10) : null,
});

/** Le (criando os padroes na primeira leitura) a configuracao do tenant. */
export async function loadUpliftSettings(tx: Tx, tenantId: string): Promise<UpliftSettings> {
  await tx.execute(sql`insert into uplift_settings (tenant_id) values (${tenantId}) on conflict do nothing`);
  return toSettings((await one(tx, sql`select * from uplift_settings where tenant_id = ${tenantId}`))!);
}

export async function loadRules(tx: Tx): Promise<(SuppressionRule & { id: string })[]> {
  const r = await rows(tx, sql`select id, brand_id, temperature, value_band, country, active from bonus_suppression_rules where active`);
  return r.map((x) => ({ id: x.id, active: x.active, brandId: x.brand_id, temperature: x.temperature, valueBand: x.value_band, country: x.country }));
}

/** Faixa de valor ATUAL do jogador (lucro real 90d contra os decis da casa); null se ainda nao ha decis. */
export async function playerBand(tx: Tx, brandId: string, playerId: string, today: string): Promise<string | null> {
  const c = await one(tx, sql`select cuts from value_cutoffs where brand_id = ${brandId}`);
  if (!c) return null;
  const r = await one(tx, sql`select coalesce(sum(net_profit), 0)::float8 as v from player_profit_daily where player_id = ${playerId} and date > (${today}::date - 90) and date <= ${today}::date`);
  return bandOf(Number(r?.v ?? 0), c.cuts as number[]);
}

export interface OfferCtx {
  tenantId: string; brandId: string; sourceType: string; sourceId?: string | null; campaignId?: string | null; bonusId?: string | null;
  /** A oferta foi disparada por perda do jogador? (sempre bloqueada). */
  lossTrigger?: boolean;
}
export type OfferBlock = "jogo_responsavel" | "orcamento_esgotado" | "automacao_pausada" | "supressao_segmento" | "holdout_global" | "controle_automacao";

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

/** Retorna o motivo da supressao (ou null = pode ofertar). So atua em ofertas de bonus de reguas e campanhas. */
export async function decideOffer(tx: Tx, p: Row, ctx: OfferCtx, now: Date): Promise<OfferBlock | null> {
  if (!ctx.bonusId || (ctx.sourceType !== "journey" && ctx.sourceType !== "campaign")) return null;
  const S = await loadUpliftSettings(tx, ctx.tenantId);
  const today = dayOf(now);

  // 1) JOGO RESPONSAVEL: sempre primeiro, antes de qualquer modelo/medicao.
  let recentLoss: number | null = null, bonus30d: number | null = null;
  if (S.lossBlockAmount !== null) {
    const r = await one(tx, sql`select coalesce(sum(ggr), 0)::float8 as v from player_profit_daily where player_id = ${p.id} and date >= (${today}::date - 1) and date <= ${today}::date`);
    recentLoss = Number(r?.v ?? 0);
  }
  if (S.bonusCap30d !== null) {
    const r = await one(tx, sql`select coalesce(sum(amount_base), 0)::float8 as v from bonus_grants where player_id = ${p.id} and granted_at > ${new Date(now.getTime() - 30 * 86_400_000)}`);
    bonus30d = Number(r?.v ?? 0);
  }
  const rg: RgBlock | null = responsibleGameFilter(p, { lossTrigger: ctx.lossTrigger, recentLoss, lossBlockAmount: S.lossBlockAmount, bonus30d, bonusCap30d: S.bonusCap30d });
  if (rg) return "jogo_responsavel";

  // 2) orcamento mensal e pausa do piloto
  if (S.budgetBlocked) return "orcamento_esgotado";
  const automationId = (ctx.sourceType === "campaign" ? ctx.campaignId ?? ctx.sourceId : ctx.sourceId) ?? null;
  if (!automationId) return null;
  const ctl = await one(tx, sql`select control_pct, paused_by_autopilot from automation_controls where automation_id = ${automationId}`);
  if (ctl?.paused_by_autopilot) return "automacao_pausada";

  // 3) regras de supressao por segmento (editaveis/reversiveis)
  const rules = await loadRules(tx);
  if (rules.length) {
    const band = rules.some((r) => r.valueBand) ? await playerBand(tx, ctx.brandId, p.id, today) : null;
    const seg = { brandId: ctx.brandId, temperature: String(p.temperature ?? ""), valueBand: band, country: String(p.country ?? "") };
    if (rules.some((r) => ruleMatches(r, seg))) return "supressao_segmento";
  }

  // 4) braco: ja decidido antes? (estavel)
  const kind = ctx.sourceType as "journey" | "campaign";
  const ex = await one(tx, sql`select grp from automation_assignments where automation_id = ${automationId} and player_id = ${p.id}`);
  if (ex) return ex.grp === "controle" ? "controle_automacao" : ex.grp === "holdout_global" ? "holdout_global" : null;

  let grp: "tratado" | "controle" | "holdout_global" = "tratado";
  if (inGlobalHoldout(ctx.tenantId, p.id, S.globalHoldoutPct)) grp = "holdout_global";
  else if (kind === "journey" && inLocalControl(automationId, p.id, effectiveControlPct(n(ctl?.control_pct), S.defaultControlPct, S.minControlPct))) grp = "controle";
  const variant = ctx.campaignId && ctx.bonusId ? await one(tx, sql`select id from offer_variants where campaign_id = ${ctx.campaignId} and bonus_id = ${ctx.bonusId}`) : null;
  await tx.execute(sql`
    insert into automation_assignments (tenant_id, brand_id, automation_kind, automation_id, player_id, grp, variant_id, assigned_on, temperature, country)
    values (${ctx.tenantId}, ${ctx.brandId}, ${kind}, ${automationId}, ${p.id}, ${grp}, ${variant?.id ?? null}, ${today}::date, ${p.temperature ?? null}, ${String(p.country ?? "")})
    on conflict do nothing`);
  return grp === "controle" ? "controle_automacao" : grp === "holdout_global" ? "holdout_global" : null;
}
