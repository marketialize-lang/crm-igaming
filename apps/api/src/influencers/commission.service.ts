import { createHash } from "node:crypto";
import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import type { Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  EMPTY_STATE,
  assertPeriod,
  autoCloseDay,
  closeStatement,
  comparePeriod,
  computeTreePeriod,
  localDay,
  nextPeriod,
  periodOfDay,
  snapshotHash,
  type CarryState,
  type Closing,
  type DealVersion,
  type PeriodResult,
  type Statement,
  type TreeNode,
} from "@crm/commission";
import type { CommissionStatement, QualityBand, QualityScore, SessionUser } from "@crm/shared";
import { DbService, arr, one, rows, type Row, type Tx } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService, type BrandSettingsExt } from "../brands/brands.service.js";
import { ApiException, badRequest, forbidden, iso, notFound } from "../common/http.js";
import { allowedBrand, can } from "../auth/permissions.js";
import { now as clockNow } from "../common/clock.js";
import { csv } from "../players/export.service.js";
import { loadBrandFacts, loadFx } from "./facts.js";
import { refreshFraudSignals } from "./fraud.js";
import { influencerSettingsOf } from "./linking.js";
import { dealTermsSchema, dealView, toDealVersion } from "./influencers.service.js";
import { LicenseService } from "../license/license.service.js";
import { advancedFeaturesOfTerms, assertAdvanced, hasAdvanced } from "./license-gate.js";

const UUID = /^[0-9a-f-]{36}$/i;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const paySchema = z.object({
  paidAt: z.string().datetime({ offset: true }).optional(),
  amount: z.string().regex(/^-?\d{1,14}(\.\d{1,2})?$/).optional(),
  method: z.string().trim().min(1).max(60),
  reference: z.string().trim().min(1).max(200),
  attachmentUrl: z.string().url().max(2000).refine((u) => u.startsWith("https://"), "use https://").optional(),
});
export const commentSchema = z.object({ comment: z.string().trim().min(3).max(2000) });
export const previewDealSchema = z.object({ currency: z.string().regex(/^[A-Z0-9]{3,10}$/), terms: dealTermsSchema, period: z.string().regex(PERIOD_RE).optional() });

export type { QualityBand, QualityScore };

/** Selo de qualidade (spec §5.2): componentes 0–100 contra a media da propria casa; 50 = igual a media. */
export function qualityOf(inf: { ftds: number; second: number; ret30: number; value: number; flagged: number; confirmed: number },
  casa: { ftds: number; second: number; ret30: number; value: number }, minFtds = 20): QualityScore {
  const rate = (n: number, d: number) => (d > 0 ? n / d : 0);
  const comp = (i: number, c: number) => (c > 0 ? Math.min(100, (50 * i) / c) : i > 0 ? 100 : 50);
  const t2 = rate(inf.second, inf.ftds), c2 = rate(casa.second, casa.ftds);
  const t30 = rate(inf.ret30, inf.ftds), c30 = rate(casa.ret30, casa.ftds);
  const v = rate(inf.value, inf.ftds), cv = rate(casa.value, casa.ftds);
  const fr = rate(inf.flagged, inf.ftds), conf = rate(inf.confirmed, inf.ftds);
  const taxas = { segundoDeposito: round4(t2), retencaoD30: round4(t30), valor90dPorFtd: v.toFixed(2), fraudePct: round4(fr), fraudeConfirmadaPct: round4(conf) };
  if (inf.ftds < minFtds) return { nota: null, faixa: "dados_insuficientes", ftds: inf.ftds, componentes: null, taxas };
  const componentes = { segundoDeposito: round1(comp(t2, c2)), retencaoD30: round1(comp(t30, c30)), valor90d: round1(comp(v, cv)), fraude: round1(100 * (1 - Math.min(1, 2 * fr))) };
  const nota = round1((30 * componentes.segundoDeposito + 20 * componentes.retencaoD30 + 20 * componentes.valor90d + 30 * componentes.fraude) / 100);
  const faixa: QualityBand = conf >= 0.2 ? "vermelho" : nota >= 70 ? "verde" : nota >= 40 ? "amarelo" : "vermelho";
  return { nota, faixa, ftds: inf.ftds, componentes, taxas };
}
const round1 = (x: number) => Math.round(x * 10) / 10;
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

type BrandRow = { id: string; tenantId: string; tz: string; settings: BrandSettingsExt; name: string };

/**
 * Comissao de influenciadores com o motor PURO @crm/commission: previa do periodo aberto, fechamento mensal (snapshot imutavel
 * com hash; eventos atrasados viram ajuste no periodo aberto seguinte), extratos com status, CSV, ranking e selo de qualidade.
 */
/**
 * Previa publica (link do parceiro): o calculo do periodo aberto cobre a casa inteira (acordos em arvore), entao varios parceiros
 * abrindo o link ao mesmo tempo recalculariam tudo. Guarda o resultado por casa+periodo por 60 s e compartilha o calculo em andamento.
 * So vale para a previa (rotulada como estimativa); extratos fechados vem do banco.
 */
const SHARED_PREVIEW_TTL_MS = 60_000;
const sharedPreviewCache = new Map<string, { at: number; p: Promise<{ results: Map<string, PeriodResult>; infs: Map<string, Row> }> }>();
function sharedPreview(key: string, compute: () => Promise<{ results: Map<string, PeriodResult>; infs: Map<string, Row> }>) {
  const now = Date.now();
  const hit = sharedPreviewCache.get(key);
  if (hit && now - hit.at < SHARED_PREVIEW_TTL_MS) return hit.p;
  if (sharedPreviewCache.size > 500) for (const [k, v] of sharedPreviewCache) if (now - v.at >= SHARED_PREVIEW_TTL_MS) sharedPreviewCache.delete(k);
  const p = compute();
  sharedPreviewCache.set(key, { at: now, p });
  p.catch(() => sharedPreviewCache.delete(key));
  return p;
}
/** Testes: limpa a previa publica em memoria. */
export const resetSharedPreview = () => sharedPreviewCache.clear();

@Injectable()
export class CommissionService {
  private readonly log = new Logger("Commission");
  private lastAutoClose = 0;

  constructor(private readonly db: DbService, private readonly audit: AuditService, private readonly brands: BrandsService, private readonly license: LicenseService) {}

  /** Casos de fraude sao do modulo influencers_advanced: sem ele a deteccao nao roda (nenhum CPA fica "em revisao" sem quem decida). */
  private async refreshFraud(tx: Tx, o: Parameters<typeof refreshFraudSignals>[1]) {
    if (await hasAdvanced(this.license, o.tenantId)) await refreshFraudSignals(tx, o);
  }

  /** Selo de qualidade: so com influencers_advanced (sem ele, mapa vazio -> selo null nas respostas basicas). */
  private async qualityIfLicensed(tx: Tx, brand: BrandRow, now: Date): Promise<Map<string, QualityScore>> {
    return (await hasAdvanced(this.license, brand.tenantId)) ? this.qualityMap(tx, brand, now) : new Map();
  }

  // ------------------------------------------------------------------ motor

  private async brandOf(tx: Tx, user: SessionUser | null, brandId: string, tenantId: string): Promise<BrandRow> {
    const b = await this.brands.getBrand(tx, brandId, user ?? undefined);
    return { id: b.id, tenantId, tz: b.settings.timezone || "UTC", settings: b.settings, name: b.name };
  }

  async closings(tx: Tx, brandId: string): Promise<Closing[]> {
    return (await rows(tx, sql`select period, closed_at from commission_periods where brand_id = ${brandId} order by period`)).map((r) => ({ periodo: r.period, fechadoEm: iso(r.closed_at)! }));
  }

  /** Roda o motor para todos os influenciadores da casa (filhos antes dos pais). */
  async computePeriod(tx: Tx, brand: BrandRow, period: string, asOf: Date, closings: Closing[]): Promise<{ results: Map<string, PeriodResult>; infs: Map<string, Row> }> {
    assertPeriod(period);
    const infs = await rows(tx, sql`select * from influencers where brand_id = ${brand.id}`);
    const dealRows = await rows(tx, sql`select id, influencer_id, starts_on::text as starts_on, currency, terms from influencer_deals where brand_id = ${brand.id} order by influencer_id, version`);
    const dealsBy = new Map<string, DealVersion[]>();
    for (const d of dealRows) {
      const list = dealsBy.get(d.influencer_id) ?? [];
      list.push(toDealVersion(d) as DealVersion);
      dealsBy.set(d.influencer_id, list);
    }
    const eligible = infs.filter((i) => dealsBy.has(i.id));
    const ids = eligible.map((i) => i.id as string);
    const facts = await loadBrandFacts(tx, { brandId: brand.id, tz: brand.tz, influencerIds: ids, until: asOf });
    const { fx } = await loadFx(tx, brand.tenantId);
    const prevRows = await rows(tx, sql`
      select distinct on (influencer_id) influencer_id, next_state from commission_statements
      where brand_id = ${brand.id} and period < ${period} order by influencer_id, period desc`);
    const prev = new Map<string, CarryState>(prevRows.map((r) => [r.influencer_id, r.next_state as CarryState]));
    const paid = await rows(tx, sql`
      select influencer_id, paid_at, snapshot->'linhas' as linhas from commission_statements
      where brand_id = ${brand.id} and status = 'pago' and paid_at <= ${asOf}`);
    const payments = new Map<string, { playerId: string; pagoEm: string }[]>();
    for (const s of paid) {
      const list = payments.get(s.influencer_id) ?? [];
      for (const l of (s.linhas ?? []) as { tipo: string; playerId?: string }[]) if (l.tipo === "cpa" && l.playerId) list.push({ playerId: l.playerId, pagoEm: iso(s.paid_at)! });
      payments.set(s.influencer_id, list);
    }
    const delivs = await rows(tx, sql`select influencer_id, day::text as day, amount::text as amount, ref, created_at from influencer_deliveries where brand_id = ${brand.id}`);
    const entregas = new Map<string, { day: string; valor?: string; arrivedAt: string; ref?: string }[]>();
    for (const d of delivs) {
      const list = entregas.get(d.influencer_id) ?? [];
      list.push({ day: d.day, ...(d.amount ? { valor: d.amount } : {}), arrivedAt: iso(d.created_at)!, ...(d.ref ? { ref: d.ref } : {}) });
      entregas.set(d.influencer_id, list);
    }
    const eligibleIds = new Set(ids);
    const nodes: TreeNode[] = eligible.map((i) => ({
      input: {
        influencerId: i.id, periodo: period, tz: brand.tz, asOf: asOf.toISOString(), deals: dealsBy.get(i.id)!, fx,
        prev: prev.get(i.id) ?? EMPTY_STATE, closings, money: facts.money.get(i.id) ?? [], players: facts.players.get(i.id) ?? [],
        pagamentosCpa: payments.get(i.id) ?? [], entregas: entregas.get(i.id) ?? [],
      },
      paiId: i.parent_id && eligibleIds.has(i.parent_id) ? i.parent_id : undefined,
      nome: i.name,
    }));
    let results: Map<string, PeriodResult>;
    try {
      results = computeTreePeriod(nodes);
    } catch (e) {
      if ((e as Error).name === "MissingFxRateError") throw new ApiException(HttpStatus.CONFLICT, "missing_fx_rate", (e as Error).message);
      throw e;
    }
    return { results, infs: new Map(infs.map((i) => [i.id as string, i])) };
  }

  private periodEnded(brand: BrandRow, period: string, now: Date): boolean {
    return comparePeriod(periodOfDay(localDay(now.toISOString(), brand.tz)), period) > 0;
  }

  // ------------------------------------------------------------------ fechamento

  /** Fecha o periodo (e os anteriores ainda abertos, em ordem). Snapshot imutavel + hash. */
  async closePeriod(user: SessionUser | null, tenantId: string, brandId: string, period: string, opts: { auto?: boolean; ip?: string } = {}) {
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(tenantId, async (tx) => {
      const brand = await this.brandOf(tx, user, brandId, tenantId);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"commission:" + brandId}))`);
      const now = clockNow();
      if (!this.periodEnded(brand, period, now)) throw new ApiException(HttpStatus.CONFLICT, "period_not_ended", "o periodo ainda nao terminou no fuso da casa");
      const closings = await this.closings(tx, brandId);
      if (closings.some((c) => c.periodo === period)) throw new ApiException(HttpStatus.CONFLICT, "period_closed", "periodo ja fechado");
      const first = await one(tx, sql`select to_char(min(starts_on), 'YYYY-MM') as p from influencer_deals where brand_id = ${brandId}`);
      let q = first?.p && comparePeriod(first.p, period) < 0 ? first.p : period;
      await this.refreshFraud(tx, { tenantId, brandId, now, minDeposit: influencerSettingsOf(brand.settings).minDeposit });
      const closed: { period: string; statements: number; total: Record<string, string> }[] = [];
      for (; comparePeriod(q, period) <= 0; q = nextPeriod(q)) {
        if (closings.some((c) => c.periodo === q)) continue;
        const { results, infs } = await this.computePeriod(tx, brand, q, now, [...closings]);
        const totals: Record<string, string> = {};
        const statements: Record<string, unknown>[] = [];
        for (const [infId, r] of results) {
          const snap = closeStatement(r.statement, now.toISOString());
          const inf = infs.get(infId)!;
          statements.push({
            influencerId: infId, number: `${q}-${inf.ref_id}`, currency: r.statement.moeda, total: r.statement.resumo.total,
            snapshot: r.statement, nextState: r.next, hash: snap.hash, byName: user?.name ?? "sistema",
          });
          totals[r.statement.moeda] = (Number(totals[r.statement.moeda] ?? 0) + Number(r.statement.resumo.total)).toFixed(2);
        }
        // F3-3: o crm_app nao insere extratos/periodos; so a funcao dedicada (confere tenant, casa e ordem dos periodos).
        await tx.execute(sql`select close_commission_period(${brandId}::uuid, ${q}, ${now}::timestamptz, ${user?.id ?? null}::uuid, ${!!opts.auto}, ${JSON.stringify(statements)}::jsonb)`);
        closings.push({ periodo: q, fechadoEm: now.toISOString() });
        closed.push({ period: q, statements: results.size, total: totals });
      }
      await this.audit.log(tx, tenantId, user, "commission.period_close", { type: "brand", id: brandId }, { periods: closed, auto: !!opts.auto }, opts.ip);
      return { brandId, closedAt: now.toISOString(), closed };
    });
  }

  /** Fechamento automatico no dia D+N (padrao 5) apos o fim do mes, no fuso da casa. No maximo 1x por hora por processo. */
  async autoCloseDue(force = false): Promise<number> {
    if (!force && Date.now() - this.lastAutoClose < 3_600_000) return 0;
    this.lastAutoClose = Date.now();
    const tenants = await this.db.rawRows<{ id: string }>(sql`select id from scheduler_tenant_ids()`);
    let n = 0;
    for (const t of tenants) {
      const due = await this.db.withTenant(t.id, async (tx) => {
        const bs = await rows(tx, sql`
          select b.id, b.settings, to_char(min(d.starts_on), 'YYYY-MM') as first from brands b join influencer_deals d on d.brand_id = b.id group by b.id`);
        const out: { brandId: string; period: string }[] = [];
        const now = clockNow();
        for (const b of bs) {
          const tz = (b.settings as BrandSettingsExt).timezone || "UTC";
          const today = localDay(now.toISOString(), tz);
          const closedSet = new Set((await rows(tx, sql`select period from commission_periods where brand_id = ${b.id}`)).map((r) => r.period));
          const days = influencerSettingsOf(b.settings).autoCloseDays;
          let target: string | null = null;
          for (let q = b.first as string; comparePeriod(q, periodOfDay(today)) < 0; q = nextPeriod(q)) {
            if (!closedSet.has(q) && autoCloseDay(q, days) <= today) target = q;
          }
          if (target) out.push({ brandId: b.id, period: target });
        }
        return out;
      });
      for (const d of due) {
        await this.closePeriod(null, t.id, d.brandId, d.period, { auto: true }).then(() => n++).catch((e) => this.log.warn(`fechamento automatico ${d.brandId} ${d.period}: ${e.message}`));
      }
    }
    return n;
  }

  // ------------------------------------------------------------------ periodos e extratos

  async periods(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brandOf(tx, user, brandId, user.tenantId);
      const closed = await rows(tx, sql`
        select c.period, c.closed_at, c.auto, count(s.id)::int as statements,
               count(*) filter (where s.status = 'pendente')::int as pendente, count(*) filter (where s.status = 'aprovado')::int as aprovado,
               count(*) filter (where s.status = 'pago')::int as pago, count(*) filter (where s.status = 'contestado')::int as contestado
        from commission_periods c left join commission_statements s on s.brand_id = c.brand_id and s.period = c.period
        where c.brand_id = ${brandId} group by c.period, c.closed_at, c.auto order by c.period desc`);
      const totals = await rows(tx, sql`select period, currency, sum(total)::text as total from commission_statements where brand_id = ${brandId} group by period, currency`);
      const current = periodOfDay(localDay(clockNow().toISOString(), brand.tz));
      return {
        open: { period: current, autoCloseOn: autoCloseDay(current, influencerSettingsOf(brand.settings).autoCloseDays) },
        closed: closed.map((c) => ({
          period: c.period, closedAt: iso(c.closed_at), auto: c.auto, statements: c.statements,
          byStatus: { pendente: c.pendente, aprovado: c.aprovado, pago: c.pago, contestado: c.contestado },
          totals: Object.fromEntries(totals.filter((t) => t.period === c.period).map((t) => [t.currency, Number(t.total).toFixed(2)])),
        })),
      };
    });
  }

  /** Extratos de um periodo: guardados (fechado) ou previa calculada agora (aberto). */
  async statementsOfPeriod(user: SessionUser, brandId: string, period: string) {
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brandOf(tx, user, brandId, user.tenantId);
      const quality = await this.qualityIfLicensed(tx, brand, clockNow());
      const closings = await this.closings(tx, brandId);
      if (closings.some((c) => c.periodo === period)) {
        const st = await rows(tx, sql`
          select s.id, s.number, s.influencer_id, s.currency, s.total::text as total, s.status, s.hash, s.closed_at, s.snapshot->'resumo' as resumo,
                 i.ref_id, i.name from commission_statements s join influencers i on i.id = s.influencer_id
          where s.brand_id = ${brandId} and s.period = ${period} order by i.name`);
        return {
          period, status: "fechado" as const, closedAt: iso(closings.find((c) => c.periodo === period)!.fechadoEm),
          items: st.map((s) => ({
            id: s.id, number: s.number, influencer: { id: s.influencer_id, refId: s.ref_id, name: s.name }, currency: s.currency,
            total: Number(s.total).toFixed(2), status: s.status, hash: s.hash, resumo: s.resumo, quality: quality.get(s.influencer_id) ?? null,
          })),
        };
      }
      await this.refreshFraud(tx, { tenantId: user.tenantId, brandId, now: clockNow(), minDeposit: influencerSettingsOf(brand.settings).minDeposit });
      const { results, infs } = await this.computePeriod(tx, brand, period, clockNow(), closings);
      return {
        period, status: "aberto" as const, closedAt: null,
        items: [...results.values()].map((r) => {
          const i = infs.get(r.statement.influencerId)!;
          return {
            id: null, number: null, influencer: { id: i.id, refId: i.ref_id, name: i.name }, currency: r.statement.moeda,
            total: r.statement.resumo.total, status: "previa", hash: null, resumo: r.statement.resumo, quality: quality.get(i.id) ?? null,
          };
        }).sort((a, b) => a.influencer.name.localeCompare(b.influencer.name)),
      };
    });
  }

  private async enrich(tx: Tx, st: Statement) {
    const ids = new Set<string>();
    for (const l of st.linhas) if (l.playerId) ids.add(l.playerId);
    for (const c of st.cpa) ids.add(c.playerId);
    const ps = ids.size ? await rows(tx, sql`select id, external_id, phone_cc, phone_last4 from players where id = any(${arr([...ids])}::uuid[])`) : [];
    const pm = new Map(ps.map((p) => [p.id, { externalId: p.external_id, phoneMasked: p.phone_last4 ? `${p.phone_cc ? "+" + p.phone_cc + " " : ""}••••••${p.phone_last4}` : null }]));
    const kids = new Set(st.linhas.filter((l) => l.filhoId).map((l) => l.filhoId!));
    const ks = kids.size ? await rows(tx, sql`select id, ref_id, name from influencers where id = any(${arr([...kids])}::uuid[])`) : [];
    const km = new Map(ks.map((k) => [k.id, { refId: k.ref_id, name: k.name }]));
    // O influenciador nunca ve dado pessoal completo: so ID da casa e celular mascarado.
    return {
      lines: st.linhas.map((l) => ({ ...l, player: l.playerId ? pm.get(l.playerId) ?? null : null, child: l.filhoId ? km.get(l.filhoId) ?? null : null })),
      players: st.cpa.map((c) => ({ ...c, player: pm.get(c.playerId) ?? null })),
    };
  }

  private async loadStatement(tx: Tx, user: SessionUser, id: string): Promise<Row> {
    if (!UUID.test(id)) throw notFound("extrato");
    const s = await one(tx, sql`select s.*, i.ref_id, i.name as influencer_name from commission_statements s join influencers i on i.id = s.influencer_id where s.id = ${id}`);
    if (!s || !allowedBrand(user, s.brand_id)) throw notFound("extrato");
    return s;
  }

  private statementView(s: Row, extra: Pick<CommissionStatement, "lines" | "players"> | Record<string, never>): CommissionStatement {
    const st = s.snapshot as Statement;
    return {
      id: s.id, number: s.number, brandId: s.brand_id, period: s.period, influencer: { id: s.influencer_id, refId: s.ref_id, name: s.influencer_name },
      currency: s.currency, total: Number(s.total).toFixed(2), status: s.status, closedAt: iso(s.closed_at), hash: s.hash,
      hashOk: snapshotHash(st) === s.hash, dealVersions: st.versoes, resumo: st.resumo, ajustesRef: st.ajustesRef,
      history: s.history ?? [], payment: s.payment ?? null, approvedAt: iso(s.approved_at), paidAt: iso(s.paid_at), ...extra,
    };
  }

  async getStatement(user: SessionUser, id: string): Promise<CommissionStatement> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await this.loadStatement(tx, user, id);
      return this.statementView(s, await this.enrich(tx, s.snapshot as Statement));
    });
  }

  /** Projeção pública. O chamador já validou o link e abriu a transação do tenant. */
  async sharedStatement(tx: Tx, q: { tenantId: string; brandId: string; influencerId: string; period?: string; offset: number }) {
    const brand = await this.brandOf(tx, null, q.brandId, q.tenantId);
    const now = clockNow();
    const current = periodOfDay(localDay(now.toISOString(), brand.tz));
    const period = q.period ?? current;
    if (!PERIOD_RE.test(period) || period > current) throw badRequest("periodo invalido");
    const start = this.bounds(period, brand.tz);
    const end = this.bounds(nextPeriod(period), brand.tz);
    const pageSize = 50;
    const cohort = sql`p.brand_id = ${q.brandId} and p.influencer_id = ${q.influencerId}
      and p.registered_at >= ${start} and p.registered_at < ${end}`;
    const totals = await one(tx, sql`
      select count(*)::int as players, count(*) filter (where exists (
        select 1 from transactions t where t.player_id = p.id and t.brand_id = p.brand_id
          and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at >= ${start} and t.occurred_at < ${end}
      ))::int as depositors from players p where ${cohort}`);
    const codes = await rows(tx, sql`
      select p.id from players p where ${cohort}
      order by p.registered_at, p.id limit ${pageSize} offset ${q.offset}`);
    const stored = await one(tx, sql`
      select total::text, currency, status from commission_statements
      where influencer_id = ${q.influencerId} and brand_id = ${q.brandId} and period = ${period}`);
    let commission: { amount: string; currency: string; status: "pending" | "approved" | "paid" | "contested" } | null = null;
    if (stored) {
      commission = {
        amount: stored.total, currency: stored.currency,
        status: stored.status === "pago" ? "paid" : stored.status === "aprovado" ? "approved" : stored.status === "contestado" ? "contested" : "pending",
      };
    } else {
      const closings = await this.closings(tx, q.brandId);
      const hasDeal = await one(tx, sql`
        select 1 from influencer_deals where influencer_id = ${q.influencerId} and brand_id = ${q.brandId}
          and starts_on < ${nextPeriod(period) + "-01"}::date limit 1`);
      if (hasDeal && !closings.some((c) => c.periodo === period)) {
        const preview = (await sharedPreview(`${q.tenantId}:${q.brandId}:${period}`, () => this.computePeriod(tx, brand, period, now, closings))).results.get(q.influencerId)?.statement;
        if (preview) commission = { amount: preview.resumo.total, currency: preview.moeda, status: "pending" };
      }
    }
    return {
      brandName: brand.name, period, latestPeriod: current,
      players: Number(totals?.players ?? 0), depositors: Number(totals?.depositors ?? 0), commission,
      playerCodes: codes.map((r) => createHash("sha256").update(`${q.influencerId}:${r.id}`).digest("hex").slice(0, 20)), pageSize,
    };
  }

  /** Contestacao do parceiro autenticado pelo link secreto: registra motivo sem expor dados de jogador. */
  async contestFromStatementLink(tx: Tx, q: { tenantId: string; brandId: string; influencerId: string; period: string; comment: string }) {
    const at = clockNow().toISOString();
    const changed = await one(tx, sql`
      update commission_statements set status = 'contestado', approved_at = null, approved_by = null,
        history = history || jsonb_build_array(jsonb_build_object(
          'at', ${at}::text, 'to', 'contestado', 'from', status, 'byName', 'parceiro via link',
          'channel', 'statement_link', 'comment', ${q.comment}::text
        )), updated_at = now()
      where tenant_id = ${q.tenantId} and brand_id = ${q.brandId} and influencer_id = ${q.influencerId}
        and period = ${q.period} and status in ('pendente', 'aprovado')
      returning id`);
    if (!changed) throw new ApiException(HttpStatus.CONFLICT, "statement_not_contestable", "este extrato nao pode ser contestado neste estado");
    return { ok: true, status: "contestado" as const };
  }

  /** Previa (periodo aberto) do extrato de 1 influenciador. */
  async previewStatement(user: SessionUser, influencerId: string, period: string): Promise<CommissionStatement> {
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await one(tx, sql`select * from influencers where id = ${UUID.test(influencerId) ? influencerId : null}`);
      if (!inf || !allowedBrand(user, inf.brand_id)) throw notFound("influenciador");
      const stored = await one(tx, sql`select id from commission_statements where influencer_id = ${influencerId} and period = ${period}`);
      if (stored) {
        const s = await this.loadStatement(tx, user, stored.id);
        return this.statementView(s, await this.enrich(tx, s.snapshot as Statement));
      }
      const brand = await this.brandOf(tx, user, inf.brand_id, user.tenantId);
      const closings = await this.closings(tx, inf.brand_id);
      if (closings.some((c) => c.periodo === period)) throw notFound("extrato (o influenciador nao tinha acordo neste periodo)");
      await this.refreshFraud(tx, { tenantId: user.tenantId, brandId: inf.brand_id, now: clockNow(), minDeposit: influencerSettingsOf(brand.settings).minDeposit });
      const { results } = await this.computePeriod(tx, brand, period, clockNow(), closings);
      const r = results.get(influencerId);
      if (!r) throw new ApiException(HttpStatus.CONFLICT, "no_deal", "influenciador sem acordo");
      return {
        id: null, number: null, brandId: inf.brand_id, period, influencer: { id: inf.id, refId: inf.ref_id, name: inf.name }, currency: r.statement.moeda,
        total: r.statement.resumo.total, status: "previa" as const, closedAt: null, hash: null, hashOk: null, dealVersions: r.statement.versoes,
        resumo: r.statement.resumo, ajustesRef: r.statement.ajustesRef, history: [], payment: null, approvedAt: null, paidAt: null,
        ...(await this.enrich(tx, r.statement)),
      };
    });
  }

  /** "Com estes numeros do mes passado, este acordo pagaria X" (spec §3.8). Nao grava nada. */
  async previewDeal(user: SessionUser, influencerId: string, b: z.infer<typeof previewDealSchema>) {
    await assertAdvanced(this.license, user.tenantId, advancedFeaturesOfTerms(b.terms));
    return this.db.withTenant(user.tenantId, async (tx) => {
      const inf = await one(tx, sql`select * from influencers where id = ${UUID.test(influencerId) ? influencerId : null}`);
      if (!inf || !allowedBrand(user, inf.brand_id)) throw notFound("influenciador");
      const brand = await this.brandOf(tx, user, inf.brand_id, user.tenantId);
      const today = localDay(clockNow().toISOString(), brand.tz);
      const cur = periodOfDay(today);
      const [y, m] = cur.split("-").map(Number) as [number, number];
      const period = b.period ?? (m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`);
      const deal: DealVersion = { desde: period, moeda: b.currency, ...(b.terms as object) } as DealVersion;
      const facts = await loadBrandFacts(tx, { brandId: inf.brand_id, tz: brand.tz, influencerIds: [inf.id], until: clockNow() });
      const { fx } = await loadFx(tx, user.tenantId);
      const res = computeTreePeriod([{ input: { influencerId: inf.id, periodo: period, tz: brand.tz, asOf: clockNow().toISOString(), deals: [deal], fx, prev: EMPTY_STATE, closings: [], money: facts.money.get(inf.id) ?? [], players: facts.players.get(inf.id) ?? [] } }]);
      const st = res.get(inf.id)!.statement;
      return { period, currency: st.moeda, total: st.resumo.total, resumo: st.resumo };
    });
  }

  /** Confere o hash guardado e recalcula o periodo com o mesmo "agora" do fechamento. */
  async verify(user: SessionUser, id: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await this.loadStatement(tx, user, id);
      const brand = await this.brandOf(tx, user, s.brand_id, user.tenantId);
      const closings = (await this.closings(tx, s.brand_id)).filter((c) => comparePeriod(c.periodo, s.period) < 0);
      const { results } = await this.computePeriod(tx, brand, s.period, new Date(s.closed_at), closings);
      const r = results.get(s.influencer_id);
      const recomputed = r ? closeStatement(r.statement, iso(s.closed_at)!).hash : null;
      return { id, hash: s.hash, storedHashOk: snapshotHash(s.snapshot) === s.hash, recomputedHash: recomputed, matches: recomputed === s.hash };
    });
  }

  // ------------------------------------------------------------------ status: pendente -> aprovado -> pago ; contestado

  /**
   * F3-2: transicao ATOMICA — um unico UPDATE condicionado ao status de origem (corridas paralelas: so uma vence, as outras 409).
   * O gatilho do banco confere a maquina de estados, o historico e o pagamento (F3-3).
   */
  private async transition(user: SessionUser, id: string, from: string[], to: string, set: (at: Date) => ReturnType<typeof sql>, details: Record<string, unknown>, ip?: string): Promise<CommissionStatement> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      const s = await this.loadStatement(tx, user, id);
      const at = clockNow();
      const entry = { at: at.toISOString(), to, by: user.id, byName: user.name, ...(details.comment ? { comment: details.comment } : {}) };
      const done = await one(tx, sql`
        update commission_statements set status = ${to},
               history = history || jsonb_build_array(${JSON.stringify(entry)}::jsonb || jsonb_build_object('from', status)),
               ${set(at)}, updated_at = now()
        where id = ${id} and status = any(${arr(from)}::text[])
        returning id, number`);
      if (!done) {
        const cur = await one(tx, sql`select status from commission_statements where id = ${id}`);
        throw new ApiException(HttpStatus.CONFLICT, "invalid_status", `extrato em "${cur?.status ?? s.status}" nao pode ir para "${to}"`);
      }
      await this.audit.log(tx, user.tenantId, user, `commission.statement_${to}`, { type: "commission_statement", id }, { number: s.number, from, ...details }, ip);
      const fresh = await this.loadStatement(tx, user, id);
      return this.statementView(fresh, {});
    });
  }

  approve(user: SessionUser, id: string, ip?: string) {
    return this.transition(user, id, ["pendente"], "aprovado", (at) => sql`approved_at = ${at}, approved_by = ${user.id}`, {}, ip);
  }

  pay(user: SessionUser, id: string, b: z.infer<typeof paySchema>, ip?: string) {
    return this.transition(user, id, ["aprovado"], "pago", (at) => {
      const paidAt = b.paidAt ? new Date(b.paidAt) : at;
      return sql`paid_at = ${paidAt}, payment = jsonb_build_object('amount', coalesce(${b.amount ?? null}::text, to_char(total, 'FM999999999999990.00')), 'currency', currency,
                 'method', ${b.method}::text, 'reference', ${b.reference}::text, 'attachmentUrl', ${b.attachmentUrl ?? null}::text, 'paidAt', ${paidAt.toISOString()}::text, 'by', ${user.id}::text)`;
    }, { method: b.method, reference: b.reference, amount: b.amount ?? null }, ip);
  }

  contest(user: SessionUser, id: string, comment: string, ip?: string) {
    return this.transition(user, id, ["pendente", "aprovado"], "contestado", () => sql`approved_at = null, approved_by = null`, { comment }, ip);
  }

  /** Resposta a contestacao: volta para pendente (nova revisao). */
  resolve(user: SessionUser, id: string, comment: string, ip?: string) {
    return this.transition(user, id, ["contestado"], "pendente", () => sql`approved_at = approved_at`, { comment }, ip);
  }

  // ------------------------------------------------------------------ CSV

  private sendCsv(res: Response, name: string, lines: string[]) {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send("﻿" + lines.join("\n"));
  }

  async statementCsv(user: SessionUser, id: string, res: Response, ip?: string) {
    const data = await this.db.withTenant(user.tenantId, async (tx) => {
      const s = await this.loadStatement(tx, user, id);
      const e = await this.enrich(tx, s.snapshot as Statement);
      await this.audit.log(tx, user.tenantId, user, "commission.statement_export", { type: "commission_statement", id }, { number: s.number }, ip);
      return { s, e };
    });
    const { s, e } = data;
    const st = s.snapshot as Statement;
    const lines = [
      csv(`# Extrato ${s.number} — ${s.influencer_name} (${s.ref_id}) — periodo ${s.period} — status ${s.status} — gerado por ${user.name} em ${new Date().toISOString()}`),
      csv(`# Versoes do acordo: ${st.versoes.join(" ")} — hash do snapshot: ${s.hash}`),
      "secao,campo,valor",
      ...Object.entries(st.resumo).map(([k, v]) => ["resumo", k, v].map(csv).join(",")),
      "",
      "tipo,valor,moeda,descricao,jogador,periodo_ref,subinfluenciador",
      ...e.lines.map((l) => [l.tipo, l.valor, s.currency, l.descricao, l.player?.externalId ?? "", l.periodoRef ?? "", l.child?.name ?? ""].map(csv).join(",")),
      "",
      "jogador,celular,ftd,status_cpa,qualificado_em,aprovavel_em,contado_em,valor,motivo",
      ...e.players.map((c) => [c.player?.externalId ?? "", c.player?.phoneMasked ?? "", c.ftdEm ?? "", c.status, c.qualificadoEm ?? "", c.aprovavelEm ?? "", c.contadoEm ?? "", c.valor ?? "", c.motivo ?? ""].map(csv).join(",")),
    ];
    this.sendCsv(res, `extrato-${s.number}.csv`, lines);
  }

  /** Lote de pagamento do periodo: todos os extratos APROVADOS. */
  async payoutsCsv(user: SessionUser, brandId: string, period: string, res: Response, ip?: string) {
    if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
    if (!can(user, "influencers.pay")) throw forbidden("permissao necessaria: influencers.pay");
    const list = await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brandOf(tx, user, brandId, user.tenantId);
      const r = await rows(tx, sql`
        select s.id, s.number, s.currency, s.total::text as total, s.hash, i.ref_id, i.name, i.contact_enc is not null as has_contact
        from commission_statements s join influencers i on i.id = s.influencer_id
        where s.brand_id = ${brandId} and s.period = ${period} and s.status = 'aprovado' order by i.name`);
      await this.audit.log(tx, user.tenantId, user, "commission.payouts_export", { type: "brand", id: brandId }, { period, count: r.length }, ip);
      return r;
    });
    const lines = [
      csv(`# Lote de pagamento ${period} — extratos aprovados — gerado por ${user.name} em ${new Date().toISOString()}`),
      "extrato,influenciador,ref_id,moeda,total,hash,id",
      ...list.map((s) => [s.number, s.name, s.ref_id, s.currency, Number(s.total).toFixed(2), s.hash, s.id].map(csv).join(",")),
    ];
    this.sendCsv(res, `lote-pagamento-${period}.csv`, lines);
  }

  // ------------------------------------------------------------------ selo, ranking e pagina do influenciador

  /** Selo de qualidade de todos os influenciadores da casa (FTDs dos ultimos 90 dias). */
  async qualityMap(tx: Tx, brand: BrandRow, now: Date): Promise<Map<string, QualityScore>> {
    const r = await rows(tx, sql`
      with f as (
        select p.id, p.influencer_id, p.first_deposit_at, p.second_deposit_at
        from players p where p.brand_id = ${brand.id} and p.first_deposit_at > ${now}::timestamptz - interval '90 days' and p.first_deposit_at <= ${now}
      ), m as (
        select f.*,
          exists (select 1 from transactions t where t.player_id = f.id and t.kind = 'deposit' and t.status = 'confirmado'
                    and t.occurred_at >= f.first_deposit_at + interval '8 days' and t.occurred_at <= f.first_deposit_at + interval '30 days') as ret30,
          (select coalesce(sum(t.amount_base), 0) from transactions t where t.player_id = f.id and t.kind = 'deposit' and t.status = 'confirmado'
             and t.occurred_at <= f.first_deposit_at + interval '90 days') as value,
          c.decision, c.player_id is not null as has_case
        from f left join influencer_fraud_cases c on c.player_id = f.id
      )
      select influencer_id, grouping(influencer_id) as is_total, count(*)::int as ftds,
             count(*) filter (where second_deposit_at is not null)::int as second, count(*) filter (where ret30)::int as ret30,
             coalesce(sum(value), 0)::float8 as value,
             count(*) filter (where has_case and decision is distinct from 'descartar')::int as flagged,
             count(*) filter (where decision = 'confirmar')::int as confirmed
      from m group by grouping sets ((influencer_id), ())`);
    const casa = r.find((x) => x.is_total === 1) ?? { ftds: 0, second: 0, ret30: 0, value: 0 };
    const out = new Map<string, QualityScore>();
    const infs = await rows(tx, sql`select id from influencers where brand_id = ${brand.id}`);
    for (const i of infs) {
      const x = r.find((y) => y.is_total === 0 && y.influencer_id === i.id) ?? { ftds: 0, second: 0, ret30: 0, value: 0, flagged: 0, confirmed: 0 };
      out.set(i.id, qualityOf(x as never, casa as never));
    }
    return out;
  }

  async quality(user: SessionUser, brandId: string) {
    await assertAdvanced(this.license, user.tenantId, ["selo_qualidade"]);
    return this.db.withTenant(user.tenantId, async (tx) => {
      const brand = await this.brandOf(tx, user, brandId, user.tenantId);
      await this.refreshFraud(tx, { tenantId: user.tenantId, brandId, now: clockNow(), minDeposit: influencerSettingsOf(brand.settings).minDeposit });
      const m = await this.qualityMap(tx, brand, clockNow());
      return [...m.entries()].map(([influencerId, q]) => ({ influencerId, ...q }));
    });
  }

  private bounds(period: string, tz: string) {
    return sql`(${period + "-01"}::timestamp at time zone ${tz})`;
  }

  /** Ranking do periodo (casa ou todas as casas do usuario). Padrao: ordenado por NGR. */
  async ranking(user: SessionUser, q: { brandId?: string; period?: string; sort?: string }) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      let brandIds: string[];
      if (q.brandId && q.brandId !== "all") {
        if (!allowedBrand(user, q.brandId)) throw forbidden("sem acesso a esta casa");
        brandIds = [q.brandId];
      } else brandIds = (await rows(tx, sql`select id from brands order by created_at`)).map((b) => b.id).filter((id) => allowedBrand(user, id));
      const out: Row[] = [];
      let periodUsed = q.period ?? null;
      for (const brandId of brandIds) {
        const brand = await this.brandOf(tx, user, brandId, user.tenantId);
        const period = q.period ?? periodOfDay(localDay(clockNow().toISOString(), brand.tz));
        if (!PERIOD_RE.test(period)) throw badRequest("periodo invalido (YYYY-MM)");
        periodUsed = period;
        const s = this.bounds(period, brand.tz);
        const e = this.bounds(nextPeriod(period), brand.tz);
        const base = await rows(tx, sql`
          select i.id, i.ref_id, i.name, i.status, i.brand_id,
            count(p.id) filter (where p.registered_at >= ${s} and p.registered_at < ${e})::int as cadastros,
            count(p.id) filter (where p.first_deposit_at >= ${s} and p.first_deposit_at < ${e})::int as ftds,
            count(p.id) filter (where p.first_deposit_at >= ${s} and p.first_deposit_at < ${e} and p.second_deposit_at is not null)::int as second,
            count(p.id) filter (where p.first_deposit_at >= ${s} and p.first_deposit_at < ${e} and exists (
              select 1 from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status = 'confirmado'
                and t.occurred_at > p.first_deposit_at and t.occurred_at <= p.first_deposit_at + interval '7 days'))::int as ret7,
            count(p.id) filter (where p.first_deposit_at >= ${s} and p.first_deposit_at < ${e} and exists (
              select 1 from transactions t where t.player_id = p.id and t.kind = 'deposit' and t.status = 'confirmado'
                and t.occurred_at >= p.first_deposit_at + interval '8 days' and t.occurred_at <= p.first_deposit_at + interval '30 days'))::int as ret30,
            (select coalesce(sum(t.amount_base), 0)::text from transactions t join players p2 on p2.id = t.player_id
              where p2.influencer_id = i.id and t.kind = 'deposit' and t.status = 'confirmado' and t.occurred_at >= ${s} and t.occurred_at < ${e}) as deposited
          from influencers i left join players p on p.influencer_id = i.id
          where i.brand_id = ${brandId} group by i.id`);
        // Comissao e NGR: extrato guardado (fechado) ou previa (aberto).
        const closings = await this.closings(tx, brandId);
        const comm = new Map<string, { total: string; ngr: string; currency: string }>();
        if (closings.some((c) => c.periodo === period)) {
          for (const st of await rows(tx, sql`select influencer_id, currency, total::text as total, snapshot->'resumo'->>'ngr' as ngr from commission_statements where brand_id = ${brandId} and period = ${period}`)) {
            comm.set(st.influencer_id, { total: Number(st.total).toFixed(2), ngr: st.ngr, currency: st.currency });
          }
        } else {
          const { results } = await this.computePeriod(tx, brand, period, clockNow(), closings);
          for (const [id, r] of results) comm.set(id, { total: r.statement.resumo.total, ngr: r.statement.resumo.ngr, currency: r.statement.moeda });
        }
        const quality = await this.qualityIfLicensed(tx, brand, clockNow());
        for (const b of base) {
          const c = comm.get(b.id);
          const total = c ? Number(c.total) : 0;
          const ngr = c ? Number(c.ngr) : 0;
          out.push({
            influencer: { id: b.id, refId: b.ref_id, name: b.name, status: b.status }, brandId,
            cadastros: b.cadastros, ftds: b.ftds, conversao: b.cadastros ? round4(b.ftds / b.cadastros) : null,
            taxaSegundoDeposito: b.ftds ? round4(b.second / b.ftds) : null, retencaoD7: b.ftds ? round4(b.ret7 / b.ftds) : null, retencaoD30: b.ftds ? round4(b.ret30 / b.ftds) : null,
            depositadoBase: Number(b.deposited).toFixed(2), ngr: c ? c.ngr : null, comissao: c ? c.total : null, moedaAcordo: c?.currency ?? null,
            custoPorFtd: c && b.ftds ? (total / b.ftds).toFixed(2) : null, roi: c && total > 0 ? round4((ngr - total) / total) : null,
            selo: quality.get(b.id) ?? null,
          });
        }
      }
      const key = q.sort ?? "ngr";
      const val = (x: Row) => {
        const v = key === "ngr" ? x.ngr : key === "comissao" ? x.comissao : key === "depositado" ? x.depositadoBase : x[key];
        return v === null || v === undefined ? -Infinity : Number(v);
      };
      out.sort((a, b) => val(b) - val(a));
      return { period: periodUsed, sort: key, items: out };
    });
  }

  /** Pagina do influenciador: cartoes, serie diaria, rosca de temperatura, links por sub-ID, extratos, acordo e filhos. */
  async overview(user: SessionUser, influencerId: string, period?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      if (!UUID.test(influencerId)) throw notFound("influenciador");
      const inf = await one(tx, sql`select * from influencers where id = ${influencerId}`);
      if (!inf || !allowedBrand(user, inf.brand_id)) throw notFound("influenciador");
      const brand = await this.brandOf(tx, user, inf.brand_id, user.tenantId);
      const P = period ?? periodOfDay(localDay(clockNow().toISOString(), brand.tz));
      if (!PERIOD_RE.test(P)) throw badRequest("periodo invalido (YYYY-MM)");
      const s = this.bounds(P, brand.tz);
      const e = this.bounds(nextPeriod(P), brand.tz);
      const cards = await one(tx, sql`
        select count(*) filter (where registered_at >= ${s} and registered_at < ${e})::int as cadastros,
               count(*) filter (where first_deposit_at >= ${s} and first_deposit_at < ${e})::int as ftds,
               count(*) filter (where second_deposit_at >= ${s} and second_deposit_at < ${e})::int as segundos,
               count(*)::int as jogadores
        from players where influencer_id = ${influencerId}`);
      const daily = await rows(tx, sql`
        with days as (select g::date as d from generate_series(${P + "-01"}::date, ${nextPeriod(P) + "-01"}::date - 1, interval '1 day') g),
        mine as (select (registered_at at time zone ${brand.tz})::date as reg, (first_deposit_at at time zone ${brand.tz})::date as ftd
                 from players where influencer_id = ${influencerId})
        select to_char(days.d, 'YYYY-MM-DD') as day,
          (select count(*)::int from mine where mine.reg = days.d) as cadastros,
          (select count(*)::int from mine where mine.ftd = days.d) as ftds
        from days order by days.d`);
      const temps = await rows(tx, sql`select temperature, count(*)::int as n from players where influencer_id = ${influencerId} group by temperature`);
      const statements = await rows(tx, sql`select id, number, period, currency, total::text as total, status from commission_statements where influencer_id = ${influencerId} order by period desc`);
      const deal = await one(tx, sql`select id, version, starts_on::text as starts_on, currency, terms, created_at from influencer_deals where influencer_id = ${influencerId} order by version desc limit 1`);
      const children = await rows(tx, sql`
        select i.id, i.ref_id, i.name, i.status, count(p.id)::int as jogadores, count(p.first_deposit_at)::int as ftds,
               coalesce(sum(p.total_deposited_base), 0)::text as deposited
        from influencers i left join players p on p.influencer_id = i.id where i.parent_id = ${influencerId} group by i.id order by i.name`);
      const quality = (await this.qualityIfLicensed(tx, brand, clockNow())).get(influencerId) ?? null;
      const stored = statements.find((x) => x.period === P);
      let commission: { total: string; ngr: string; currency: string; preview: boolean } | null = null;
      if (stored) {
        const ss = await one(tx, sql`select snapshot->'resumo'->>'ngr' as ngr from commission_statements where id = ${stored.id}`);
        commission = { total: Number(stored.total).toFixed(2), ngr: ss!.ngr, currency: stored.currency, preview: false };
      } else if (deal) {
        const closings = await this.closings(tx, inf.brand_id);
        if (!closings.some((c) => c.periodo === P)) {
          const r = (await this.computePeriod(tx, brand, P, clockNow(), closings)).results.get(influencerId);
          if (r) commission = { total: r.statement.resumo.total, ngr: r.statement.resumo.ngr, currency: r.statement.moeda, preview: true };
        }
      }
      const links = await rows(tx, sql`
        select l.sub_id, coalesce(t.clicks, 0) as clicks,
          (select count(*)::int from players p where p.influencer_id = l.influencer_id and p.ref_sub = l.sub_id) as jogadores,
          (select count(*)::int from players p where p.influencer_id = l.influencer_id and p.ref_sub = l.sub_id and p.first_deposit_at is not null) as ftds
        from influencer_links l left join tracked_links t on t.id = l.tracked_link_id where l.influencer_id = ${influencerId} order by l.created_at`);
      return {
        influencer: { id: inf.id, refId: inf.ref_id, name: inf.name, status: inf.status, brandId: inf.brand_id, parentId: inf.parent_id ?? null },
        period: P,
        cards: { cadastros: cards!.cadastros, ftds: cards!.ftds, segundosDepositos: cards!.segundos, jogadores: cards!.jogadores, ngr: commission?.ngr ?? null, comissao: commission?.total ?? null, moeda: commission?.currency ?? inf.currency, previa: commission?.preview ?? null, selo: quality },
        daily: daily.map((d) => ({ day: d.day, cadastros: d.cadastros, ftds: d.ftds })),
        temperature: Object.fromEntries(temps.map((t) => [t.temperature, t.n])),
        links: links.map((l) => ({ subId: l.sub_id, clicks: l.clicks, jogadores: l.jogadores, ftds: l.ftds })),
        statements: statements.map((x) => ({ id: x.id, number: x.number, period: x.period, currency: x.currency, total: Number(x.total).toFixed(2), status: x.status })),
        currentDeal: deal ? dealView(deal) : null,
        // O pai ve so numeros agregados dos filhos (sem dado de jogador).
        children: children.map((c) => ({ id: c.id, refId: c.ref_id, name: c.name, status: c.status, jogadores: c.jogadores, ftds: c.ftds, depositadoBase: Number(c.deposited).toFixed(2) })),
      };
    });
  }
}
