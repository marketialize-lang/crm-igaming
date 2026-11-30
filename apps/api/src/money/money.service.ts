import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { sql, type SQL } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { RealtimeService } from "../realtime/realtime.service.js";
import { ApiException, badRequest, iso, notFound } from "../common/http.js";
import { allowedBrand } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import type { ProcessOutcome } from "../engine/processor.service.js";
import type { RecomputeResult } from "../engine/stats.service.js";
import { evaluateHarm, harmKeywordIn, harmSettingsOf, lastHarmSignalAt, type HarmOutcome } from "./harm.js";
import { evaluateEarlyWhale } from "./early-whale.js";
import { DailyQueueService } from "./daily-queue.service.js";
import { brandScope, DAY_MS, inBrands, moneyOf, money2, playerValueSql, round4, scopeTz, UUID, whaleRanks } from "./common.js";
import type { BrandSettingsExt } from "../brands/brands.service.js";

const HARM_EVENTS = new Set(["deposito", "deposito_falhou", "deposito_iniciado", "saque_cancelado"]);
const WHALE_EVENTS = new Set(["deposito", "resumo_apostas", "aposta", "cadastro"]);
const BONUS_EVENTS = new Set(["deposito", "bonus_concedido", "bonus_cumprido", "saque_solicitado", "saque_pago"]);
const WELCOME_RE = /boas[\s_-]?vindas|welcome|首充|新人|primeiro[\s_-]?deposito/i;

export type BonusBand = "saudavel" | "atencao" | "emergencia" | "sem_dados";
export function bonusBand(costPct: number | null): BonusBand {
  if (costPct === null) return "sem_dados";
  if (costPct > 0.3) return "emergencia";
  if (costPct > 0.25) return "atencao";
  return "saudavel";
}
export function chargebackBand(pct: number | null): "verde" | "amarelo" | "vermelho" | "sem_dados" {
  if (pct === null) return "sem_dados";
  return pct > 0.01 ? "vermelho" : pct >= 0.005 ? "amarelo" : "verde";
}

/** Percentil (0–1) com interpolacao linear, como percentile_cont. */
export function pcont(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

/**
 * Camada de dinheiro (spec fase4): motor de risco (risco de dano + baleia precoce), concentracao de receita e alerta de baleia
 * esfriando, saude do bonus e cacador de bonus, monitor de pagamentos, SLA de saque e cohort de retencao.
 * Os ganchos (`onProcessed`, `onReevaluated`, `onInbound`) rodam depois do evento ja processado: falha aqui nunca o desfaz.
 */
/** Codigo + parametros do alerta para o painel traduzir (sem texto tecnico cru). */
export function alertCode(a: Row): { code: string; params: Record<string, string | number | boolean> } {
  const d = (a.details ?? {}) as Record<string, any>;
  const hoursBetween = (from: unknown) => (from ? Math.max(0, Math.round(((new Date(a.at).getTime() - new Date(from as string).getTime()) / 3_600_000) * 10) / 10) : 0);
  switch (a.kind) {
    case "baleia_esfriando": return { code: "whale_cooling", params: { hours: hoursBetween(a.p_last_dep), temperature: d.temperature ?? "", rank: d.rank ?? 0, ngr90: d.ngr90 ?? "0.00" } };
    case "baleia_precoce": return { code: "whale_early", params: { hours: hoursBetween(a.p_created), score: d.score ?? 0, scope: d.escopo ?? "", population: d.populacao ?? 0 } };
    case "risco_dano": return { code: "harm_risk", params: { level: d.level ?? 0 } };
    case "gateway_caiu": return { code: "gateway_down", params: { gateway: d.gateway ?? "" } };
    case "queda_aprovacao": return { code: "approval_drop", params: { gateway: d.gateway ?? "", rate: Math.round((d.approvalRate ?? 0) * 1000) / 10, expected: Math.round((d.sameHour7d ?? 0) * 1000) / 10 } };
    case "saque_vip": return { code: "vip_withdrawal_late", params: { hours: d.hours ?? 0 } };
    case "liquidez_saque": return { code: "payout_liquidity", params: { channel: d.channel ?? "", hours: d.hours ?? 0, currency: d.currency ?? "", suggested: d.suggestedTopup ?? 0 } };
    case "saque_sla": return { code: "withdrawal_sla", params: { hours: d.hours ?? 0 } };
    case "bonus_prejuizo": return { code: "bonus_loss", params: { bonus: a.bonus_name ?? "", grants: d.grants ?? 0, returnMultiple: d.returnMultiple ?? 0 } };
    case "cacador_bonus": return { code: "bonus_hunter", params: {} };
    default: return { code: String(a.kind), params: {} };
  }
}

@Injectable()
export class MoneyService {
  private readonly log = new Logger("Money");
  private lastChecks = 0;

  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly queue: DailyQueueService,
  ) {}

  // ------------------------------------------------------------------ ganchos do processamento

  async onProcessed(out: ProcessOutcome): Promise<void> {
    if (!out.playerId) return;
    const types = new Set((out.events ?? []).map((e) => e.type));
    const now = clockNow();
    const r = await this.db.withTenant(out.tenantId, async (tx) => {
      const harm = [...types].some((t) => HARM_EVENTS.has(t)) ? await evaluateHarm(tx, out.tenantId, out.playerId!, now) : null;
      const whale = [...types].some((t) => WHALE_EVENTS.has(t)) ? await evaluateEarlyWhale(tx, out.tenantId, out.playerId!, now) : null;
      const hunter = [...types].some((t) => BONUS_EVENTS.has(t)) ? await this.evaluateBonusHunter(tx, out.tenantId, out.playerId!, now) : false;
      const cooling = out.recompute?.changed ? await this.whaleCooling(tx, out.tenantId, out.playerId!, now) : false;
      return { harm, whale, hunter, cooling };
    });
    this.emitAlerts(out.tenantId, out.brandId, out.playerId, r.harm, !!r.whale?.newlyFlagged, r.cooling);
    await this.queue.refreshPlayer(out.tenantId, out.playerId);
  }

  /** Reavaliacao de temperatura (relogio): baleia do top 50 esfriando -> alerta + Fila (1) em tempo real. */
  async onReevaluated(tenantId: string, playerId: string, r: RecomputeResult | null): Promise<void> {
    if (!r?.changed) return;
    const cooling = await this.db.withTenant(tenantId, (tx) => this.whaleCooling(tx, tenantId, playerId, clockNow()));
    if (cooling) {
      this.emitAlerts(tenantId, r.brandId, playerId, null, false, true);
      await this.queue.refreshPlayer(tenantId, playerId);
    }
  }

  /** Mensagem recebida do jogador (mesma transacao do wa-events): palavra de dano -> nivel 3 direto. */
  async onInbound(tx: Tx, tenantId: string, playerId: string, text: string | null, at: Date): Promise<HarmOutcome | null> {
    const p = await one(tx, sql`select b.settings from players p join brands b on b.id = p.brand_id where p.id = ${playerId}`);
    if (!p) return null;
    const kw = harmKeywordIn(text, harmSettingsOf(p.settings as BrandSettingsExt).keywords);
    if (!kw) return null;
    return evaluateHarm(tx, tenantId, playerId, at, { keyword: kw });
  }

  emitAlerts(tenantId: string, brandId: string, playerId: string, harm: HarmOutcome | null, whale: boolean, cooling: boolean) {
    const at = new Date().toISOString();
    if (harm?.changed && harm.level >= 2) this.realtime.emitManagers(tenantId, brandId, { type: "alert.harm", brandId, playerId, level: harm.level, signals: harm.signals, at });
    if (whale) this.realtime.emitManagers(tenantId, brandId, { type: "alert.whale", brandId, playerId, kind: "baleia_precoce", at });
    if (cooling) this.realtime.emitManagers(tenantId, brandId, { type: "alert.whale", brandId, playerId, kind: "baleia_esfriando", at });
  }

  /** Top 50 por NGR 90d da casa que passou para Morno ou pior (ou risco > 50) -> alerta prioritario (1x por temperatura/dia). */
  async whaleCooling(tx: Tx, tenantId: string, playerId: string, now: Date): Promise<boolean> {
    const p = await one(tx, sql`select id, brand_id, temperature, risk_score from players where id = ${playerId}`);
    if (!p || !(["morno", "frio", "congelado"].includes(p.temperature) || Number(p.risk_score) > 50)) return false;
    const rank = (await whaleRanks(tx, p.brand_id, now)).get(playerId);
    if (!rank) return false;
    const dayKey = now.toISOString().slice(0, 10);
    const dedupKey = `${playerId}:${p.temperature}:${dayKey}`;
    const details = { temperature: p.temperature, riskScore: p.risk_score, rank: rank.rk, ngr90: money2(rank.ngr) };
    const dayStart = new Date(`${dayKey}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart.getTime() + DAY_MS);
    const previous = await one(tx, sql`select id, details from money_alerts
      where tenant_id = ${tenantId} and brand_id = ${p.brand_id} and player_id = ${playerId} and kind = 'baleia_esfriando'
        and details->>'temperature' = ${p.temperature} and at >= ${dayStart} and at < ${dayEnd}
      order by at desc, id desc limit 1 for update`);
    if (previous) {
      if (Number((previous.details as Record<string, unknown> | null)?.rank) === rank.rk) return false;
      const updated = await one(tx, sql`
        insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
        values (${tenantId}, ${p.brand_id}, 'baleia_esfriando', ${`${dedupKey}:${rank.rk}:${now.getTime()}`}, ${playerId}, ${JSON.stringify(details)}::jsonb, ${now})
        on conflict do nothing returning id`);
      return !!updated;
    }
    const ins = await one(tx, sql`
      insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
      values (${tenantId}, ${p.brand_id}, 'baleia_esfriando', ${dedupKey}, ${playerId}, ${JSON.stringify(details)}::jsonb, ${now})
      on conflict do nothing returning id`);
    return !!ins;
  }

  // ------------------------------------------------------------------ cacador de bonus

  /**
   * Cacador de bonus (spec §5): > 85% dos depositos com bonus em 30 dias (>= 3 depositos), saque < 72h depois de cumprir o
   * rollover em 2+ ocasioes, ou bonus de boas-vindas em 2+ casas do grupo (mesmo celular/documento, mesmo dono).
   * Marcado: bonus automaticos suspensos (regua) e sem 提成. O dono libera (rg.release); depois disso so fatos novos contam.
   */
  async evaluateBonusHunter(tx: Tx, tenantId: string, playerId: string, now: Date): Promise<boolean> {
    const p = await one(tx, sql`select id, brand_id, phone_hash, document_hash, bonus_hunter, bonus_hunter_released_at from players where id = ${playerId}`);
    if (!p || p.bonus_hunter) return false;
    const since = p.bonus_hunter_released_at ? sql`greatest(${now.toISOString()}::timestamptz - interval '30 days', ${p.bonus_hunter_released_at}::timestamptz)` : sql`${now.toISOString()}::timestamptz - interval '30 days'`;
    const reasons: string[] = [];
    const d = await one(tx, sql`
      select count(*)::int as n, count(*) filter (where bonus_id is not null)::int as b from transactions
      where player_id = ${playerId} and kind = 'deposit' and status = 'confirmado' and occurred_at > ${since} and occurred_at <= ${now}`);
    if (d && d.n >= 3 && d.b / d.n > 0.85) reasons.push("depositos_com_bonus");
    const fast = await one(tx, sql`
      select count(distinct e.payload->>'bonus_grant_id')::int as n from events_raw e join players pp on pp.id = ${playerId}
      where e.brand_id = pp.brand_id and e.player_ext_id = pp.external_id and e.type = 'bonus_cumprido' and e.status = 'processed'
        and e.occurred_at > ${p.bonus_hunter_released_at ?? new Date(0)}
        and exists (select 1 from transactions w where w.player_id = ${playerId} and w.kind = 'withdrawal' and w.first_seen_at >= e.occurred_at
                    and w.first_seen_at < e.occurred_at + interval '72 hours')`);
    if ((fast?.n ?? 0) >= 2) reasons.push("saque_rapido_apos_rollover");
    if (p.phone_hash || p.document_hash) {
      const w = await one(tx, sql`
        select count(distinct g.brand_id)::int as n from bonus_grants g join players o on o.id = g.player_id
        where ((${p.phone_hash}::text is not null and o.phone_hash = ${p.phone_hash}) or (${p.document_hash}::text is not null and o.document_hash = ${p.document_hash}))
          and g.status <> 'cancelado' and g.bonus_type ~* ${WELCOME_RE.source}
          and coalesce(g.granted_at, g.updated_at) > ${p.bonus_hunter_released_at ?? new Date(0)}`);
      if ((w?.n ?? 0) >= 2) reasons.push("boas_vindas_em_varias_casas");
    }
    if (!reasons.length) return false;
    await tx.execute(sql`update players set bonus_hunter = true, bonus_hunter_at = ${now}, bonus_hunter_reasons = ${arr(reasons)}::text[], updated_at = now() where id = ${playerId}`);
    await tx.execute(sql`insert into player_state_history (tenant_id, brand_id, player_id, kind, value, reason, at) values (${tenantId}, ${p.brand_id}, ${playerId}, 'cacador_bonus', 1, ${reasons.join(",")}, ${now})`);
    await tx.execute(sql`
      insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
      values (${tenantId}, ${p.brand_id}, 'cacador_bonus', ${`${playerId}:${now.toISOString()}`}, ${playerId}, ${JSON.stringify({ reasons })}::jsonb, ${now}) on conflict do nothing`);
    await tx.execute(sql`
      update outbound_messages set status = 'suprimida', suppression_reason = 'cacador_bonus'
      where player_id = ${playerId} and status = 'na_fila' and source_type = 'journey' and bonus_id is not null`);
    return true;
  }

  // ------------------------------------------------------------------ liberacoes manuais (rg.release)

  async releaseHarm(user: SessionUser, playerId: string, note: string, ip?: string) {
    if (!UUID.test(playerId)) throw notFound("jogador");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select p.id, p.brand_id, p.rg_level, b.settings from players p join brands b on b.id = p.brand_id where p.id = ${playerId}`);
      if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
      if (Number(p.rg_level) < 2) throw new ApiException(HttpStatus.CONFLICT, "rg_not_elevated", "o jogador nao esta em risco de dano nivel 2 ou 3");
      const now = clockNow();
      const quiet = harmSettingsOf(p.settings as BrandSettingsExt).releaseQuietDays;
      const last = await lastHarmSignalAt(tx, playerId);
      if (last && now.getTime() - last.getTime() < quiet * DAY_MS) {
        throw new ApiException(HttpStatus.CONFLICT, "rg_recent_signals", `a liberacao exige ${quiet} dias sem sinal de dano (ultimo em ${last.toISOString()})`, { lastSignalAt: last.toISOString(), quietDays: quiet });
      }
      await tx.execute(sql`update players set rg_level = 1, rg_level_at = ${now}, rg_released_at = ${now}, rg_released_by = ${user.id}, updated_at = now() where id = ${playerId}`);
      await tx.execute(sql`insert into player_state_history (tenant_id, brand_id, player_id, kind, value, reason, by_user, at) values (${user.tenantId}, ${p.brand_id}, ${playerId}, 'risco_dano', 1, 'liberacao_manual', ${user.id}, ${now})`);
      await tx.execute(sql`
        insert into player_notes (tenant_id, brand_id, player_id, author_id, author_name, text, kind, created_at)
        values (${user.tenantId}, ${p.brand_id}, ${playerId}, ${user.id}, ${user.name}, ${`Risco de dano liberado (nivel ${p.rg_level} -> 1): ${note}`}, 'system', ${now})`);
      await this.audit.log(tx, user.tenantId, user, "rg.release", { type: "player", id: playerId }, { from: Number(p.rg_level), note }, ip);
      return { playerId, rgLevel: 1, releasedAt: now.toISOString() };
    });
  }

  async releaseBonusHunter(user: SessionUser, playerId: string, note: string, ip?: string) {
    if (!UUID.test(playerId)) throw notFound("jogador");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const p = await one(tx, sql`select id, brand_id, bonus_hunter from players where id = ${playerId}`);
      if (!p || !allowedBrand(user, p.brand_id)) throw notFound("jogador");
      if (!p.bonus_hunter) throw new ApiException(HttpStatus.CONFLICT, "not_bonus_hunter", "o jogador nao esta marcado como cacador de bonus");
      const now = clockNow();
      await tx.execute(sql`update players set bonus_hunter = false, bonus_hunter_released_at = ${now}, updated_at = now() where id = ${playerId}`);
      await tx.execute(sql`insert into player_state_history (tenant_id, brand_id, player_id, kind, value, reason, by_user, at) values (${user.tenantId}, ${p.brand_id}, ${playerId}, 'cacador_bonus', 0, 'liberacao_manual', ${user.id}, ${now})`);
      await this.audit.log(tx, user.tenantId, user, "bonus_hunter.release", { type: "player", id: playerId }, { note }, ip);
      return { playerId, bonusHunter: false, releasedAt: now.toISOString() };
    });
  }

  // ------------------------------------------------------------------ concentracao de receita

  async concentration(user: SessionUser, q: { brandId?: string; days?: number }) {
    const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const now = clockNow();
      const N = sql`${now.toISOString()}::timestamptz`;
      const v = await rows(tx, sql`select * from (${playerValueSql(ids, sql`${N} - make_interval(days => ${days})`, N)}) x where dep > 0 or ngr <> 0`);
      const ngr90 = await rows(tx, sql`select id, ngr from (${playerValueSql(ids, sql`${N} - interval '90 days'`, N)}) x`);
      const rank90 = new Map([...ngr90].sort((a, b) => b.ngr - a.ngr).map((r, i) => [r.id as string, i + 1]));
      const totDep = v.reduce((a, r) => a + Number(r.dep), 0);
      const totNgr = v.reduce((a, r) => a + Math.max(0, Number(r.ngr)), 0);
      const byDep = [...v].sort((a, b) => b.dep - a.dep);
      const byNgr = [...v].sort((a, b) => b.ngr - a.ngr);
      const share = (list: Row[], n: number, key: "dep" | "ngr", tot: number) => (tot > 0 ? round4(list.slice(0, n).reduce((a, r) => a + Math.max(0, Number(r[key])), 0) / tot) : null);
      const onePct = Math.max(1, Math.ceil(v.length / 100));
      const sumOf = (list: Row[], n: number, key: "dep" | "ngr") => list.slice(0, n).reduce((a, r) => a + Math.max(0, Number(r[key])), 0);
      // `depositos` e `ngr` sao FRACOES (0..1) do total; `depositosBase` e `ngrBase` sao os valores em moeda base.
      const tops = (n: number) => ({
        players: Math.min(n, v.length), depositos: share(byDep, n, "dep", totDep), ngr: share(byNgr, n, "ngr", totNgr),
        depositosBase: money2(sumOf(byDep, n, "dep")), ngrBase: money2(sumOf(byNgr, n, "ngr")),
      });
      // Curva acumulada (fracoes 0..1): parcela dos jogadores (por deposito) x parcela dos depositos.
      const curve: { playersPct: number; depositsPct: number }[] = [];
      let acc = 0;
      byDep.forEach((r, i) => {
        acc += Number(r.dep);
        const pp = Math.round(((i + 1) / byDep.length) * 100) / 100;
        if (!curve.length || curve[curve.length - 1]!.playersPct !== pp) curve.push({ playersPct: pp, depositsPct: totDep > 0 ? round4(acc / totDep) : 0 });
        else curve[curve.length - 1]!.depositsPct = totDep > 0 ? round4(acc / totDep) : 0;
      });
      const top = byNgr.slice(0, 100).map((r) => r.id as string);
      const info = top.length ? await rows(tx, sql`
        select p.id, p.brand_id, p.name, p.external_id, p.phone_last4, p.temperature, p.risk_score, p.value_tier, p.assignee_id, u.name as assignee_name
        from players p left join users u on u.id = p.assignee_id where p.id = any(${arr(top)}::uuid[])`) : [];
      const im = new Map(info.map((x) => [x.id, x]));
      const usesDeposits = v.some((r) => !r.has_bets);
      const top50 = top.slice(0, 50);
      return {
        days, players: v.length, totalDepositsBase: money2(totDep), totalNgrBase: money2(totNgr), ngrSource: usesDeposits ? "depositos_liquidos" : "ggr",
        top10: tops(10), top50: tops(50), top100: tops(100), top1pct: tops(onePct),
        curve,
        top50WithAssignee: top50.filter((id) => im.get(id)?.assignee_id).length, top50Count: top50.length,
        items: byNgr.slice(0, 100).map((r, i) => {
          const x = im.get(r.id)!;
          return {
            rank: i + 1, rankNgr90: rank90.get(r.id) ?? null, player: { id: r.id, brandId: r.brand_id, name: x?.name ?? null, externalId: x?.external_id, phoneMasked: x?.phone_last4 ? `••••${x.phone_last4}` : null },
            depositsBase: money2(r.dep), ngrBase: money2(r.ngr), temperature: x?.temperature, riskScore: x?.risk_score, valueTier: x?.value_tier ?? null,
            assignee: x?.assignee_id ? { id: x.assignee_id, name: x.assignee_name } : null,
          };
        }),
      };
    });
  }

  // ------------------------------------------------------------------ saude do bonus

  async bonusHealth(user: SessionUser, q: { brandId?: string; days?: number }) {
    const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const now = clockNow();
      const N = sql`${now.toISOString()}::timestamptz`;
      const F = sql`${N} - make_interval(days => ${days})`;
      const ratio = (cost: number, ggr: number | null) => (ggr !== null && ggr > 0 ? round4(cost / ggr) : null);
      const dims = async (key: SQL, label: SQL) => rows(tx, sql`
        with g as (
          select ${key} as k, ${label} as label, coalesce(sum(g.amount_base), 0)::float8 as cost, count(*)::int as grants
          from bonus_grants g join players p on p.id = g.player_id
          where ${inBrands(sql`g.brand_id`, ids)} and g.status <> 'cancelado' and coalesce(g.granted_at, g.updated_at) > ${F} and coalesce(g.granted_at, g.updated_at) <= ${N}
          group by 1, 2
        ), r as (
          select ${key} as k, sum((b.stake - b.payout) * coalesce(crm_rate_to_base(b.currency, b.date), 0))::float8 as ggr
          from bet_daily b join players p on p.id = b.player_id
          where ${inBrands(sql`b.brand_id`, ids)} and b.date > (${F})::date and b.date <= (${N})::date group by 1
        )
        select coalesce(g.k, r.k)::text as k, g.label, coalesce(g.cost, 0) as cost, coalesce(g.grants, 0) as grants, r.ggr
        from g full join r on r.k::text = g.k::text`);
      const view = (r: Row) => {
        const ggr = r.ggr === null || r.ggr === undefined ? null : Number(r.ggr);
        const pct = ratio(Number(r.cost), ggr);
        return { costBase: money2(r.cost), grants: Number(r.grants), ggrBase: ggr === null ? null : money2(ggr), costOverGgr: pct, band: bonusBand(pct) };
      };
      const byBrand = (await dims(sql`p.brand_id`, sql`null::text`)).map((r) => ({ brandId: r.k, name: brands.find((b) => b.id === r.k)?.name ?? null, ...view(r) }));
      const byCampaign = (await dims(sql`coalesce(p.utm->>'campaign', p.ad->>'campaign_id', '(sem campanha)')`, sql`null::text`)).map((r) => ({ campaign: r.k, ...view(r) }));
      const byInfluencer = (await dims(sql`p.influencer_id`, sql`null::text`)).filter((r) => r.k).map((r) => ({ influencerId: r.k, ...view(r) }));
      const infNames = byInfluencer.length ? await rows(tx, sql`select id, ref_id, name from influencers where id = any(${arr(byInfluencer.map((x) => x.influencerId))}::uuid[])`) : [];
      // ROI por bonus (id do bonus na casa): depositos do jogador nos 7 dias apos a concessao. Regra de ouro: devolver 2–3x o custo.
      const roi = await rows(tx, sql`
        select coalesce(g.bonus_id, '(sem id)') as bonus_id, count(*)::int as grants, coalesce(sum(g.amount_base), 0)::float8 as cost,
          coalesce(sum((select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = g.player_id and t.kind = 'deposit' and t.status = 'confirmado'
              and t.occurred_at > coalesce(g.granted_at, g.updated_at) and t.occurred_at <= coalesce(g.granted_at, g.updated_at) + interval '7 days')), 0)::float8 as dep7
        from bonus_grants g where ${inBrands(sql`g.brand_id`, ids)} and g.status <> 'cancelado'
          and coalesce(g.granted_at, g.updated_at) > ${F} and coalesce(g.granted_at, g.updated_at) <= ${N}
        group by 1 order by 3 desc`);
      const dep = await one(tx, sql`
        select count(*)::int as n, count(*) filter (where bonus_id is not null)::int as b from transactions
        where ${inBrands(sql`brand_id`, ids)} and kind = 'deposit' and status = 'confirmado' and occurred_at > ${F} and occurred_at <= ${N}`);
      const hunters = await rows(tx, sql`
        select id, brand_id, external_id, phone_last4, bonus_hunter_at, bonus_hunter_reasons from players
        where ${inBrands(sql`brand_id`, ids)} and bonus_hunter order by bonus_hunter_at desc limit 500`);
      const total = byBrand.reduce((a, r) => ({ cost: a.cost + Number(r.costBase), ggr: r.ggrBase === null ? a.ggr : (a.ggr ?? 0) + Number(r.ggrBase) }), { cost: 0, ggr: null as number | null });
      const pct = ratio(total.cost, total.ggr);
      return {
        days, bands: { saudavel: "15–25%", atencao: "25–30%", emergencia: "> 30%" }, goldenRule: "o bonus deve devolver 2–3x o custo; abaixo de 1x em 30 dias = prejuizo",
        total: { costBase: money2(total.cost), ggrBase: total.ggr === null ? null : money2(total.ggr), costOverGgr: pct, band: bonusBand(pct) },
        byBrand, byCampaign,
        byInfluencer: byInfluencer.map((x) => ({ ...x, influencer: infNames.find((i) => i.id === x.influencerId) ? { refId: infNames.find((i) => i.id === x.influencerId)!.ref_id, name: infNames.find((i) => i.id === x.influencerId)!.name } : null })),
        roiByBonus: roi.map((r) => {
          const cost = Number(r.cost), dep7 = Number(r.dep7);
          const mult = cost > 0 ? round4(dep7 / cost) : null;
          return { bonusId: r.bonus_id, grants: r.grants, costBase: money2(cost), deposits7dBase: money2(dep7), roi: cost > 0 ? round4((dep7 - cost) / cost) : null, returnMultiple: mult, status: mult === null ? "sem_dados" : mult >= 2 ? "bom" : mult >= 1 ? "atencao" : "prejuizo" };
        }),
        bonusDependency: { deposits: dep?.n ?? 0, withBonus: dep?.b ?? 0, pct: dep?.n ? round4(dep.b / dep.n) : null },
        bonusHunters: hunters.map((h) => ({ playerId: h.id, brandId: h.brand_id, externalId: h.external_id, phoneMasked: h.phone_last4 ? `••••${h.phone_last4}` : null, markedAt: iso(h.bonus_hunter_at), reasons: h.bonus_hunter_reasons })),
        controlGroup: null,
      };
    });
  }

  // ------------------------------------------------------------------ monitor de pagamentos

  async chargebacks(user: SessionUser, q: { brandId?: string; days?: number }) {
    const days = Math.min(Math.max(Math.trunc(q.days || 30), 1), 90);
    const to = clockNow();
    const from = new Date(to.getTime() - days * DAY_MS);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const window = sql`t.occurred_at > ${from} and t.occurred_at <= ${to}`;
      const breakdown = await rows(tx, sql`
        with activity as (
          select t.brand_id, t.kind, t.amount_base,
            coalesce(nullif(t.method, ''), nullif(d.method, '')) as method,
            coalesce(nullif(t.gateway, ''), nullif(d.gateway, '')) as gateway,
            case when p.source_type in ('ad', 'influencer', 'affiliate', 'organic')
                 then p.source_type else 'unknown' end as source
          from transactions t
          join players p on p.id = t.player_id and p.brand_id = t.brand_id
          left join transactions d on t.kind = 'chargeback' and d.kind = 'deposit'
            and d.status = 'confirmado' and d.brand_id = t.brand_id and d.player_id = t.player_id
            and d.transaction_id = t.transaction_id
          where ${inBrands(sql`t.brand_id`, ids)} and ${window}
            and (t.kind = 'chargeback' or (t.kind = 'deposit' and t.status = 'confirmado'))
        )
        select brand_id, method, gateway, source,
          case when grouping(source) = 0 then 'source'
               when grouping(method) = 0 then 'payment' else 'total' end as dimension,
          count(*) filter (where kind = 'chargeback')::int as chargebacks,
          count(*) filter (where kind = 'deposit')::int as deposits,
          coalesce(sum(amount_base) filter (where kind = 'chargeback'), 0)::text as total
        from activity
        group by grouping sets ((brand_id), (brand_id, method, gateway), (brand_id, source))
        order by brand_id, dimension, method, gateway, source`);
      const recent = await rows(tx, sql`
        select t.id, t.brand_id, t.player_id, p.external_id, t.amount, t.currency, t.reason,
          t.occurred_at, p.chargebacks > 1 as repeated
        from transactions t join players p on p.id = t.player_id and p.brand_id = t.brand_id
        where ${inBrands(sql`t.brand_id`, ids)} and t.kind = 'chargeback' and ${window}
        order by t.occurred_at desc, t.id desc limit 50`);
      const metrics = (r?: Row) => ({
        chargebacks: Number(r?.chargebacks ?? 0),
        deposits: Number(r?.deposits ?? 0),
        rate: r?.deposits ? Number(r.chargebacks) / Number(r.deposits) : null,
      });
      return {
        brands: brands.map((b) => {
          const groups = breakdown.filter((r) => r.brand_id === b.id);
          const total = groups.find((r) => r.dimension === "total");
          return {
            id: b.id, name: b.name, ...metrics(total), totalBase: money2(total?.total),
            byPayment: groups.filter((r) => r.dimension === "payment").map((r) => ({ method: r.method, gateway: r.gateway, ...metrics(r) })),
            bySource: groups.filter((r) => r.dimension === "source").map((r) => ({ source: r.source, ...metrics(r) })),
          };
        }),
        recent: recent.map((r) => ({
          id: r.id, brandId: r.brand_id, playerId: r.player_id, externalId: r.external_id,
          amount: r.amount, currency: r.currency, reason: r.reason, at: iso(r.occurred_at), repeated: r.repeated,
        })),
      };
    });
  }

  async payments(user: SessionUser, q: { brandId?: string; hours?: number; days?: number }) {
    const days = Math.min(Math.max(Number(q.days ?? 14) || 14, 1), 90);
    // sem "hours" explicito, a serie por hora cobre o periodo pedido (ate 14 dias), nao so as ultimas 24h
    const hours = Math.min(Math.max(Number(q.hours ?? (q.days ? days * 24 : 24)) || 24, 1), 24 * 14);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const tz = scopeTz(brands, !!q.brandId && q.brandId !== "all");
      const now = clockNow();
      const N = sql`${now.toISOString()}::timestamptz`;
      const H = sql`${N} - make_interval(hours => ${hours})`;
      const byHour = await rows(tx, sql`
        select to_char(date_trunc('hour', t.occurred_at at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:00:00"Z"') as hour, coalesce(t.method, '-') as method, coalesce(t.gateway, '-') as gateway,
          count(*) filter (where t.status = 'confirmado')::int as approved, count(*) filter (where t.status = 'falhou' and t.reason = 'recusado')::int as refused,
          coalesce(sum(t.amount_base) filter (where t.status = 'confirmado'), 0)::float8 as volume,
          avg(extract(epoch from (t.occurred_at - t.first_seen_at))) filter (where t.status = 'confirmado' and t.occurred_at > t.first_seen_at)::float8 as avg_sec
        from transactions t where ${inBrands(sql`t.brand_id`, ids)} and t.kind = 'deposit' and t.status in ('confirmado','falhou')
          and t.occurred_at > ${H} and t.occurred_at <= ${N}
        group by 1, 2, 3 order by 1, 2, 3`);
      const conv = await one(tx, sql`
        with att as (
          select t.status, exists (select 1 from transactions t2 where t2.player_id = t.player_id and t2.kind = 'deposit' and t2.status = 'confirmado' and t2.occurred_at < t.first_seen_at) as repeat
          from transactions t join players p on p.id = t.player_id
          where ${inBrands(sql`t.brand_id`, ids)} and t.kind = 'deposit' and t.first_seen_at > ${H} and t.first_seen_at <= ${N}
            and exists (select 1 from events_raw e where e.brand_id = t.brand_id and e.player_ext_id = p.external_id and e.type = 'deposito_iniciado'
                        and e.status = 'processed' and e.payload->>'transaction_id' = t.transaction_id)
        )
        select count(*) filter (where not repeat)::int as first_n, count(*) filter (where not repeat and status = 'confirmado')::int as first_ok,
               count(*) filter (where repeat)::int as rep_n, count(*) filter (where repeat and status = 'confirmado')::int as rep_ok from att`);
      const reg = await one(tx, sql`
        select count(*)::int as reg, count(*) filter (where first_deposit_at is not null)::int as ftd from players
        where ${inBrands(sql`brand_id`, ids)} and registered_at > ${N} - make_interval(days => ${days}) and registered_at <= ${N}`);
      const cb = await one(tx, sql`
        select count(*) filter (where kind = 'chargeback')::int as cb, count(*) filter (where kind = 'deposit' and status = 'confirmado')::int as dep
        from transactions where ${inBrands(sql`brand_id`, ids)} and occurred_at > ${N} - interval '30 days' and occurred_at <= ${N}`);
      const daily = await rows(tx, sql`
        with d as (select generate_series((${N} at time zone ${tz})::date - (${days} - 1), (${N} at time zone ${tz})::date, interval '1 day')::date as day)
        select to_char(d.day, 'YYYY-MM-DD') as day,
          coalesce(sum(t.amount_base) filter (where t.kind = 'deposit' and t.status = 'confirmado'), 0)::float8 as dep,
          coalesce(sum(t.amount_base) filter (where t.kind = 'withdrawal' and t.status = 'pago'), 0)::float8 as wd
        from d left join transactions t on (t.occurred_at at time zone ${tz})::date = d.day and ${inBrands(sql`t.brand_id`, ids)}
        group by d.day order by d.day`);
      const settings = brands[0]?.settings;
      const cbPct = cb?.dep ? cb.cb / cb.dep : null;
      const rate = (ok: number, n: number) => (n ? round4(ok / n) : null);
      const alerts = await rows(tx, sql`
        select kind, details, at, brand_id from money_alerts where ${inBrands(sql`brand_id`, ids)} and kind in ('gateway_caiu','queda_aprovacao')
          and at > ${N} - interval '24 hours' order by at desc limit 50`);
      return {
        hours, timezone: tz,
        byHour: byHour.map((r) => ({ hour: r.hour, method: r.method, gateway: r.gateway, approved: r.approved, refused: r.refused, approvalRate: rate(r.approved, r.approved + r.refused), volumeBase: money2(r.volume), avgSeconds: r.avg_sec === null ? null : Math.round(Number(r.avg_sec)) })),
        conversion: {
          firstDeposit: { initiated: conv?.first_n ?? 0, confirmed: conv?.first_ok ?? 0, rate: rate(conv?.first_ok ?? 0, conv?.first_n ?? 0), reference: "28–40%" },
          repeatDeposit: { initiated: conv?.rep_n ?? 0, confirmed: conv?.rep_ok ?? 0, rate: rate(conv?.rep_ok ?? 0, conv?.rep_n ?? 0), reference: "65–78%" },
        },
        registrationToFtd: { days, registered: reg?.reg ?? 0, ftd: reg?.ftd ?? 0, rate: rate(reg?.ftd ?? 0, reg?.reg ?? 0), weak: !!reg?.reg && (reg.ftd / reg.reg) < 0.2 },
        chargeback30d: { chargebacks: cb?.cb ?? 0, deposits: cb?.dep ?? 0, pct: cbPct === null ? null : round4(cbPct), band: chargebackBand(cbPct), schemeLimitPct: moneyOf(settings).chargebackLimitPct / 100 },
        depositsVsWithdrawals: daily.map((d) => ({ day: d.day, depositsBase: money2(d.dep), withdrawalsBase: money2(d.wd), ratio: Number(d.wd) > 0 ? round4(Number(d.dep) / Number(d.wd)) : null })),
        alerts: alerts.map((a) => ({ kind: a.kind, brandId: a.brand_id, at: iso(a.at), ...a.details })),
      };
    });
  }

  /**
   * Alertas de pagamento (agendador, a cada execucao da automacao):
   *  - gateway_caiu: 0 aprovacoes nos ultimos 15 min num gateway com media >= 10 aprovacoes/15 min nas 24h anteriores;
   *  - queda_aprovacao: aprovacao da ultima hora > 15 p.p. abaixo da mesma hora dos 7 dias anteriores, com >= 20 tentativas.
   */
  async checkPayments(tx: Tx, tenantId: string, brandId: string, now: Date): Promise<number> {
    const N = sql`${now.toISOString()}::timestamptz`;
    let n = 0;
    const gws = await rows(tx, sql`
      select coalesce(gateway, '-') as gw,
        count(*) filter (where status = 'confirmado' and occurred_at > ${N} - interval '24 hours 15 minutes' and occurred_at <= ${N} - interval '15 minutes')::int as prev,
        count(*) filter (where status = 'confirmado' and occurred_at > ${N} - interval '15 minutes' and occurred_at <= ${N})::int as last15,
        count(*) filter (where status = 'falhou' and occurred_at > ${N} - interval '15 minutes' and occurred_at <= ${N})::int as failed15
      from transactions where brand_id = ${brandId} and kind = 'deposit' and occurred_at > ${N} - interval '24 hours 15 minutes' group by 1`);
    const slot = Math.floor(now.getTime() / (15 * 60_000));
    for (const g of gws) {
      const avg = g.prev / 96;
      if (avg >= 10 && g.last15 === 0) {
        const ins = await one(tx, sql`
          insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values (${tenantId}, ${brandId}, 'gateway_caiu', ${`${g.gw}:${slot}`},
            ${JSON.stringify({ gateway: g.gw, avgApprovalsPer15m: Math.round(avg * 10) / 10, approvalsLast15m: 0, failedLast15m: g.failed15 })}::jsonb, ${now}) on conflict do nothing returning id`);
        if (ins) n++;
      }
    }
    const cur = await rows(tx, sql`
      select coalesce(gateway, '-') as gw,
        count(*) filter (where status = 'confirmado' and occurred_at > ${N} - interval '1 hour')::int as ok,
        count(*) filter (where status = 'falhou' and reason = 'recusado' and occurred_at > ${N} - interval '1 hour')::int as ko,
        count(*) filter (where status = 'confirmado' and occurred_at <= ${N} - interval '1 hour'
                         and extract(hour from occurred_at at time zone 'UTC') = extract(hour from ${N} at time zone 'UTC'))::int as ok7,
        count(*) filter (where status = 'falhou' and reason = 'recusado' and occurred_at <= ${N} - interval '1 hour'
                         and extract(hour from occurred_at at time zone 'UTC') = extract(hour from ${N} at time zone 'UTC'))::int as ko7
      from transactions where brand_id = ${brandId} and kind = 'deposit' and status in ('confirmado','falhou') and occurred_at > ${N} - interval '8 days'
      group by 1`);
    const hourKey = Math.floor(now.getTime() / 3_600_000);
    for (const c of cur) {
      const attempts = c.ok + c.ko;
      const base = c.ok7 + c.ko7;
      if (attempts < 20 || base < 20) continue;
      const rate = c.ok / attempts, ref = c.ok7 / base;
      if (ref - rate > 0.15) {
        const ins = await one(tx, sql`
          insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values (${tenantId}, ${brandId}, 'queda_aprovacao', ${`${c.gw}:${hourKey}`},
            ${JSON.stringify({ gateway: c.gw, approvalRate: round4(rate), sameHour7d: round4(ref), dropPp: Math.round((ref - rate) * 1000) / 10, attempts })}::jsonb, ${now}) on conflict do nothing returning id`);
        if (ins) n++;
      }
    }
    return n;
  }

  // ------------------------------------------------------------------ SLA de saque

  async withdrawals(user: SessionUser, q: { brandId?: string; days?: number }) {
    const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const now = clockNow();
      const N = sql`${now.toISOString()}::timestamptz`;
      const paid = await rows(tx, sql`
        select brand_id, coalesce(method, '-') as method, extract(epoch from (occurred_at - first_seen_at))::float8 as sec, occurred_at, player_id
        from transactions where ${inBrands(sql`brand_id`, ids)} and kind = 'withdrawal' and status = 'pago'
          and occurred_at > ${N} - make_interval(days => ${days}) and occurred_at <= ${N}`);
      const stats = (list: Row[]) => {
        const s = list.map((r) => Math.max(0, Number(r.sec))).sort((a, b) => a - b);
        const med = pcont(s, 0.5), p90 = pcont(s, 0.9);
        return { paid: s.length, medianSeconds: med === null ? null : Math.round(med), p90Seconds: p90 === null ? null : Math.round(p90) };
      };
      const groups = new Map<string, Row[]>();
      for (const r of paid) groups.set(`${r.brand_id}|${r.method}`, [...(groups.get(`${r.brand_id}|${r.method}`) ?? []), r]);
      const pending = await rows(tx, sql`
        select t.transaction_id, t.brand_id, t.player_id, coalesce(t.method, '-') as method, t.amount_base::float8 as amount, t.first_seen_at,
               extract(epoch from (${N} - t.first_seen_at))::float8 as age, p.external_id, p.phone_last4, p.value_tier, p.early_whale_at
        from transactions t join players p on p.id = t.player_id
        where ${inBrands(sql`t.brand_id`, ids)} and t.kind = 'withdrawal' and t.status = 'solicitado' order by t.first_seen_at`);
      const redep = await one(tx, sql`
        select count(*)::int as n, count(*) filter (where exists (select 1 from transactions d where d.player_id = w.player_id and d.kind = 'deposit' and d.status = 'confirmado'
                 and d.occurred_at > w.occurred_at and d.occurred_at <= w.occurred_at + interval '7 days'))::int as r
        from transactions w where ${inBrands(sql`w.brand_id`, ids)} and w.kind = 'withdrawal' and w.status = 'pago'
          and w.occurred_at > ${N} - make_interval(days => ${days + 7}) and w.occurred_at <= ${N} - interval '7 days'`);
      const sla = moneyOf(brands[0]?.settings);
      const bucket = (h: number) => (h < 1 ? "ate_1h" : h < 6 ? "1h_6h" : h < 24 ? "6h_24h" : "mais_24h");
      return {
        days, slaHours: sla.withdrawalSlaHours, vipHours: sla.vipWithdrawalHours,
        overall: stats(paid),
        byBrandMethod: [...groups.entries()].map(([k, l]) => ({ brandId: k.split("|")[0], method: k.split("|")[1], ...stats(l) })),
        pending: {
          count: pending.length,
          byAge: ["ate_1h", "1h_6h", "6h_24h", "mais_24h"].map((b) => ({ bucket: b, count: pending.filter((p) => bucket(p.age / 3600) === b).length })),
          items: pending.slice(0, 500).map((p) => ({
            transactionId: p.transaction_id, brandId: p.brand_id, playerId: p.player_id, externalId: p.external_id, phoneMasked: p.phone_last4 ? `••••${p.phone_last4}` : null,
            method: p.method, amountBase: money2(p.amount), requestedAt: iso(p.first_seen_at), ageSeconds: Math.round(p.age),
            vip: ["ouro", "diamante"].includes(p.value_tier) || !!p.early_whale_at,
            overSla: p.age / 3600 > sla.withdrawalSlaHours, overVip: (["ouro", "diamante"].includes(p.value_tier) || !!p.early_whale_at) && p.age / 3600 > sla.vipWithdrawalHours,
          })),
        },
        redeposit7d: { withdrawals: redep?.n ?? 0, redeposited: redep?.r ?? 0, rate: redep?.n ? round4(redep.r / redep.n) : null },
      };
    });
  }

  /** Alertas de saque: VIP pendente > 1h e qualquer saque acima do SLA (padrao 24h). 1 alerta por saque e tipo. */
  async checkWithdrawals(tx: Tx, tenantId: string, brandId: string, settings: BrandSettingsExt, now: Date): Promise<number> {
    const m = moneyOf(settings);
    const N = sql`${now.toISOString()}::timestamptz`;
    const list = await rows(tx, sql`
      select t.transaction_id, t.player_id, t.first_seen_at, extract(epoch from (${N} - t.first_seen_at))::float8 / 3600 as hours,
             (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null) as vip
      from transactions t join players p on p.id = t.player_id
      where t.brand_id = ${brandId} and t.kind = 'withdrawal' and t.status = 'solicitado'`);
    let n = 0;
    for (const w of list) {
      const kinds: string[] = [];
      if (w.vip && w.hours > m.vipWithdrawalHours) kinds.push("saque_vip");
      if (w.hours > m.withdrawalSlaHours) kinds.push("saque_sla");
      for (const k of kinds) {
        const ins = await one(tx, sql`
          insert into money_alerts (tenant_id, brand_id, kind, dedup_key, player_id, details, at)
          values (${tenantId}, ${brandId}, ${k}, ${w.transaction_id}, ${w.player_id}, ${JSON.stringify({ transactionId: w.transaction_id, hours: Math.round(w.hours * 10) / 10, vip: w.vip })}::jsonb, ${now})
          on conflict do nothing returning id`);
        if (ins) n++;
      }
    }
    return n;
  }

  /** Bonus dando prejuizo: devolveu < 1x o custo em 30 dias (>= 5 concessoes). 1 alerta por bonus e dia. */
  async checkBonusLoss(tx: Tx, tenantId: string, brandId: string, now: Date): Promise<number> {
    const N = sql`${now.toISOString()}::timestamptz`;
    const r = await rows(tx, sql`
      select g.bonus_id, count(*)::int as grants, coalesce(sum(g.amount_base), 0)::float8 as cost,
        coalesce(sum((select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = g.player_id and t.kind = 'deposit' and t.status = 'confirmado'
            and t.occurred_at > coalesce(g.granted_at, g.updated_at) and t.occurred_at <= coalesce(g.granted_at, g.updated_at) + interval '7 days')), 0)::float8 as dep7
      from bonus_grants g where g.brand_id = ${brandId} and g.bonus_id is not null and g.status <> 'cancelado'
        and coalesce(g.granted_at, g.updated_at) > ${N} - interval '30 days' group by 1`);
    let n = 0;
    for (const b of r) {
      if (b.grants < 5 || b.cost <= 0 || b.dep7 / b.cost >= 1) continue;
      const ins = await one(tx, sql`
        insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values (${tenantId}, ${brandId}, 'bonus_prejuizo', ${`${b.bonus_id}:${now.toISOString().slice(0, 10)}`},
          ${JSON.stringify({ bonusId: b.bonus_id, grants: b.grants, costBase: money2(b.cost), deposits7dBase: money2(b.dep7), returnMultiple: round4(b.dep7 / b.cost) })}::jsonb, ${now}) on conflict do nothing returning id`);
      if (ins) n++;
    }
    return n;
  }

  /** Agendador: alertas de pagamento, saque e bonus de todas as casas + fila do dia. No maximo 1x/min por processo. */
  async runChecks(force = false): Promise<{ alerts: number; queues: number }> {
    if (!force && Date.now() - this.lastChecks < 60_000) return { alerts: 0, queues: 0 };
    this.lastChecks = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let alerts = 0;
    const now = clockNow();
    for (const t of tenants) {
      await this.db.withTenant(t.id, async (tx) => {
        for (const b of await rows(tx, sql`select id, settings from brands`)) {
          alerts += await this.checkPayments(tx, t.id, b.id, now);
          alerts += await this.checkWithdrawals(tx, t.id, b.id, b.settings, now);
          alerts += await this.checkBonusLoss(tx, t.id, b.id, now);
        }
      }).catch((e) => this.log.warn(`alertas (${t.id}): ${(e as Error).message}`));
    }
    const queues = await this.queue.generateDue(force);
    return { alerts, queues };
  }

  async alerts(user: SessionUser, q: { brandId?: string; kind?: string; open?: string; limit?: number }) {
    const limit = Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), 500);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const r = await rows(tx, sql`
        select a.*, p.external_id, p.phone_last4, p.created_at as p_created, p.last_deposit_at as p_last_dep,
               (select c.name from bonus_catalog c where a.details->>'bonusId' ~ '^[0-9a-f-]{36}$' and c.id = (a.details->>'bonusId')::uuid) as bonus_name
        from money_alerts a left join players p on p.id = a.player_id
        where ${inBrands(sql`a.brand_id`, ids)} ${q.kind ? sql`and a.kind = ${q.kind}` : sql``} ${q.open === "1" ? sql`and a.ack_at is null` : sql``}
        order by a.at desc limit ${limit}`);
      return {
        items: r.map((a) => ({
          id: String(a.id), brandId: a.brand_id, kind: a.kind, at: iso(a.at), ackAt: iso(a.ack_at), details: a.details, ...alertCode(a),
          player: a.player_id ? { id: a.player_id, externalId: a.external_id, phoneMasked: a.phone_last4 ? `••••${a.phone_last4}` : null } : null,
        })),
      };
    });
  }

  async ackAlert(user: SessionUser, id: string) {
    if (!/^\d+$/.test(id)) throw notFound("alerta");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const a = await one(tx, sql`select brand_id from money_alerts where id = ${id}`);
      if (!a || !allowedBrand(user, a.brand_id)) throw notFound("alerta");
      await tx.execute(sql`update money_alerts set ack_at = coalesce(ack_at, ${clockNow()}), ack_by = coalesce(ack_by, ${user.id}) where id = ${id}`);
      return { id, ok: true };
    });
  }

  // ------------------------------------------------------------------ jogo responsavel (painel do dono)

  async responsibleGaming(user: SessionUser, q: { brandId?: string; days?: number }) {
    const days = Math.min(Math.max(Number(q.days ?? 30) || 30, 1), 365);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids } = await brandScope(tx, user, q.brandId);
      const N = sql`${clockNow().toISOString()}::timestamptz`;
      const lv = await one(tx, sql`select count(*) filter (where rg_level = 2)::int as l2, count(*) filter (where rg_level >= 3)::int as l3 from players where ${inBrands(sql`brand_id`, ids)}`);
      const sup = await one(tx, sql`
        select count(*)::int as n from outbound_messages where ${inBrands(sql`brand_id`, ids)} and suppression_reason = 'trava_de_risco' and created_at > ${N} - make_interval(days => ${days})`);
      const care = await one(tx, sql`
        select count(*)::int as n from queue_items where ${inBrands(sql`brand_id`, ids)} and section = 7 and status <> 'aberto' and outcome_at > ${N} - make_interval(days => ${days})`);
      const signals = await rows(tx, sql`
        select type, count(*)::int as n from rg_signals where ${inBrands(sql`brand_id`, ids)} and at > ${N} - make_interval(days => ${days}) group by type order by 2 desc`);
      return { days, level2: lv?.l2 ?? 0, level3: lv?.l3 ?? 0, offersSuppressed: sup?.n ?? 0, careContactsDone: care?.n ?? 0, signals: Object.fromEntries(signals.map((s) => [s.type, s.n])) };
    });
  }

  // ------------------------------------------------------------------ cohort de retencao

  /**
   * Cohort (spec §8): "retido em Dn" = pelo menos 1 deposito entre o dia apos o FTD e Dn (dias no fuso da consulta);
   * redeposito 30d = % com 2+ depositos nos 30 dias desde o FTD. Dn so e calculado para quem ja completou n dias (senao null).
   * Linhas: semana/mes de FTD (ou de cadastro, base=registro); groupBy = casa | campanha | influenciador (alem do periodo).
   */
  async cohorts(user: SessionUser, q: { brandId?: string; by?: string; base?: string; groupBy?: string; campaign?: string; influencerId?: string; country?: string; from?: string; to?: string }) {
    const by = q.by === "week" ? "week" : "month";
    const base = q.base === "registro" ? "registro" : "ftd";
    const groupBy = ["brand", "campaign", "influencer"].includes(q.groupBy ?? "") ? q.groupBy! : null;
    for (const d of [q.from, q.to]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw badRequest("data invalida (YYYY-MM-DD)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, q.brandId);
      const tz = scopeTz(brands, !!q.brandId && q.brandId !== "all");
      const N = sql`${clockNow().toISOString()}::timestamptz`;
      const anchor = base === "registro" ? sql`p.registered_at` : sql`p.first_deposit_at`;
      const campaignExpr = sql`coalesce(p.utm->>'campaign', p.ad->>'campaign_id', '(sem campanha)')`;
      const conds: SQL[] = [inBrands(sql`p.brand_id`, ids), sql`${anchor} is not null`, sql`${anchor} <= ${N}`];
      if (q.campaign) conds.push(sql`${campaignExpr} = ${q.campaign}`);
      if (q.influencerId) conds.push(UUID.test(q.influencerId) ? sql`p.influencer_id = ${q.influencerId}` : sql`p.ref_id = ${q.influencerId}`);
      if (q.country) conds.push(sql`p.country = ${q.country.toUpperCase()}`);
      if (q.from) conds.push(sql`(${anchor} at time zone ${tz})::date >= ${q.from}::date`);
      if (q.to) conds.push(sql`(${anchor} at time zone ${tz})::date <= ${q.to}::date`);
      const groupExpr = groupBy === "brand" ? sql`p.brand_id::text` : groupBy === "campaign" ? campaignExpr : groupBy === "influencer" ? sql`coalesce(p.influencer_id::text, '(sem influenciador)')` : sql`null::text`;
      const r = await rows(tx, sql`
        with c as (
          select p.id, ${groupExpr} as grp, to_char(date_trunc(${by}, ${anchor} at time zone ${tz}), 'YYYY-MM-DD') as cohort,
                 p.first_deposit_at as f, (p.first_deposit_at at time zone ${tz})::date as fday, ((${N}) at time zone ${tz})::date as today
          from players p where ${sql.join(conds, sql` and `)}
        ), m as (
          select c.*,
            (select count(*) from transactions t where t.player_id = c.id and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at <= c.f + interval '30 days') as dep30,
            (select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = c.id and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at <= ${N}) as value,
            (select min((t.occurred_at at time zone ${tz})::date) from transactions t where t.player_id = c.id and t.kind = 'deposit' and t.status = 'confirmado'
               and (t.occurred_at at time zone ${tz})::date > c.fday) as next_day
          from c
        )
        select grp, cohort, count(*)::int as players, count(f)::int as ftds,
          ${sql.join([1, 7, 30, 60, 90].map((n) => sql`
            count(*) filter (where f is not null and fday + ${n}::int <= today)::int as e${sql.raw(String(n))},
            count(*) filter (where f is not null and fday + ${n}::int <= today and next_day is not null and next_day <= fday + ${n}::int)::int as r${sql.raw(String(n))}`), sql`,`)},
          count(*) filter (where f is not null and f + interval '30 days' <= ${N})::int as e_re30,
          count(*) filter (where f is not null and f + interval '30 days' <= ${N} and dep30 >= 2)::int as r_re30,
          coalesce(sum(value) filter (where f is not null), 0)::float8 as value
        from m group by grp, cohort order by grp nulls first, cohort`);
      const infNames = groupBy === "influencer" ? await rows(tx, sql`select id::text as id, ref_id, name from influencers`) : [];
      const rate = (num: number, den: number) => (den > 0 ? round4(num / den) : null);
      return {
        by, base, groupBy, timezone: tz,
        rows: r.map((x) => ({
          cohort: x.cohort,
          group: groupBy ? { key: x.grp, label: groupBy === "brand" ? brands.find((b) => b.id === x.grp)?.name ?? null : groupBy === "influencer" ? infNames.find((i) => i.id === x.grp)?.name ?? x.grp : x.grp } : null,
          players: x.players, ftds: x.ftds, conversion: base === "registro" ? rate(x.ftds, x.players) : null,
          d1: rate(x.r1, x.e1), d7: rate(x.r7, x.e7), d30: rate(x.r30, x.e30), d60: rate(x.r60, x.e60), d90: rate(x.r90, x.e90),
          eligible: { d1: x.e1, d7: x.e7, d30: x.e30, d60: x.e60, d90: x.e90 },
          redeposit30d: rate(x.r_re30, x.e_re30), valuePerFtdBase: x.ftds ? money2(Number(x.value) / x.ftds) : null,
        })),
      };
    });
  }
}
