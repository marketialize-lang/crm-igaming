import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Param, Post, Query, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { arr, DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { allowedBrand, CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { ApiException, badRequest, forbidden, iso, parseBody } from "../common/http.js";
import { now as clockNow } from "../common/clock.js";
import { addDaysStr, brandScope } from "../money/common.js";
import { UpliftService } from "../uplift/uplift.service.js";
import { ProfitService } from "../profit/profit.service.js";
import { LiquidityService } from "../liquidity/liquidity.service.js";
import { JourneysService } from "../automation/journeys.service.js";
import { CampaignsService } from "../automation/campaigns.service.js";
import { computeForecast, loadMoneySettings, toBase } from "../forecast/forecast-core.js";
import { loadUpliftSettings } from "../uplift/holdout.js";
import { CONFIDENCE, generatedInMonth, paidTimes, rangeOf, rankActions, type MoneyKind, type Range } from "./ranking.js";

export interface MoneyAction {
  key: string;
  kind: MoneyKind;
  brandId: string | null;
  brandName: string | null;
  /** Argumentos para o painel montar o texto (3 idiomas); `summary` e o texto em pt para o log. */
  args: Record<string, unknown>;
  summary: string;
  value: Range;
  confidence: number;
  basis: "holdout" | "previsao" | "heuristica";
  mode: "execute" | "open";
  /** Destino ja preenchido (modo `open`, ou onde ver o resultado da acao executada). */
  open: { route: string; query: Record<string, string> } | null;
}
type Ranked = MoneyAction & { score: number };

const runSchema = z.object({ confirm: z.boolean().optional() });
const f2 = (x: unknown) => Number(Number(x).toFixed(2));
const RECENT_DAYS = 7;

@Injectable()
export class MoneyQueueService {
  constructor(
    private readonly db: DbService, private readonly audit: AuditService, private readonly uplift: UpliftService, private readonly profit: ProfitService,
    private readonly liquidity: LiquidityService, private readonly journeys: JourneysService, private readonly campaigns: CampaignsService,
  ) {}

  // ------------------------------------------------------------------ montagem das acoes
  /** Todas as acoes candidatas (sem filtrar o que ja foi feito), ordenadas por valor esperado x confianca. */
  async build(user: SessionUser, brandId?: string): Promise<{ currency: string; actions: Ranked[] }> {
    const out: MoneyAction[] = [];
    const meta = await this.db.withTenant(user.tenantId, async (tx) => {
      const { ids, brands } = await brandScope(tx, user, brandId);
      const base = (await one(tx, sql`select currency from player_profit_daily limit 1`))?.currency ?? "USD";
      return { ids, brands, base, M: await loadMoneySettings(tx, user.tenantId), S: await loadUpliftSettings(tx, user.tenantId) };
    });
    const bname = new Map(meta.brands.map((b) => [b.id, b.name]));
    const mk = (a: Omit<MoneyAction, "brandName">): MoneyAction => ({ ...a, brandName: a.brandId ? bname.get(a.brandId) ?? null : null });
    const bf = brandId && brandId !== "all" ? brandId : undefined;

    // 1) prova por holdout: bonus desperdicado e automacoes com prejuizo
    const waste = await this.uplift.waste(user, bf);
    const scale = 30 / Math.max(1, waste.windowDays);
    for (const w of waste.items) {
      if (w.alreadySuppressed || !["compraria_igual", "nao_responde", "reage_mal"].includes(w.klass)) continue;
      const cost = Number(w.bonusCost) * scale;
      const harm = w.klass === "reage_mal" && w.incremental !== null ? Math.max(0, -Number(w.incremental)) * scale : 0;
      const mid = cost + harm;
      out.push(mk({
        key: `parar_bonus:${w.key}`, kind: "parar_bonus_desperdicado", brandId: w.brandId, args: { segment: w.key, klass: w.klass, temperature: w.temperature, valueBand: w.valueBand, country: w.country, bonusCost: f2(cost) },
        summary: `parar bonus no segmento ${w.key} (${w.klass})`, value: rangeOf(mid, 0.7, 1.15), confidence: CONFIDENCE.detectorProvado, basis: "holdout", mode: "execute",
        open: { route: "/wasted-bonus", query: {} },
      }));
    }
    const proof = await this.uplift.proof(user, bf);
    const campaignBm = new Map<string, boolean>();
    const cids = proof.items.filter((i) => i.kind === "campaign").map((i) => i.automationId);
    if (cids.length) for (const r of await this.db.withTenant(user.tenantId, (tx) => rows(tx, sql`select id, bm_id is not null as bm from campaigns where id = any(${arr(cids)}::uuid[])`))) campaignBm.set(r.id, r.bm);
    for (const i of proof.items) {
      if (i.state !== "prejuizo_provado" || i.pausedByAutopilot) continue;
      const pausable = (i.kind === "journey" && i.status === "ativa") || (i.kind === "campaign" && i.status === "enviando" && campaignBm.get(i.automationId));
      if (!pausable || i.diff === null) continue;
      const k = 30 / Math.max(1, i.daysObserved);
      const mid = -i.diff * i.nTreated * k;
      const low = i.ciHigh === null ? mid * 0.5 : Math.max(0, -i.ciHigh * i.nTreated * k), high = i.ciLow === null ? mid * 1.5 : Math.max(mid, -i.ciLow * i.nTreated * k);
      out.push(mk({
        key: `pausar:${i.automationId}`, kind: "pausar_automacao_prejuizo", brandId: i.brandId, args: { automationId: i.automationId, name: i.name, automationKind: i.kind, nTreated: i.nTreated, days: i.daysObserved },
        summary: `pausar ${i.kind === "journey" ? "regua" : "campanha"} ${i.name} (prejuizo provado)`, value: { low: f2(low), mid: f2(mid), high: f2(high) }, confidence: CONFIDENCE.provadoHoldout, basis: "holdout", mode: "execute",
        open: { route: i.kind === "journey" ? "/journeys" : "/campaigns", query: {} },
      }));
    }

    // 2) levar automacao provada para outra casa (so reguas; o dono copia pelo "copiar automacao")
    if (meta.brands.length > 1) {
      const lib = await this.db.withTenant(user.tenantId, async (tx) => {
        const js = await rows(tx, sql`select id, brand_id, name, library_key from journeys where status <> 'arquivada'`);
        const pc = await rows(tx, sql`select brand_id, count(*)::int as n from players where deposit_count > 0 group by 1`);
        return { js, players: new Map(pc.map((p) => [p.brand_id as string, p.n as number])) };
      });
      for (const i of proof.items) {
        if (i.kind !== "journey" || i.state !== "provado_lucro" || i.incrementalTotal <= 0) continue;
        const src = lib.js.find((j) => j.id === i.automationId);
        if (!src) continue;
        for (const b of meta.brands) {
          if (b.id === i.brandId) continue;
          const has = lib.js.some((j) => j.brand_id === b.id && ((src.library_key && j.library_key === src.library_key) || String(j.name).toLowerCase() === String(src.name).toLowerCase()));
          if (has) continue;
          const ratio = (lib.players.get(b.id) ?? 0) / Math.max(1, lib.players.get(i.brandId) ?? 0);
          const inc30 = (i.incrementalTotal / Math.max(1, i.daysObserved)) * 30 * ratio;
          out.push(mk({
            key: `levar:${i.automationId}:${b.id}`, kind: "levar_automacao_provada", brandId: b.id, args: { automationId: i.automationId, name: i.name, fromBrandId: i.brandId, fromBrandName: bname.get(i.brandId) ?? null },
            summary: `levar a regua ${i.name} para ${b.name}`, value: rangeOf(inc30 * 0.5, 0, 2), confidence: CONFIDENCE.copiarAutomacao, basis: "heuristica", mode: "open",
            open: { route: "/profit-proof", query: { copy: i.automationId, toBrand: b.id } },
          }));
        }
      }
    }

    // 3) reativar segmento (previsao do simulador: historico da casa, ou prior conservador => confianca baixa)
    const seg = await this.db.withTenant(user.tenantId, (tx) => rows(tx, sql`
      select brand_id, temperature, count(*)::int as n from players p
      where deposit_count > 0 and temperature in ('morno','frio','congelado') and not (p.self_excluded or coalesce(p.rg_level, 0) >= 2 or coalesce(p.rg_hold_until > now(), false))
        and brand_id = any(${arr(meta.ids)}::uuid[])
      group by 1, 2 having count(*) >= 20 order by 3 desc limit 6`));
    const cache = new Map<string, any[]>();
    for (const s of seg) {
      const f = await this.db.withTenant(user.tenantId, (tx) => computeForecast(tx, user, { brandId: s.brand_id, kind: "campaign", filters: { temperature: [s.temperature] }, controlPct: meta.S.defaultControlPct, channel: null, cache }));
      const n = f.result.netIncremental;
      if (n.p50 <= 0) continue;
      out.push(mk({
        key: `reativar:${s.brand_id}:${s.temperature}`, kind: "reativar_segmento", brandId: s.brand_id, args: { temperature: s.temperature, players: s.n, weak: f.weak, treated: f.audience.treated },
        summary: `reativar jogadores ${s.temperature} (${s.n})`, value: { low: f2(Math.max(0, n.p10)), mid: f2(n.p50), high: f2(n.p90) },
        confidence: f.weak ? CONFIDENCE.previsaoFraca : CONFIDENCE.previsaoHistorico, basis: "previsao", mode: "open",
        open: { route: "/campaigns", query: { new: "1", brandId: s.brand_id, temperature: s.temperature, simulate: "1" } },
      }));
    }

    // 4) recarregar canal de saque (radar de liquidez)
    const radar = await this.liquidity.radar(user, { brandId: bf });
    for (const c of radar.channels) {
      const fc = c.forecast;
      if (!c.active || !fc || fc.hoursToFloor === null || fc.suggestedTopup <= 0) continue;
      const rate = await this.db.withTenant(user.tenantId, (tx) => toBase(tx, 1, c.currency, meta.base, clockNow().toISOString().slice(0, 10)));
      const pct = meta.M.stallLossPct / 100;
      const mid = fc.next24h.expected * pct * rate.v;
      out.push(mk({
        key: `recarregar:${c.id}`, kind: "recarregar_canal", brandId: c.brandId, args: { channelId: c.id, channel: c.name, hoursToFloor: fc.hoursToFloor, suggestedTopup: fc.suggestedTopup, currency: c.currency },
        summary: `recarregar o canal ${c.name} (${fc.suggestedTopup} ${c.currency})`, value: { low: f2(mid * 0.5), mid: f2(mid), high: f2(fc.next24h.p90 * pct * rate.v) }, confidence: CONFIDENCE.liquidez, basis: "previsao", mode: "open",
        open: { route: "/withdrawal-radar", query: { channelId: c.id, topup: String(fc.suggestedTopup) } },
      }));
    }

    // 5) jogos sem royalty (cenario migracao_originais da aba Lucro real)
    const to = addDaysStr(clockNow().toISOString().slice(0, 10), -1), from = addDaysStr(to, -29);
    const pr = await this.profit.summary(user, { brandId: bf, from, to, scenario: "migracao_originais", pct: meta.M.migratePct });
    const gain = Number(pr.gainPerMonth);
    if (pr.hasCreatorStudio && gain > 0) {
      out.push(mk({
        key: "jogos_sem_royalty", kind: "priorizar_jogos_sem_royalty", brandId: null, args: { pct: meta.M.migratePct, priorityOn: meta.S.creatorPriority },
        summary: `priorizar jogos sem royalty (${meta.M.migratePct}% migrado)`, value: rangeOf(gain, 0.5, 1.5), confidence: CONFIDENCE.jogosSemRoyalty, basis: "previsao",
        mode: meta.S.creatorPriority ? "open" : "execute", open: { route: "/profit", query: { scenario: "migracao_originais", pct: String(meta.M.migratePct) } },
      }));
    }

    // 6) baleias esfriando
    const wh = await this.db.withTenant(user.tenantId, (tx) => rows(tx, sql`
      select p.brand_id, count(*)::int as n, coalesce(sum(p.revenue_at_risk_base), 0)::float8 as risk from players p
      where (p.value_tier in ('ouro','diamante') or p.early_whale_at is not null) and (p.temperature in ('morno','frio','congelado') or p.risk_score > 50)
        and not (p.self_excluded or coalesce(p.rg_level, 0) >= 2) and p.brand_id = any(${arr(meta.ids)}::uuid[]) group by 1`));
    for (const w of wh) {
      const mid = w.risk * (meta.M.whaleRecoverPct / 100);
      out.push(mk({
        key: `baleia:${w.brand_id}`, kind: "contatar_baleia", brandId: w.brand_id, args: { players: w.n, atRisk: f2(w.risk) },
        summary: `contatar ${w.n} baleia(s) esfriando`, value: rangeOf(mid, 0.4, 2), confidence: CONFIDENCE.baleia, basis: "heuristica", mode: "open", open: { route: "/queue", query: {} },
      }));
    }
    return { currency: meta.base, actions: rankActions(out) };
  }

  // ------------------------------------------------------------------ painel
  /** "O CAIYUAN ja gerou X" (lucro incremental PROVADO por holdout no mes) x custo da licenca. */
  async summary(user: SessionUser, brandId?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const M = await loadMoneySettings(tx, user.tenantId);
      const now = clockNow();
      const monthStart = `${now.toISOString().slice(0, 7)}-01`;
      const latest = await rows(tx, sql`select distinct on (automation_id) automation_id, brand_id, state, incremental_total::float8 as inc from automation_proof order by automation_id, day desc`);
      const before = await rows(tx, sql`select distinct on (automation_id) automation_id, incremental_total::float8 as inc from automation_proof where day < ${monthStart}::date order by automation_id, day desc`);
      const prev = new Map(before.map((b) => [b.automation_id as string, b.inc as number]));
      const mine = latest.filter((l) => allowedBrand(user, l.brand_id) && (!brandId || brandId === "all" || l.brand_id === brandId));
      const generated = generatedInMonth(mine.map((l) => ({ state: l.state, latest: l.inc, beforeMonth: prev.get(l.automation_id) ?? null })));
      const base = (await one(tx, sql`select currency from player_profit_daily limit 1`))?.currency ?? "USD";
      return {
        month: monthStart.slice(0, 7), currency: base, generated, provedAutomations: mine.filter((l) => l.state === "provado_lucro").length,
        licenseCostMonth: M.licenseCostMonth, paidTimes: paidTimes(generated, M.licenseCostMonth),
      };
    });
  }

  async list(user: SessionUser, brandId?: string) {
    const [built, summary] = await Promise.all([this.build(user, brandId), this.summary(user, brandId)]);
    const recent = await this.db.withTenant(user.tenantId, (tx) => rows(tx, sql`
      select id, brand_id, action_key, kind, mode, actor, expected_mid::float8 as mid, summary, at from money_queue_log
      where at > ${clockNow()}::timestamptz - ${`${RECENT_DAYS} days`}::interval order by at desc limit 50`));
    const doneKeys = new Set(recent.filter((r) => r.mode === "executada").map((r) => r.action_key as string));
    const openedAt = new Map<string, string>();
    for (const r of [...recent].reverse()) if (r.mode === "aberta") openedAt.set(r.action_key, iso(r.at)!);
    const items = built.actions.filter((a) => !doneKeys.has(a.key)).map((a) => ({ ...a, openedAt: openedAt.get(a.key) ?? null }));
    return {
      currency: built.currency, generatedAt: clockNow().toISOString(), summary,
      totalExpected: { low: f2(items.reduce((s, a) => s + a.value.low, 0)), mid: f2(items.reduce((s, a) => s + a.value.mid, 0)), high: f2(items.reduce((s, a) => s + a.value.high, 0)) },
      items,
      recent: recent.filter((r) => !r.brand_id || allowedBrand(user, r.brand_id)).map((r) => ({ id: String(r.id), key: r.action_key, kind: r.kind, mode: r.mode, summary: r.summary, expectedMid: r.mid, at: iso(r.at) })),
    };
  }

  /** 1 clique: confirma, executa (ou abre ja preenchido) e registra no log. Sem `confirm: true` devolve 409 com o resumo da acao. */
  async run(user: SessionUser, key: string, b: z.infer<typeof runSchema>, ip?: string) {
    const { actions } = await this.build(user);
    const a = actions.find((x) => x.key === key);
    if (!a) throw new ApiException(HttpStatus.CONFLICT, "action_stale", "esta acao nao esta mais na fila (a situacao mudou): atualize a lista");
    if (a.brandId && !allowedBrand(user, a.brandId)) throw forbidden("sem acesso a esta casa");
    if (!b.confirm) throw new ApiException(HttpStatus.CONFLICT, "confirmation_required", `confirme para ${a.mode === "execute" ? "executar" : "abrir"}: ${a.summary}`, { action: { key: a.key, kind: a.kind, summary: a.summary, mode: a.mode, value: a.value } });
    let result: Record<string, unknown> = {};
    if (a.mode === "execute") {
      if (a.kind === "parar_bonus_desperdicado") result = await this.uplift.suppressSegments(user, [String(a.args.segment)], ip);
      else if (a.kind === "pausar_automacao_prejuizo") {
        if (a.args.automationKind === "journey") await this.journeys.setStatus(user, String(a.args.automationId), "pausada");
        else await this.campaigns.pause(user, String(a.args.automationId));
        result = { paused: a.args.automationId };
      } else if (a.kind === "priorizar_jogos_sem_royalty") result = { creatorPriority: (await this.uplift.putSettings(user, { creatorPriority: true }, ip)).creatorPriority };
      else throw badRequest("acao sem execucao automatica");
    }
    await this.db.withTenant(user.tenantId, async (tx) => {
      await tx.execute(sql`
        insert into money_queue_log (tenant_id, brand_id, action_key, kind, mode, actor, expected_low, expected_mid, expected_high, confidence, summary, details)
        values (${user.tenantId}, ${a.brandId}, ${a.key}, ${a.kind}, ${a.mode === "execute" ? "executada" : "aberta"}, ${user.id}, ${a.value.low}, ${a.value.mid}, ${a.value.high}, ${a.confidence},
                ${a.summary}, ${JSON.stringify({ args: a.args, result })}::jsonb)`);
      await this.audit.log(tx, user.tenantId, user, "money_queue.run", { type: "money_queue", id: a.key }, { kind: a.kind, mode: a.mode, value: a.value, result }, ip);
    });
    return { ok: true, key: a.key, mode: a.mode === "execute" ? "executada" : "aberta", result, open: a.open };
  }
}

@Controller()
export class MoneyQueueController {
  constructor(private readonly svc: MoneyQueueService) {}

  @Get("money-queue") @RequirePermission("profit.read")
  list(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.svc.list(u, typeof q.brandId === "string" ? q.brandId : undefined); }
  @Get("money-queue/summary") @RequirePermission("profit.read")
  summary(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.svc.summary(u, typeof q.brandId === "string" ? q.brandId : undefined); }
  @Post("money-queue/actions/:key/run") @RequirePermission("profit.manage") @HttpCode(200)
  run(@Req() req: AuthedRequest, @Param("key") key: string, @Body() b: unknown) { return this.svc.run(req.user, key, parseBody(runSchema, b ?? {}), req.ip); }
}
