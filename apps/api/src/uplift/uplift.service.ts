import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { arr, DbService, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import {
  armStats, bandOf, classifySegment, decileCuts, proofState, sequentialCI, shouldAutoPause, thompsonAllocate, winsorizeArms,
  type ProofState, type SegmentClass, type SeqCI,
} from "./stats.js";
import { loadUpliftSettings, toSettings, type UpliftSettings } from "./holdout.js";

const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => day(new Date(Date.parse(`${s}T00:00:00Z`) + n * 86_400_000));
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : "0.00");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const settingsSchema = z.object({
  globalHoldoutPct: z.number().min(0).max(20),
  defaultControlPct: z.number().min(2).max(50),
  minControlPct: z.number().min(1).max(50),
  autoPause: z.boolean(),
  monthlyBudget: z.number().min(0).nullable(),
  minReturn: z.number().min(-100).max(1000),
  explorationPct: z.number().min(0).max(100),
  variantCapPct: z.number().min(1).max(100),
  windowDays: z.number().int().min(1).max(90),
  minDays: z.number().int().min(1).max(365),
  minPlayersArm: z.number().int().min(2).max(1_000_000),
  segMinPlayers: z.number().int().min(2).max(1_000_000),
  winsorPct: z.number().min(0).max(10),
  alpha: z.number().min(0.001).max(0.2),
  bonusCap30d: z.number().min(0).nullable(),
  lossBlockAmount: z.number().min(0).nullable(),
  creatorPriority: z.boolean(),
}).partial().refine((b) => b.defaultControlPct === undefined || b.minControlPct === undefined || b.defaultControlPct >= b.minControlPct, { message: "controle padrao menor que o minimo" });

export interface ProofMeasure {
  ci: SeqCI | null; state: ProofState; nT: number; nC: number; meanT: number; meanC: number; bonusCost: number; incremental: number; roi: number | null; daysObserved: number;
}
interface Unit { player: string; grp: string; day: string; variant: string | null; temperature: string; country: string; brand: string; net: number; bc: number; pre: number }

@Injectable()
export class UpliftService {
  private readonly log = new Logger(UpliftService.name);
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  // ------------------------------------------------------------------ configuracao
  getSettings(user: SessionUser): Promise<UpliftSettings> {
    return this.db.withTenant(user.tenantId, (tx) => loadUpliftSettings(tx, user.tenantId));
  }
  async putSettings(user: SessionUser, body: z.infer<typeof settingsSchema>, ip?: string): Promise<UpliftSettings> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const cur = await loadUpliftSettings(tx, user.tenantId);
      const m = { ...cur, ...body };
      if (m.defaultControlPct < m.minControlPct) throw badRequest("o controle padrao nao pode ficar abaixo do minimo");
      await tx.execute(sql`
        update uplift_settings set global_holdout_pct = ${m.globalHoldoutPct}, default_control_pct = ${m.defaultControlPct}, min_control_pct = ${m.minControlPct},
          auto_pause = ${m.autoPause}, monthly_budget = ${m.monthlyBudget}, min_return = ${m.minReturn}, exploration_pct = ${m.explorationPct},
          variant_cap_pct = ${m.variantCapPct}, window_days = ${m.windowDays}, min_days = ${m.minDays}, min_players_arm = ${m.minPlayersArm},
          seg_min_players = ${m.segMinPlayers}, winsor_pct = ${m.winsorPct}, alpha = ${m.alpha}, bonus_cap_30d = ${m.bonusCap30d},
          loss_block_amount = ${m.lossBlockAmount}, creator_priority = ${m.creatorPriority}, updated_at = now()
        where tenant_id = ${user.tenantId}`);
      await this.audit.log(tx, user.tenantId, user, "uplift.settings", { type: "uplift_settings" }, { changed: Object.keys(body), before: cur, after: body }, ip);
      await this.alog(tx, user.tenantId, { kind: "configuracao", actor: user.id, summary: `settings: ${Object.keys(body).join(", ")}`, details: { before: cur, after: body } });
      return loadUpliftSettings(tx, user.tenantId);
    });
  }

  private async alog(tx: Tx, tenantId: string, e: { kind: string; actor: string; summary: string; brandId?: string | null; automationId?: string | null; details?: unknown; undo?: unknown }): Promise<number> {
    const r = await one(tx, sql`
      insert into autopilot_log (tenant_id, brand_id, automation_id, kind, actor, summary, details, undo)
      values (${tenantId}, ${e.brandId ?? null}, ${e.automationId ?? null}, ${e.kind}, ${e.actor}, ${e.summary}, ${JSON.stringify(e.details ?? {})}::jsonb, ${e.undo ? JSON.stringify(e.undo) : null}::jsonb)
      returning id`);
    return Number(r!.id);
  }

  async setControls(user: SessionUser, automationId: string, b: { controlPct?: number | null; autoPause?: boolean | null }, ip?: string) {
    if (!UUID.test(automationId)) throw notFound("automacao");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await this.findAutomation(tx, automationId);
      if (!a || !allowedBrand(user, a.brand_id)) throw notFound("automacao");
      const S = await loadUpliftSettings(tx, user.tenantId);
      if (b.controlPct != null && b.controlPct < S.minControlPct) throw badRequest(`controle minimo da casa: ${S.minControlPct}%`);
      await tx.execute(sql`
        insert into automation_controls (tenant_id, automation_id, automation_kind, control_pct, auto_pause)
        values (${user.tenantId}, ${automationId}, ${a.kind}, ${b.controlPct ?? null}, ${b.autoPause ?? null})
        on conflict (automation_id) do update set control_pct = ${b.controlPct ?? null}, auto_pause = ${b.autoPause ?? null}, updated_at = now()`);
      if (a.kind === "campaign" && b.controlPct != null) await tx.execute(sql`update campaigns set control_pct = ${Math.round(b.controlPct)} where id = ${automationId} and status = 'rascunho'`);
      await this.audit.log(tx, user.tenantId, user, "uplift.controls", { type: a.kind, id: automationId }, b, ip);
      return { ok: true };
    });
  }

  private async findAutomation(tx: Tx, id: string): Promise<{ id: string; kind: "journey" | "campaign"; brand_id: string; name: string; status: string } | null> {
    const j = await one(tx, sql`select id, brand_id, name, status from journeys where id = ${id}`);
    if (j) return { ...(j as any), kind: "journey" };
    const c = await one(tx, sql`select id, brand_id, name, status from campaigns where id = ${id}`);
    return c ? { ...(c as any), kind: "campaign" } : null;
  }

  // ------------------------------------------------------------------ medicao: lucro incremental com intervalo sequencial
  private async units(tx: Tx, where: ReturnType<typeof sql>, W: number, today: string): Promise<Unit[]> {
    const r = await rows(tx, sql`
      select a.player_id, a.grp, a.assigned_on::text as d, a.variant_id, coalesce(a.temperature, '') as temperature, a.country, a.brand_id,
             coalesce(sum(p.net_profit), 0)::float8 as net, coalesce(sum(p.bonus_cost), 0)::float8 as bc,
             (select coalesce(sum(q.net_profit), 0)::float8 from player_profit_daily q where q.player_id = a.player_id and q.date >= a.assigned_on - 90 and q.date < a.assigned_on) as pre
      from automation_assignments a
      left join player_profit_daily p on p.player_id = a.player_id and p.date >= a.assigned_on and p.date < a.assigned_on + ${W}::int
      where ${where} and a.assigned_on + ${W}::int <= ${today}::date
      group by a.player_id, a.grp, a.assigned_on, a.variant_id, a.temperature, a.country, a.brand_id`);
    return r.map((x) => ({ player: x.player_id, grp: x.grp, day: String(x.d).slice(0, 10), variant: x.variant_id, temperature: x.temperature, country: x.country, brand: x.brand_id, net: x.net, bc: x.bc, pre: x.pre }));
  }

  /** Diferenca do lucro real por jogador (tratados x controle: local + global) na janela, com intervalo sequencial e caudas winsorizadas. */
  measure(units: Unit[], S: UpliftSettings, daysObserved: number): ProofMeasure {
    const T = units.filter((u) => u.grp === "tratado"), C = units.filter((u) => u.grp !== "tratado");
    const w = winsorizeArms(T.map((u) => u.net), C.map((u) => u.net), S.winsorPct);
    const st = armStats(w.t), sc = armStats(w.c);
    const ci = sequentialCI(st, sc, { alpha: S.alpha, nRef: S.minPlayersArm });
    const bonusCost = T.reduce((s, u) => s + u.bc, 0);
    const incremental = ci ? ci.diff * st.n : 0;
    return {
      ci, state: proofState(ci, daysObserved, { minDays: S.minDays, minPlayersPerArm: S.minPlayersArm }), nT: st.n, nC: sc.n, meanT: st.mean, meanC: sc.mean,
      bonusCost, incremental, roi: bonusCost > 0 && ci ? incremental / bonusCost : null, daysObserved,
    };
  }

  // ------------------------------------------------------------------ piloto automatico: execucao diaria
  /** Roda a prova de todas as automacoes, auto-pausa, realocacao de variantes, orcamento e decis. Idempotente por dia (force = refaz). */
  async runDaily(force = false): Promise<number> {
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      try {
        if (await this.runTenant(t.id, force)) n++;
      } catch (e) {
        this.log.warn(`prova de lucro (${t.id}): ${(e as Error).message}`);
      }
    }
    return n;
  }

  async runTenant(tenantId: string, force = false, nowD: Date = clockNow()): Promise<boolean> {
    const today = day(nowD);
    return this.db.withTenant(tenantId, async (tx) => {
      const S = await loadUpliftSettings(tx, tenantId);
      if (!force && S.lastRunDay === today) return false;
      await this.refreshCutoffs(tx, tenantId, today);
      const autos = await rows(tx, sql`select distinct automation_id, automation_kind, brand_id from automation_assignments`);
      for (const a of autos) await this.proveOne(tx, tenantId, S, a.automation_id, a.automation_kind, a.brand_id, today);
      await this.reallocateAll(tx, tenantId, S, today, "autopilot");
      await this.checkBudget(tx, tenantId, S, today);
      await tx.execute(sql`update uplift_settings set last_run_day = ${today}::date where tenant_id = ${tenantId}`);
      return true;
    });
  }

  private async proveOne(tx: Tx, tenantId: string, S: UpliftSettings, id: string, kind: "journey" | "campaign", brandId: string, today: string) {
    const first = await one(tx, sql`select min(assigned_on)::text as d from automation_assignments where automation_id = ${id}`);
    const daysObserved = first?.d ? Math.max(0, Math.round((Date.parse(today) - Date.parse(String(first.d).slice(0, 10))) / 86_400_000)) : 0;
    const u = await this.units(tx, sql`a.automation_id = ${id}`, S.windowDays, today);
    const m = this.measure(u, S, daysObserved);
    await tx.execute(sql`
      insert into automation_proof (tenant_id, brand_id, automation_kind, automation_id, day, state, n_treated, n_control, mean_treated, mean_control, diff, ci_low, ci_high, incremental_total, bonus_cost, days_observed, roi)
      values (${tenantId}, ${brandId}, ${kind}, ${id}, ${today}::date, ${m.state}, ${m.nT}, ${m.nC}, ${m.meanT}, ${m.meanC}, ${m.ci?.diff ?? 0}, ${m.ci?.lower ?? null}, ${m.ci?.upper ?? null},
              ${m.incremental}, ${m.bonusCost}, ${daysObserved}, ${m.roi === null ? null : Math.max(-9_999_999, Math.min(9_999_999, m.roi))})
      on conflict (automation_id, day) do update set state = excluded.state, n_treated = excluded.n_treated, n_control = excluded.n_control, mean_treated = excluded.mean_treated,
        mean_control = excluded.mean_control, diff = excluded.diff, ci_low = excluded.ci_low, ci_high = excluded.ci_high, incremental_total = excluded.incremental_total,
        bonus_cost = excluded.bonus_cost, days_observed = excluded.days_observed, roi = excluded.roi, computed_at = now()`);
    const ctl = await one(tx, sql`select auto_pause, paused_by_autopilot, snoozed_until::text as sn from automation_controls where automation_id = ${id}`);
    const autoPause = ctl?.auto_pause ?? S.autoPause;
    if (!ctl?.paused_by_autopilot && shouldAutoPause(m.state, autoPause, ctl?.sn ? String(ctl.sn).slice(0, 10) : null, today)) {
      await this.autoPause(tx, tenantId, id, kind, brandId, m);
    }
  }

  /** Pausa sozinha (reversivel): reguas viram "pausada"; campanhas param de ofertar e cancelam o que estava na fila. */
  private async autoPause(tx: Tx, tenantId: string, id: string, kind: "journey" | "campaign", brandId: string, m: ProofMeasure) {
    const a = await this.findAutomation(tx, id);
    if (!a) return;
    let prev: string | null = a.status;
    if (kind === "journey") {
      if (a.status !== "ativa") return;
      await tx.execute(sql`update journeys set status = 'pausada', updated_at = now() where id = ${id}`);
    } else {
      await tx.execute(sql`update outbound_messages set status = 'cancelada' where campaign_id = ${id} and status = 'na_fila'`);
      await tx.execute(sql`update channel_messages set status = 'cancelada' where campaign_id = ${id} and status = 'na_fila'`);
    }
    await tx.execute(sql`
      insert into automation_controls (tenant_id, automation_id, automation_kind, paused_by_autopilot, prev_status)
      values (${tenantId}, ${id}, ${kind}, true, ${prev})
      on conflict (automation_id) do update set paused_by_autopilot = true, prev_status = ${prev}, updated_at = now()`);
    const details = { name: a.name, kind, diff: m.ci?.diff, lower: m.ci?.lower, upper: m.ci?.upper, nT: m.nT, nC: m.nC };
    const logId = await this.alog(tx, tenantId, {
      kind: "auto_pausa", actor: "autopilot", brandId, automationId: id, summary: `auto-pausa: ${a.name}`, details,
      undo: { type: "auto_pausa", automationId: id, automationKind: kind, prevStatus: prev },
    });
    await tx.execute(sql`
      insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at)
      values (${tenantId}, ${brandId}, 'auto_pausa', ${`${id}:${day(clockNow())}`}, ${JSON.stringify({ ...details, logId })}::jsonb, ${clockNow()})
      on conflict do nothing`);
    await this.audit.log(tx, tenantId, null, "uplift.auto_pause", { type: kind, id }, details);
  }

  // ------------------------------------------------------------------ orcamento e decis
  private async checkBudget(tx: Tx, tenantId: string, S: UpliftSettings, today: string) {
    const r = await one(tx, sql`select coalesce(sum(bonus_cost), 0)::float8 as v from player_profit_daily where date >= date_trunc('month', ${today}::date)::date and date <= ${today}::date`);
    const spent = Number(r?.v ?? 0);
    const blocked = S.monthlyBudget !== null && spent >= S.monthlyBudget;
    await tx.execute(sql`update uplift_settings set budget_spent = ${f2(spent)}::numeric, budget_blocked = ${blocked} where tenant_id = ${tenantId}`);
    if (blocked !== S.budgetBlocked) {
      await this.alog(tx, tenantId, { kind: "orcamento", actor: "autopilot", summary: blocked ? "orcamento mensal esgotado: novas ofertas de bonus pausadas" : "orcamento disponivel: ofertas liberadas", details: { spent, budget: S.monthlyBudget } });
    }
  }

  private async refreshCutoffs(tx: Tx, tenantId: string, today: string) {
    const r = await rows(tx, sql`select brand_id, player_id, sum(net_profit)::float8 as v from player_profit_daily where date > (${today}::date - 90) and date <= ${today}::date group by brand_id, player_id`);
    const by = new Map<string, number[]>();
    for (const x of r) (by.get(x.brand_id) ?? by.set(x.brand_id, []).get(x.brand_id)!).push(x.v);
    for (const [brandId, v] of by) {
      if (v.length < 10) continue;
      await tx.execute(sql`
        insert into value_cutoffs (tenant_id, brand_id, cuts, computed_on) values (${tenantId}, ${brandId}, ${JSON.stringify(decileCuts(v))}::jsonb, ${today}::date)
        on conflict (brand_id) do update set cuts = excluded.cuts, computed_on = excluded.computed_on`);
    }
  }

  // ------------------------------------------------------------------ variantes (Thompson sampling)
  async setVariants(user: SessionUser, campaignId: string, bonusIds: { bonusId: string; capPct?: number | null }[], ip?: string) {
    if (!UUID.test(campaignId)) throw notFound("campanha");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await one(tx, sql`select id, brand_id, name from campaigns where id = ${campaignId}`);
      if (!c || !allowedBrand(user, c.brand_id)) throw notFound("campanha");
      for (const b of bonusIds) if (!(await one(tx, sql`select 1 from bonus_catalog where id = ${b.bonusId} and brand_id = ${c.brand_id}`))) throw badRequest("bonus nao encontrado nesta casa");
      const keep = bonusIds.map((b) => b.bonusId);
      await tx.execute(sql`update offer_variants set active = false where campaign_id = ${campaignId} and not (bonus_id = any(${arr(keep)}::uuid[]))`);
      const w = bonusIds.length ? 1 / bonusIds.length : 0;
      for (const b of bonusIds) {
        await tx.execute(sql`
          insert into offer_variants (tenant_id, campaign_id, bonus_id, weight, cap_pct, active) values (${user.tenantId}, ${campaignId}, ${b.bonusId}, ${w}, ${b.capPct ?? null}, true)
          on conflict (campaign_id, bonus_id) do update set cap_pct = ${b.capPct ?? null}, active = true`);
      }
      await this.audit.log(tx, user.tenantId, user, "uplift.variants", { type: "campaign", id: campaignId }, { bonusIds }, ip);
      return this.variantsOf(tx, campaignId);
    });
  }
  private async variantsOf(tx: Tx, campaignId: string) {
    const r = await rows(tx, sql`select v.id, v.bonus_id, b.name, v.weight::float8 as weight, v.cap_pct::float8 as cap_pct, v.active from offer_variants v join bonus_catalog b on b.id = v.bonus_id where v.campaign_id = ${campaignId} order by b.name`);
    return r.map((x) => ({ id: x.id, bonusId: x.bonus_id, name: x.name, weight: x.weight, capPct: x.cap_pct, active: x.active }));
  }
  getVariants(user: SessionUser, campaignId: string) {
    if (!UUID.test(campaignId)) throw notFound("campanha");
    return this.db.withTenant(user.tenantId, (tx) => this.variantsOf(tx, campaignId));
  }

  /** Realoca o trafego entre variantes de cada campanha (diario). Registra no log com o estado anterior (desfazer). */
  async reallocateAll(tx: Tx, tenantId: string, S: UpliftSettings, today: string, actor: string, only?: string) {
    const cs = await rows(tx, sql`select campaign_id, brand_id from offer_variants v join campaigns c on c.id = v.campaign_id where v.active ${only ? sql`and v.campaign_id = ${only}` : sql``} group by campaign_id, brand_id having count(*) > 1`);
    for (const c of cs) await this.reallocate(tx, tenantId, S, c.campaign_id, c.brand_id, today, actor);
  }
  private async reallocate(tx: Tx, tenantId: string, S: UpliftSettings, campaignId: string, brandId: string, today: string, actor: string) {
    const vs = await rows(tx, sql`select id, bonus_id, weight::float8 as weight, cap_pct::float8 as cap_pct from offer_variants where campaign_id = ${campaignId} and active order by id`);
    if (vs.length < 2) return null;
    const u = (await this.units(tx, sql`a.automation_id = ${campaignId} and a.grp = 'tratado'`, S.windowDays, today));
    const stats = vs.map((v) => {
      const a = armStats(u.filter((x) => x.variant === v.id).map((x) => x.net));
      return { id: v.id as string, ...a, capPct: v.cap_pct as number | null };
    });
    const w = thompsonAllocate(stats, { explorationPct: S.explorationPct, defaultCapPct: S.variantCapPct, seed: `${campaignId}:${today}` });
    const prev = vs.map((v) => ({ variantId: v.id, weight: v.weight }));
    for (const v of vs) await tx.execute(sql`update offer_variants set weight = ${w.get(v.id) ?? 0} where id = ${v.id}`);
    const next = vs.map((v) => ({ variantId: v.id, weight: w.get(v.id) ?? 0 }));
    const name = (await one(tx, sql`select name from campaigns where id = ${campaignId}`))?.name ?? campaignId;
    await this.alog(tx, tenantId, {
      kind: "realocacao", actor, brandId, automationId: campaignId, summary: `realocacao de variantes: ${name}`,
      details: { exploration: S.explorationPct, cap: S.variantCapPct, stats: stats.map((s) => ({ id: s.id, n: s.n, mean: s.mean })), next },
      undo: { type: "realocacao", campaignId, previous: prev },
    });
    return next;
  }
  async reallocateNow(user: SessionUser, campaignId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await one(tx, sql`select brand_id from campaigns where id = ${campaignId}`);
      if (!c || !allowedBrand(user, c.brand_id)) throw notFound("campanha");
      const S = await loadUpliftSettings(tx, user.tenantId);
      await this.reallocate(tx, user.tenantId, S, campaignId, c.brand_id, day(clockNow()), user.id);
      return this.variantsOf(tx, campaignId);
    });
  }

  // ------------------------------------------------------------------ painel "Prova de lucro"
  async proof(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const S = await loadUpliftSettings(tx, user.tenantId);
      const base = await this.marginBase(tx);
      const list = await rows(tx, sql`
        select 'journey' as kind, j.id, j.brand_id, j.name, j.status from journeys j where j.status in ('ativa','pausada')
        union all select 'campaign', c.id, c.brand_id, c.name, c.status from campaigns c where c.status in ('enviando','concluida','agendada')
        order by name`);
      const out = [] as any[];
      for (const a of list) {
        if (!allowedBrand(user, a.brand_id) || (brandId && brandId !== a.brand_id)) continue;
        const p = await one(tx, sql`select * from automation_proof where automation_id = ${a.id} order by day desc limit 1`);
        const ctl = await one(tx, sql`select control_pct::float8 as control_pct, auto_pause, paused_by_autopilot, snoozed_until from automation_controls where automation_id = ${a.id}`);
        const cnt = await one(tx, sql`select count(*) filter (where grp = 'tratado')::int as t, count(*) filter (where grp <> 'tratado')::int as c from automation_assignments where automation_id = ${a.id}`);
        const hist = await rows(tx, sql`select day::text as day, diff::float8 as diff, ci_low::float8 as lo, ci_high::float8 as hi from automation_proof where automation_id = ${a.id} order by day desc limit 30`);
        const variants = a.kind === "campaign" ? await this.variantsOf(tx, a.id) : [];
        const roi = p?.roi == null ? null : Number(p.roi);
        const margin = await this.journeyMargin(tx, a.id, S.windowDays, p, base);
        out.push({
          automationId: a.id, kind: a.kind, brandId: a.brand_id, name: a.name, status: a.status,
          state: (p?.state ?? "aprendendo") as ProofState, nTreated: p ? p.n_treated : cnt!.t, nControl: p ? p.n_control : cnt!.c,
          assigned: { treated: cnt!.t, control: cnt!.c },
          diff: p ? Number(p.diff) : null, ciLow: p?.ci_low == null ? null : Number(p.ci_low), ciHigh: p?.ci_high == null ? null : Number(p.ci_high),
          incrementalTotal: p ? Number(p.incremental_total) : 0, bonusCost: p ? Number(p.bonus_cost) : 0, roi, daysObserved: p?.days_observed ?? 0, computedDay: p ? String(p.day).slice(0, 10) : null,
          belowMinReturn: p?.state === "provado_lucro" && roi !== null && roi < S.minReturn,
          autoPause: ctl?.auto_pause ?? S.autoPause, autoPauseOverride: ctl?.auto_pause ?? null, pausedByAutopilot: !!ctl?.paused_by_autopilot,
          controlPct: ctl?.control_pct ?? S.defaultControlPct, effectiveControlPct: Math.max(S.minControlPct, ctl?.control_pct ?? S.defaultControlPct),
          history: hist.reverse(), variants, margin,
        });
      }
      return { currency: (await one(tx, sql`select currency from player_profit_daily limit 1`))?.currency ?? null, settings: S, items: out };
    });
  }

  // ------------------------------------------------------------------ T29: margem incremental por jornada
  /** Custos que o dono ainda não cadastrou (a margem sai sem eles e a tela avisa). */
  private async marginBase(tx: Tx) {
    const c = await one(tx, sql`
      select (select currency from player_profit_daily limit 1) as currency,
        coalesce((select default_royalty_pct > 0 from cost_settings limit 1), false) or exists (select 1 from cost_providers where royalty_pct > 0) as royalty,
        coalesce((select default_payment_pct > 0 or default_payment_fixed > 0 from cost_settings limit 1), false) or exists (select 1 from cost_payment_fees) as fees,
        exists (select 1 from cost_country_taxes) as taxes`);
    const missing: string[] = [];
    if (!c?.royalty) missing.push("royalty");
    if (!c?.fees) missing.push("payment_fees");
    if (!c?.taxes) missing.push("taxes");
    return { currency: (c?.currency ?? null) as string | null, missing };
  }

  /**
   * Margem incremental = lucro real incremental (já sem bônus, royalty, taxas de pagamento, imposto e comissões; vem da prova de lucro)
   * − chargebacks incrementais (tratados × controle, mesma janela) − custo de canal pago (WhatsApp/BM) da automação.
   * Intervalo: o mesmo da prova, deslocado pelos custos. Nunca inventa custo: o que falta aparece em `missing`.
   */
  private async journeyMargin(tx: Tx, id: string, W: number, p: Row | null | undefined, base: { currency: string | null; missing: string[] }) {
    const cb = await one(tx, sql`
      select count(*) filter (where grp = 'tratado')::int as nt, count(*) filter (where grp <> 'tratado')::int as nc,
        coalesce(sum(cb) filter (where grp = 'tratado'), 0)::float8 as cbt, coalesce(sum(cb) filter (where grp <> 'tratado'), 0)::float8 as cbc
      from (
        select a.grp, (select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = a.player_id and t.kind = 'chargeback'
          and t.occurred_at >= a.assigned_on and t.occurred_at < a.assigned_on + ${W}::int) as cb
        from automation_assignments a where a.automation_id = ${id}
      ) x`);
    const ch = await one(tx, sql`
      select coalesce(sum(cost), 0)::float8 as cost, count(*) filter (where unpriced)::int as unpriced,
        array_remove(array_agg(distinct currency), null) as currencies from (
          select coalesce(w.actual_cost, w.expected_cost) as cost, w.unpriced, w.currency
            from wa_message_costs w join outbound_messages o on o.id = w.message_id where o.source_id = ${id}
          union all
          select cm.cost, (cm.channel = 'sms' and cm.cost > 0 and cm.currency is null) as unpriced, cm.currency
            from channel_messages cm where cm.source_type = 'journey' and cm.source_id = ${id} and cm.status in ('enviada','entregue','lida')
        ) costs`);
    const missing = [...base.missing];
    if (Number(ch?.unpriced ?? 0) > 0) missing.push("channel_prices");
    const currencies = (ch?.currencies ?? []) as string[];
    const channelComparable = currencies.every((c) => !base.currency || c === base.currency);
    if (!channelComparable) missing.push("channel_currency");
    const nT = Number(cb?.nt ?? 0), nC = Number(cb?.nc ?? 0);
    const chargebacks = nT > 0 && nC > 0 ? (Number(cb!.cbt) / nT - Number(cb!.cbc) / nC) * nT : 0;
    const channelCost = channelComparable ? Number(ch?.cost ?? 0) : 0;
    const costs = chargebacks + channelCost;
    const incremental = p ? Number(p.incremental_total) : 0;
    const nProof = p ? Number(p.n_treated) : 0;
    return {
      currency: base.currency, windowDays: W, incrementalProfit: incremental, chargebacks, channelCost,
      channelCostOtherCurrency: channelComparable ? null : { amount: Number(ch?.cost ?? 0), currencies },
      margin: incremental - costs,
      low: p?.ci_low == null ? null : Number(p.ci_low) * nProof - costs,
      high: p?.ci_high == null ? null : Number(p.ci_high) * nProof - costs,
      missing,
    };
  }

  // ------------------------------------------------------------------ relatorio "Bonus desperdicado"
  async waste(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const S = await loadUpliftSettings(tx, user.tenantId);
      const today = day(clockNow());
      // 1o contato de cada jogador (ITT: o braco da primeira decisao), so quem JA passou pelo filtro de jogo responsavel.
      const where = sql`a.created_at = (select min(x.created_at) from automation_assignments x where x.player_id = a.player_id) ${brandId ? sql`and a.brand_id = ${brandId}` : sql``}`;
      const units = (await this.units(tx, where, S.windowDays, today)).filter((u) => allowedBrand(user, u.brand));
      const cutsRows = await rows(tx, sql`select brand_id, cuts from value_cutoffs`);
      const cuts = new Map<string, number[]>(cutsRows.map((c) => [c.brand_id, c.cuts as number[]]));
      for (const [b, us] of groupBy(units, (u) => u.brand)) if (!cuts.has(b)) cuts.set(b, decileCuts(us.map((u) => u.pre)));
      const rules = await rows(tx, sql`select * from bonus_suppression_rules where active`);
      const segs = new Map<string, Unit[]>();
      for (const u of units) {
        const band = bandOf(u.pre, cuts.get(u.brand) ?? []);
        const k = `${u.brand}|${u.temperature}|${band}|${u.country}`;
        (segs.get(k) ?? segs.set(k, []).get(k)!).push(u);
      }
      const items = [] as any[];
      for (const [key, us] of segs) {
        const [brand, temperature, valueBand, country] = key.split("|") as [string, string, string, string];
        const T = us.filter((u) => u.grp === "tratado"), C = us.filter((u) => u.grp !== "tratado");
        const wn = winsorizeArms(T.map((u) => u.net), C.map((u) => u.net), S.winsorPct);
        const wg = winsorizeArms(T.map((u) => u.net + u.bc), C.map((u) => u.net + u.bc), S.winsorPct);
        const o = { alpha: S.alpha, nRef: S.segMinPlayers };
        const net = sequentialCI(armStats(wn.t), armStats(wn.c), o), gross = sequentialCI(armStats(wg.t), armStats(wg.c), o);
        const klass: SegmentClass = classifySegment({ nT: T.length, nC: C.length, net, gross, controlGrossMean: armStats(wg.c).mean, controlGrossSe: Math.sqrt(armStats(wg.c).variance / Math.max(wg.c.length, 1)) }, S.segMinPlayers);
        const cost = T.reduce((s, u) => s + u.bc, 0);
        const suppressed = rules.some((r) => (!r.brand_id || r.brand_id === brand) && (!r.temperature || r.temperature === temperature) && (!r.value_band || r.value_band === valueBand) && (!r.country || r.country === country));
        items.push({
          key, brandId: brand, temperature, valueBand, country, nTreated: T.length, nControl: C.length, bonusCost: f2(cost), klass,
          incremental: net ? f2(net.diff * T.length) : null, incrementalLow: net ? f2(net.lower * T.length) : null, incrementalHigh: net ? f2(net.upper * T.length) : null,
          wasted: klass === "compraria_igual" ? f2(cost) : "0.00", alreadySuppressed: suppressed,
        });
      }
      items.sort((a, b) => Number(b.wasted) - Number(a.wasted) || Number(b.bonusCost) - Number(a.bonusCost));
      const sum = (k: SegmentClass) => items.filter((i) => i.klass === k).reduce((s, i) => s + Number(i.bonusCost), 0);
      return {
        windowDays: S.windowDays, minPlayers: S.segMinPlayers,
        totals: {
          bonusCost: f2(items.reduce((s, i) => s + Number(i.bonusCost), 0)), wastedBuyAnyway: f2(sum("compraria_igual")), noResponse: f2(sum("nao_responde")),
          reactsBadly: f2(sum("reage_mal")), persuadable: f2(sum("persuadivel")), insufficient: f2(sum("sem_dados")),
        },
        items,
      };
    });
  }

  /** "Parar bonus para estes segmentos": cria regras de supressao (reversiveis) para os segmentos escolhidos ou, sem escolha, todos os nao persuadiveis provados. */
  async suppressSegments(user: SessionUser, keys: string[] | undefined, ip?: string) {
    const rep = await this.waste(user);
    const pick = rep.items.filter((i) => !i.alreadySuppressed && (keys?.length ? keys.includes(i.key) : ["compraria_igual", "nao_responde", "reage_mal"].includes(i.klass)));
    return this.db.withTenant(user.tenantId, async (tx) => {
      const ids: string[] = [];
      for (const s of pick) {
        const r = await one(tx, sql`
          insert into bonus_suppression_rules (tenant_id, brand_id, temperature, value_band, country, source, klass, created_by)
          values (${user.tenantId}, ${s.brandId}, ${s.temperature || null}, ${s.valueBand}, ${s.country || null}, 'detector', ${s.klass}, ${user.id}) returning id`);
        ids.push(r!.id);
      }
      if (ids.length) {
        await this.alog(tx, user.tenantId, { kind: "supressao", actor: user.id, summary: `bonus parado em ${ids.length} segmento(s)`, details: { segments: pick.map((p) => p.key), saved: pick.reduce((s, p) => s + Number(p.bonusCost), 0) }, undo: { type: "supressao", ruleIds: ids } });
        await this.audit.log(tx, user.tenantId, user, "uplift.suppress", { type: "bonus_suppression_rules" }, { rules: ids.length }, ip);
      }
      return { created: ids.length, ruleIds: ids };
    });
  }

  async listRules(user: SessionUser) {
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`select * from bonus_suppression_rules order by created_at desc`)).filter((r) => !r.brand_id || allowedBrand(user, r.brand_id)).map(ruleView));
  }
  private static readonly ruleBody = z.object({
    brandId: z.string().uuid().nullable().optional(), temperature: z.string().max(40).nullable().optional(),
    valueBand: z.enum(["baixo", "medio", "alto"]).nullable().optional(), country: z.string().max(3).nullable().optional(), active: z.boolean().optional(),
  });
  static get ruleSchema() { return UpliftService.ruleBody; }
  /** V15-8/V15-19: regra de casa exige acesso a ela e que a casa exista no tenant (RLS); regra global exige acesso a todas as casas. */
  private async checkRuleBrand(tx: Tx, user: SessionUser, brandId: string | null | undefined) {
    if (!brandId) { if (user.brandIds !== "all") throw forbidden("regra global exige acesso a todas as casas"); return; }
    if (!allowedBrand(user, brandId) || !(await one(tx, sql`select 1 from brands where id = ${brandId}`))) throw notFound("casa");
  }
  async createRule(user: SessionUser, b: z.infer<typeof UpliftService.ruleBody>, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.checkRuleBrand(tx, user, b.brandId);
      const r = await one(tx, sql`
        insert into bonus_suppression_rules (tenant_id, brand_id, temperature, value_band, country, source, active, created_by)
        values (${user.tenantId}, ${b.brandId ?? null}, ${b.temperature ?? null}, ${b.valueBand ?? null}, ${b.country?.toUpperCase() ?? null}, 'manual', ${b.active ?? true}, ${user.id}) returning *`);
      await this.alog(tx, user.tenantId, { kind: "supressao", actor: user.id, summary: "regra de supressao criada", details: b, undo: { type: "supressao", ruleIds: [r!.id] } });
      await this.audit.log(tx, user.tenantId, user, "uplift.rule.create", { type: "bonus_suppression_rules", id: r!.id }, b, ip);
      return ruleView(r!);
    });
  }
  async patchRule(user: SessionUser, id: string, b: z.infer<typeof UpliftService.ruleBody>, ip?: string) {
    if (!UUID.test(id)) throw notFound("regra");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const c = await one(tx, sql`select * from bonus_suppression_rules where id = ${id}`);
      if (!c) throw notFound("regra");
      await this.checkRuleBrand(tx, user, c.brand_id);
      if (b.brandId !== undefined) await this.checkRuleBrand(tx, user, b.brandId);
      const m = { brand: b.brandId !== undefined ? b.brandId : c.brand_id, temp: b.temperature !== undefined ? b.temperature : c.temperature, band: b.valueBand !== undefined ? b.valueBand : c.value_band, country: b.country !== undefined ? b.country?.toUpperCase() ?? null : c.country, active: b.active ?? c.active };
      const r = await one(tx, sql`update bonus_suppression_rules set brand_id = ${m.brand}, temperature = ${m.temp}, value_band = ${m.band}, country = ${m.country}, active = ${m.active}, reverted_at = ${m.active ? null : sql`coalesce(reverted_at, now())`} where id = ${id} returning *`);
      await this.audit.log(tx, user.tenantId, user, "uplift.rule.update", { type: "bonus_suppression_rules", id }, b, ip);
      return ruleView(r!);
    });
  }

  // ------------------------------------------------------------------ log + desfazer
  async logList(user: SessionUser, limit = 100) {
    return this.db.withTenant(user.tenantId, async (tx) => (await rows(tx, sql`select * from autopilot_log order by at desc, id desc limit ${Math.min(limit, 500)}`))
      .filter((l) => !l.brand_id || allowedBrand(user, l.brand_id))
      .map((l) => ({ id: Number(l.id), kind: l.kind, actor: l.actor, summary: l.summary, details: l.details, brandId: l.brand_id, automationId: l.automation_id, at: iso(l.at), undoable: !!l.undo && !l.undone_at, undoneAt: iso(l.undone_at) })));
  }

  async undo(user: SessionUser, logId: number, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const l = await one(tx, sql`select * from autopilot_log where id = ${logId} for update`);
      if (!l || (l.brand_id && !allowedBrand(user, l.brand_id))) throw notFound("registro");
      if (!l.undo) throw badRequest("esta entrada nao pode ser desfeita");
      if (l.undone_at) throw new ApiException(HttpStatus.CONFLICT, "already_undone", "ja desfeito");
      const u = l.undo as any;
      const today = day(clockNow());
      if (u.type === "auto_pausa") {
        if (u.automationKind === "journey") await tx.execute(sql`update journeys set status = ${u.prevStatus ?? "ativa"}, updated_at = now() where id = ${u.automationId} and status = 'pausada'`);
        // soneca: depois de desfazer, o piloto nao pausa de novo por 14 dias (o dono decidiu continuar)
        await tx.execute(sql`update automation_controls set paused_by_autopilot = false, snoozed_until = ${addDays(today, 14)}::date, updated_at = now() where automation_id = ${u.automationId}`);
      } else if (u.type === "realocacao") {
        for (const p of u.previous as { variantId: string; weight: number }[]) await tx.execute(sql`update offer_variants set weight = ${p.weight} where id = ${p.variantId}`);
      } else if (u.type === "supressao") {
        await tx.execute(sql`update bonus_suppression_rules set active = false, reverted_at = now() where id = any(${arr((u.ruleIds as string[]).filter((x) => UUID.test(x)))}::uuid[])`);
      } else throw badRequest("tipo desconhecido");
      await tx.execute(sql`update autopilot_log set undone_at = now(), undone_by = ${user.id} where id = ${logId}`);
      await this.alog(tx, user.tenantId, { kind: "desfazer", actor: user.id, summary: `desfeito: ${l.summary}`, brandId: l.brand_id, automationId: l.automation_id, details: { logId } });
      await this.audit.log(tx, user.tenantId, user, "uplift.undo", { type: "autopilot_log", id: String(logId) }, { kind: l.kind }, ip);
      return { ok: true };
    });
  }
}

const ruleView = (r: Row) => ({ id: r.id, brandId: r.brand_id, temperature: r.temperature, valueBand: r.value_band, country: r.country, source: r.source, klass: r.klass, active: r.active, createdAt: iso(r.created_at), revertedAt: iso(r.reverted_at) });
function groupBy<T>(a: T[], f: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of a) (m.get(f(x)) ?? m.set(f(x), []).get(f(x))!).push(x);
  return m;
}
export { toSettings };
