import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { allowedBrand } from "../auth/permissions.js";
import { ApiException, badRequest, notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { playerResponsibleBlock } from "../common/player-responsible-gaming.js";
import { AuditService } from "../audit/audit.service.js";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { armStats, proofState, sequentialCI, winsorizeArms } from "../uplift/stats.js";
import { campaignWhere } from "../forecast/audience.js";
import { campaignFiltersSchema } from "../automation/campaigns.service.js";
import { journeyDefinitionSchema } from "../automation/journey-def.js";
import { loadFx } from "../influencers/facts.js";
import type { Fx } from "@crm/commission";
import { SmsService, type SmsCfg } from "../channels/sms/sms.service.js";
import { rateFor, type SmsRateTable } from "../channels/sms/cost.js";

export type NextBestAction = "message" | "offer" | "vip_call" | "none";
type Proof = { automation_id: string; automation_kind: string; name: string; state: string; n_treated: number; n_control: number; diff: string; incremental_total: string; bonus_cost: string; channel_cost?: string; cost_known?: boolean; days_observed: number; ci_low: string | null; ci_high?: string | null; day: string; treated_player_ids?: string[]; channel?: string | null };

const f2 = (v: unknown) => Number(v ?? 0).toFixed(2);
const blockedReason = (p: Row): "self_excluded" | "at_risk" | null => {
  const block = playerResponsibleBlock(p, clockNow());
  return block === "self_excluded" ? "self_excluded" : block ? "at_risk" : null;
};

export type CostLine = { channel: string; amount: string; currency: string | null; day: string; unpriced?: boolean };
export function allActiveChannelCostsKnown(activeChannels: string[], costs: CostLine[]): boolean {
  return activeChannels.length > 0 && activeChannels.every((channel) => {
    const lines = costs.filter((x) => x.channel === channel);
    return lines.length > 0 && lines.every((x) => !x.unpriced && (Number(x.amount) === 0 || !!x.currency));
  });
}
export function hasValidSmsRate(table: SmsRateTable, country: string | null | undefined): boolean {
  const rate = rateFor(table,country);
  return !!rate && Number.isFinite(rate.pricePerSegment) && rate.pricePerSegment >= 0 && /^[A-Z]{3}$/.test(rate.currency);
}
export function validSmsCostRecord(line: CostLine & { status: string; segments: number | null }): boolean {
  return (line.status === "enviada" || line.status === "entregue") && Number.isInteger(line.segments) && Number(line.segments) > 0 && !!line.currency && /^[A-Z]{3}$/.test(line.currency) && Number.isFinite(Number(line.amount)) && Number(line.amount) >= 0;
}
export function convertChannelCostsToBase(activeChannels: string[], costs: CostLine[], base: string, fx: Fx): number | null {
  if (!allActiveChannelCostsKnown(activeChannels,costs)) return null;
  try { return costs.reduce((sum,line)=>sum+Number(fx.convert(line.amount,line.currency??base,base,line.day).toFixed(8)),0); }
  catch { return null; }
}

/** The estimator accepts only positive, proved control-group effects for the same brand and action family. */
export function chooseNextBestAction(proofs: Proof[], now = clockNow()): { action: NextBestAction; channel: string | null; expectedIncrementalProfit: string; cost: string; reasonCode: string; reasonParams: Record<string, unknown>; reason: string; evidence: Record<string, unknown> | null } {
  const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const usable = proofs.filter((p) => p.state === "provado_lucro" && Number(p.ci_low) > 0 && p.n_treated > 0 && p.n_control > 0 && p.day >= cutoff && p.day <= now.toISOString().slice(0, 10) && (p.automation_kind === "journey" || p.automation_kind === "campaign") && p.cost_known !== false);
  const best = usable.sort((a, b) => Number(b.diff) - Number(a.diff))[0];
  if (!best) {
    const loss = proofs.find((p) => p.state === "prejuizo_provado" || Number(p.diff) < 0);
    return { action: "none", channel: null, expectedIncrementalProfit: loss ? f2(Number(loss.diff)) : "0.00", cost: loss ? f2((Number(loss.bonus_cost) + Number(loss.channel_cost ?? 0)) / Math.max(loss.n_treated, 1)) : "0.00", reasonCode: loss ? "negative_incremental" : "no_proof", reasonParams: loss ? { treated: loss.n_treated, control: loss.n_control, computedDay: loss.day } : {}, reason: loss ? "A Prova de lucro não mostra ganho incremental positivo para uma ação." : "Ainda não há Prova de lucro positiva e recente com grupo de controle para esta ação.", evidence: loss ? { source: "profit_proof", automationId: loss.automation_id, state: loss.state, treated: loss.n_treated, control: loss.n_control, daysObserved: loss.days_observed } : null };
  }
  const action = best.automation_kind === "campaign" ? "offer" : "message";
  const netAfterAllCosts = Number(best.diff);
  if (netAfterAllCosts <= 0) return { action: "none", channel: null, expectedIncrementalProfit: f2(netAfterAllCosts), cost: f2((Number(best.bonus_cost) + Number(best.channel_cost ?? 0)) / best.n_treated), reasonCode: "negative_incremental", reasonParams: { treated: best.n_treated, control: best.n_control, computedDay: best.day }, reason: "Custos de canal e ação reduzem o ganho incremental esperado a zero ou menos.", evidence: { source: "profit_proof", automationId: best.automation_id, state: best.state, treated: best.n_treated, control: best.n_control, daysObserved: best.days_observed, computedDay: best.day } };
  return {
    action,
    channel: best.channel ?? null,
    expectedIncrementalProfit: f2(netAfterAllCosts),
    cost: f2((Number(best.bonus_cost) + Number(best.channel_cost ?? 0)) / best.n_treated),
    reasonCode: "positive_proof",
    reasonParams: { actionName: best.name, diff: f2(best.diff), treated: best.n_treated, control: best.n_control, computedDay: best.day },
    reason: `A Prova de lucro da ação “${best.name}” encontrou ganho médio de ${f2(best.diff)} por jogador versus o grupo de controle.`,
    evidence: { source: "profit_proof", automationId: best.automation_id, state: best.state, treated: best.n_treated, control: best.n_control, daysObserved: best.days_observed, computedDay: best.day },
  };
}

@Injectable()
export class NextBestActionService {
  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly sms: SmsService) {}

  private async automationFor(tx: Tx, proof: Proof) {
    if (proof.automation_kind === "campaign") {
      const c = await one(tx, sql`select filters,message from campaigns where id=${proof.automation_id}`);
      if (!c) return null;
      const parsed = campaignFiltersSchema.safeParse(c.filters ?? {});
      if (!parsed.success) return null;
      const message = c.message ?? {};
      return { filters: parsed.data, definition: null, channels: (message.channels?.length ? message.channels : ["whatsapp"]).filter((x: string) => !(message.freeOnly && ["whatsapp","sms"].includes(x))) };
    }
    const j = await one(tx, sql`select j.brand_id,j.active_version,v.definition from journeys j left join journey_versions v on v.journey_id=j.id and v.version=j.active_version where j.id=${proof.automation_id}`);
    if (!j?.definition) return null;
    const parsed = journeyDefinitionSchema.safeParse(j.definition);
    if (!parsed.success) return null;
    const channels = [...new Set(parsed.data.steps.filter((s) => s.type === "mensagem").flatMap((s) => s.type === "mensagem" ? (s.channels ?? ["whatsapp"]).filter((x) => !(s.freeOnly && ["whatsapp","sms"].includes(x))) : []))];
    return { filters: null, definition: parsed.data, channels };
  }

  /** Reapply source audience filters to the current player before transferring the experiment result. */
  private async audienceEligible(tx: Tx, user: SessionUser, p: Row, proof: Proof): Promise<{ eligible: boolean; channels: string[]; selectedChannel: string | null }> {
    const source = await this.automationFor(tx, proof);
    if (!source?.channels.length) return { eligible: false, channels: [], selectedChannel: null };
    if (proof.automation_kind === "campaign") {
      const where = campaignWhere(user, p.brand_id, source.filters!, [sql`p.id=${p.id}`]);
      const eligible = !!(await one(tx, sql`select 1 from players p ${where}`));
      const selectedChannel = eligible ? await this.selectAvailableChannel(tx,p,source.channels) : null;
      return { eligible: !!selectedChannel, channels: source.channels, selectedChannel };
    }
    const def = source.definition!;
    const current = await one(tx, sql`select deposit_count,avg_interval_days,last_deposit_at,first_deposit_at from players where id=${p.id}`);
    const trigger = def.trigger.type;
    let matches = false;
    if (trigger === "temperatura") {
      matches = !!(def.trigger.to ?? []).includes(p.temperature);
      const fresh = await one(tx, sql`select 1 from events_raw e join players x on x.brand_id=e.brand_id and x.external_id=e.player_ext_id where x.id=${p.id} and e.status='processed' and e.fresh and not e.historical and e.type in ('cadastro','deposito','saque_pago') and e.occurred_at>=now()-interval '2 hours' limit 1`);
      matches &&= !!fresh;
    } else if (trigger === "ritmo_atrasado") {
      matches = !!current?.last_deposit_at && Number(current.deposit_count) >= 2 && Number(current.avg_interval_days) > 0 && new Date(current.last_deposit_at).getTime() <= clockNow().getTime() - Number(current.avg_interval_days) * 1.5 * 86_400_000;
    } else {
      const eventType = trigger === "primeiro_deposito" ? "deposito" : trigger;
      const fresh = await one(tx, sql`select 1 from events_raw e join players x on x.brand_id=e.brand_id and x.external_id=e.player_ext_id where x.id=${p.id} and e.type=${eventType} and e.status='processed' and e.fresh and not e.historical and e.occurred_at>=now()-interval '2 hours' limit 1`);
      matches = !!fresh && (trigger !== "primeiro_deposito" || Number(current?.deposit_count) === 1);
    }
    if (!matches) return { eligible: false, channels: source.channels, selectedChannel: null };
    for (const step of def.steps) {
      if (step.type !== "condicao") continue;
      const c = step.check;
      if (c.type === "temperatura_em" && !c.values.includes(p.temperature)) return { eligible: false, channels: source.channels, selectedChannel: null };
      if (c.type === "depositos_no_maximo" && Number(current?.deposit_count) > c.n) return { eligible: false, channels: source.channels, selectedChannel: null };
      if (c.type === "lucro_real_30d") {
        const r = await one(tx, sql`select coalesce(sum(net_profit),0)::numeric as v from player_profit_daily where player_id=${p.id} and date>current_date-30 and date<=current_date`);
        const value = Number(r?.v ?? 0);
        if (c.min !== undefined && value < Number(c.min) || c.max !== undefined && value > Number(c.max)) return { eligible: false, channels: source.channels, selectedChannel: null };
      }
      if (c.type === "sem_contato_ha_horas") {
        const recent = await one(tx, sql`select 1 from contact_log where player_id=${p.id} and direction='saida' and at>now()-make_interval(hours=>${c.hours}) limit 1`);
        if (recent) return { eligible: false, channels: source.channels, selectedChannel: null };
      }
      // These checks require the original journey run context, which is unavailable for an unassigned player.
      if (c.type === "sem_deposito_desde_entrada" || c.type === "deposito_pendente") return { eligible: false, channels: source.channels, selectedChannel: null };
    }
    const selectedChannel = await this.selectAvailableChannel(tx,p,source.channels);
    return { eligible: !!selectedChannel, channels: source.channels, selectedChannel };
  }

  private async selectAvailableChannel(tx: Tx,p: Row,channels: string[]): Promise<string | null> {
    const available: boolean[] = [];
    for (const ch of channels) {
      if (ch === "whatsapp") {
        available.push(!!(await one(tx,sql`select 1 from players p where p.id=${p.id} and p.phone_hash is not null and p.marketing_consent->>'whatsapp'='true' and p.opted_out_at is null and not exists(select 1 from contact_opt_outs co where co.phone_hash=p.phone_hash and co.opted_out) and not exists(select 1 from channel_opt_outs co where co.player_id=p.id and co.channel='whatsapp')`)));
        continue;
      }
      if (ch === "email") {
        available.push(!!(await one(tx,sql`select 1 from players p where p.id=${p.id} and p.email_enc is not null and p.marketing_consent->>'email'='true' and not exists(select 1 from channel_opt_outs co where co.player_id=p.id and co.channel='email')`)));
        continue;
      }
      if (ch === "sms") {
        const hasConsent = !!(await one(tx,sql`select 1 from players p where p.id=${p.id} and p.phone_enc is not null and p.marketing_consent->>'sms'='true' and not exists(select 1 from sms_blocklist sb where sb.brand_id=p.brand_id and sb.phone_hash=p.phone_hash) and not exists(select 1 from channel_opt_outs co where co.player_id=p.id and co.channel='sms')`));
        if (!hasConsent) { available.push(false); continue; }
        const cfg = await one(tx,sql`select sms from brand_channels where brand_id=${p.brand_id}`);
        if (!this.sms.usable((cfg?.sms ?? {}) as SmsCfg)) { available.push(false); continue; }
        available.push(hasValidSmsRate(await this.sms.rates(tx,p.brand_id),p.country));
        continue;
      }
      if (ch === "webpush") {
        available.push(!!(await one(tx,sql`select 1 from push_subscriptions ps where ps.player_id=${p.id} and not exists(select 1 from channel_opt_outs co where co.player_id=ps.player_id and co.channel='webpush')`)));
        continue;
      }
      if (ch === "popup") {
        available.push(!!(await one(tx,sql`select 1 from player_site_presence sp where sp.player_id=${p.id} and sp.last_seen_at>now()-interval '30 days' and not exists(select 1 from channel_opt_outs co where co.player_id=sp.player_id and co.channel='popup')`)));
        continue;
      }
      available.push(false);
    }
    return channels[available.findIndex(Boolean)] ?? null;
  }

  private async channelCostBase(tx: Tx, tenantId: string, automationId: string, playerIds: string[], activeChannels: string[], base: string): Promise<number | null> {
    const lines: CostLine[] = [];
    for (const channel of activeChannels) {
      if (channel === "whatsapp") {
        const r = await rows(tx, sql`select 'whatsapp'::text as channel,coalesce(w.actual_cost,w.expected_cost)::text as amount,w.currency,to_char(coalesce(w.actual_at,w.created_at),'YYYY-MM-DD') as day,(w.unpriced or coalesce(w.actual_cost,w.expected_cost) is null) as unpriced
          from wa_message_costs w join outbound_messages o on o.id=w.message_id where o.source_id=${automationId} and o.player_id=any(${arr(playerIds)}::uuid[])`);
        lines.push(...r as CostLine[]);
      } else {
        const r = channel === "sms"
          ? await rows(tx, sql`select cm.channel,cm.cost::text as amount,cm.currency,to_char(cm.created_at,'YYYY-MM-DD') as day,cm.status,cm.segments
              from channel_messages cm where cm.source_id=${automationId} and cm.player_id=any(${arr(playerIds)}::uuid[]) and cm.channel='sms'`)
          : await rows(tx, sql`select cm.channel,cm.cost::text as amount,cm.currency,to_char(cm.created_at,'YYYY-MM-DD') as day,(cm.cost>0 and cm.currency is null) as unpriced
          from channel_messages cm where cm.source_id=${automationId} and cm.player_id=any(${arr(playerIds)}::uuid[]) and cm.channel=${channel}`);
        lines.push(...(channel === "sms" ? (r as (CostLine & { status: string; segments: number | null })[]).filter(validSmsCostRecord) : r as CostLine[]));
      }
    }
    const { fx } = await loadFx(tx, tenantId);
    return convertChannelCostsToBase(activeChannels,lines,base,fx);
  }

  private async player(tx: Tx, user: SessionUser, playerId: string): Promise<Row> {
    const p = await one(tx, sql`select p.id, p.brand_id, p.self_excluded,p.self_excluded_until, coalesce(p.rg_level,0)::int as rg_level, p.rg_hold_until, p.risk_score,p.responsible_pause_active,p.responsible_pause_until,p.deposit_limit_active,p.temperature,p.country,p.marketing_consent,p.opted_out_at,
      coalesce((select currency from player_profit_daily d where d.player_id = p.id order by d.date desc limit 1), t.base_currency, b.settings->>'currency', 'USD') as currency
      from players p join brands b on b.id = p.brand_id join tenants t on t.id=p.tenant_id where p.id = ${playerId}`);
    if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
    return p;
  }

  private async recommendation(tx: Tx, user: SessionUser, playerId: string, segmentCache?: Map<string, Proof[]>) {
    const p = await this.player(tx, user, playerId);
    const blocked = blockedReason(p);
    if (blocked) return { playerId, recommendation: { action: "none" as const, expectedIncrementalProfit: "0.00", currency: p.currency, cost: "0.00", reasonCode: blocked, reasonParams: {}, reason: blocked === "self_excluded" ? "Jogador autoexcluído: nenhuma ação de marketing é permitida." : "Jogador sinalizado em risco de jogo responsável: nenhuma ação é permitida.", blockedReason: blocked, evidence: null } };
    const cacheKey = `${p.brand_id}|${p.temperature ?? ""}|${p.country ?? ""}`;
    let candidates = segmentCache?.get(cacheKey);
    if (!candidates) {
    const proofs = await rows(tx, sql`select ap.automation_id, ap.automation_kind, coalesce(j.name,c.name,'ação') as name, ap.state, ap.n_treated, ap.n_control,
      ap.diff::text as diff, ap.incremental_total::text as incremental_total, ap.bonus_cost::text as bonus_cost, ap.days_observed,
      ap.ci_low::text as ci_low, ap.day::text as day
      from automation_proof ap left join journeys j on ap.automation_kind = 'journey' and j.id = ap.automation_id
      left join campaigns c on ap.automation_kind = 'campaign' and c.id = ap.automation_id
      where ap.brand_id = ${p.brand_id} and ap.day = (select max(p2.day) from automation_proof p2 where p2.automation_id = ap.automation_id)
      order by ap.day desc limit 100`);
    const eligible: Proof[] = [];
    const negative: Proof[] = [];
    const settings = await one(tx, sql`select window_days,min_days,min_players_arm,winsor_pct,alpha from uplift_settings where tenant_id=${user.tenantId}`);
    const W = Number(settings?.window_days ?? 7);
    for (const proof of proofs as Proof[]) {
      const cohort = await rows(tx, sql`select a.player_id,a.grp,coalesce(sum(d.net_profit),0)::float8 -
          (select coalesce(sum(t.amount_base),0)::float8 from transactions t where t.player_id=a.player_id and t.kind='chargeback' and t.occurred_at>=a.assigned_on and t.occurred_at<a.assigned_on+${W}::int) as net,
          coalesce(sum(d.bonus_cost),0)::float8 as bonus_cost
        from automation_assignments a left join player_profit_daily d on d.player_id=a.player_id and d.date>=a.assigned_on and d.date<a.assigned_on+${W}::int
        where a.automation_id=${proof.automation_id} and a.temperature is not distinct from ${p.temperature} and a.country is not distinct from coalesce(${p.country},'')
          and a.assigned_on+${W}::int<=current_date group by a.player_id,a.grp,a.assigned_on`);
      const treated = cohort.filter((u) => u.grp === "tratado");
      const control = cohort.filter((u) => u.grp !== "tratado");
      const winsorized = winsorizeArms(treated.map((u) => Number(u.net)),control.map((u) => Number(u.net)),Number(settings?.winsor_pct ?? 1));
      const ci = sequentialCI(armStats(winsorized.t), armStats(winsorized.c),
        { alpha: Number(settings?.alpha ?? 0.05), nRef: Number(settings?.min_players_arm ?? 100) });
      const first = await one(tx, sql`select min(assigned_on)::text as d from automation_assignments where automation_id=${proof.automation_id} and temperature is not distinct from ${p.temperature} and country is not distinct from coalesce(${p.country},'')`);
      const daysObserved = first?.d ? Math.max(0, Math.floor((clockNow().getTime()-Date.parse(`${String(first.d).slice(0,10)}T00:00:00Z`))/86_400_000)) : 0;
      if (!ci) continue;
      const state = proofState(ci,daysObserved,{minDays:Number(settings?.min_days ?? 7),minPlayersPerArm:Number(settings?.min_players_arm ?? 100)});
      const segmentProof = {...proof,state,diff:String(ci.diff),ci_low:String(ci.lower),ci_high:String(ci.upper),n_treated:treated.length,n_control:control.length,days_observed:daysObserved,bonus_cost:String(treated.reduce((sum,u)=>sum+Number(u.bonus_cost),0)),treated_player_ids:treated.map((u) => u.player_id)};
      if (state === "prejuizo_provado") { negative.push(segmentProof); continue; }
      if (state === "provado_lucro") eligible.push(segmentProof);
    }
    candidates = [...eligible, ...negative];
    segmentCache?.set(cacheKey, candidates);
    }
    const assigned = candidates.length ? await rows(tx, sql`select automation_id from automation_assignments where player_id=${playerId} and automation_id=any(${arr(candidates.map((x) => x.automation_id))}::uuid[])`) : [];
    const alreadyAssigned = new Set(assigned.map((x) => x.automation_id));
    const applicable: Proof[] = [];
    for (const candidate of candidates) {
      if (alreadyAssigned.has(candidate.automation_id)) continue;
      const audience = await this.audienceEligible(tx,user,p,candidate);
      if (!audience.eligible) continue;
      const ids = candidate.treated_player_ids ?? [];
      const channelCost = await this.channelCostBase(tx,user.tenantId,candidate.automation_id,ids,audience.channels,p.currency);
      if (channelCost === null) continue;
      const perTreated = channelCost / Math.max(candidate.n_treated,1);
      const adjusted = { diff:Number(candidate.diff)-perTreated, lower:Number(candidate.ci_low)-perTreated, upper:Number(candidate.ci_high)-perTreated, se:0,nT:candidate.n_treated,nC:candidate.n_control };
      const state = candidate.state === "provado_lucro" && adjusted.lower > 0 ? "provado_lucro" : candidate.state === "prejuizo_provado" && adjusted.upper < 0 ? "prejuizo_provado" : "sem_prova";
      const net = {...candidate,state,diff:String(adjusted.diff),ci_low:String(adjusted.lower),ci_high:String(adjusted.upper),channel_cost:String(channelCost),cost_known:true,channel:audience.selectedChannel};
      if (state === "provado_lucro" || state === "prejuizo_provado") applicable.push(net);
    }
    const picked = chooseNextBestAction(applicable);
    return { playerId, recommendation: { ...picked, currency: p.currency, blockedReason: null } };
  }

  get(user: SessionUser, playerId: string) {
    return this.db.withTenant(user.tenantId, (tx) => this.recommendation(tx, user, playerId));
  }

  async queue(user: SessionUser, brandId?: string, limit = 100, playerIds?: string[]) {
    if (brandId && !allowedBrand(user, brandId)) throw notFound("casa");
    if (playerIds && (playerIds.length > 200 || playerIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))) throw badRequest("playerIds inválidos (máximo 200 UUIDs)");
    const ids = await this.db.withTenant(user.tenantId, async (tx) => {
      const brandScope = brandId ? sql`and p.brand_id = ${brandId}` : user.brandIds === "all" ? sql`` : sql`and p.brand_id = any(${arr(user.brandIds)}::uuid[])`;
      const selected = playerIds?.length ? sql`and p.id = any(${arr(playerIds)}::uuid[])` : sql``;
      return rows(tx, sql`select p.id from players p where true ${brandScope} ${selected} order by p.updated_at desc, p.id limit ${Math.max(1, Math.min(200, limit))}`);
    });
    return this.db.withTenant(user.tenantId, async (tx) => {
      const segmentCache = new Map<string, Proof[]>();
      const items = [];
      for (const p of ids) items.push(await this.recommendation(tx, user, p.id, segmentCache));
      return { items };
    });
  }

  async requestApproval(user: SessionUser, playerId: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const result = await this.recommendation(tx, user, playerId);
      const rec = result.recommendation;
      if (rec.action === "none" || !rec.evidence || Number(rec.expectedIncrementalProfit) <= 0) throw new ApiException(409, "no_positive_recommendation", rec.reason);
      const existing = await one(tx, sql`select id from next_best_action_approvals where player_id = ${playerId} and status = 'pending' order by created_at desc limit 1`);
      if (existing) return { id: existing.id, status: "pending", reused: true };
      const p = await this.player(tx, user, playerId);
      const created = await one(tx, sql`insert into next_best_action_approvals (tenant_id,brand_id,player_id,action,channel,expected_incremental_profit,cost,currency,reason_code,reason_params,reason,evidence,created_by)
        values (${user.tenantId},${p.brand_id},${playerId},${rec.action},${rec.channel},${rec.expectedIncrementalProfit},${rec.cost},${rec.currency},${rec.reasonCode},${JSON.stringify(rec.reasonParams)}::jsonb,${rec.reason},${JSON.stringify(rec.evidence)}::jsonb,${user.id}) returning id`);
      await this.audit.log(tx, user.tenantId, user, "next_best_action.submitted", { type: "next_best_action_approval", id: created!.id }, { playerId, brandId: p.brand_id, action: rec.action, expectedIncrementalProfit: rec.expectedIncrementalProfit, cost: rec.cost, evidence: rec.evidence }, ip);
      return { id: created!.id, status: "pending", reused: false };
    });
  }

  async approvals(user: SessionUser, status = "pending") {
    if (!["pending", "approved", "rejected", "all"].includes(status)) throw badRequest("status inválido");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const state = status === "all" ? sql`` : sql`and a.status = ${status}`;
      const r = await rows(tx, sql`select a.id,a.brand_id as "brandId",a.player_id as "playerId",a.action,a.channel,a.expected_incremental_profit::text as "expectedIncrementalProfit",a.cost::text,a.currency,a.reason_code as "reasonCode",a.reason_params as "reasonParams",a.reason,a.evidence,a.status,a.created_at as "createdAt",a.created_by as "createdBy",p.name as "playerName"
        from next_best_action_approvals a join players p on p.id=a.player_id where true ${state} order by a.created_at desc limit 200`);
      return { items: r.filter((x) => allowedBrand(user, x.brandId)) };
    });
  }

  async decide(user: SessionUser, id: string, decision: "approved" | "rejected", ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await one(tx, sql`select * from next_best_action_approvals where id=${id} for update`);
      if (!a || !allowedBrand(user, a.brand_id)) throw notFound("aprovação");
      if (a.status !== "pending") throw new ApiException(409, "approval_already_decided", "esta recomendação já foi decidida");
      if (a.created_by === user.id) throw new ApiException(403, "approval_separation_required", "outra pessoa deve revisar esta recomendação");
      if (decision === "approved") {
        const p = await one(tx, sql`select id,brand_id,self_excluded,self_excluded_until,coalesce(rg_level,0)::int as rg_level,rg_hold_until,risk_score,responsible_pause_active,responsible_pause_until,deposit_limit_active,marketing_consent,opted_out_at,phone_hash,phone_enc,email_enc from players where id=${a.player_id} for update`);
        if (!p || blockedReason(p)) throw new ApiException(409, "responsible_gaming_block", "jogador agora está bloqueado por jogo responsável");
        if (!a.channel || !await this.selectAvailableChannel(tx,p,[a.channel])) throw new ApiException(409,"marketing_consent_required","consentimento ou contato do canal não está ativo");
      }
      await tx.execute(sql`update next_best_action_approvals set status=${decision},decided_by=${user.id},decided_at=now() where id=${id}`);
      await this.audit.log(tx,user.tenantId,user,`next_best_action.${decision}`,{type:"next_best_action_approval",id},{action:a.action,playerId:a.player_id,brandId:a.brand_id},ip);
      return { id, status: decision };
    });
  }
}
