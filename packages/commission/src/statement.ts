/**
 * Extrato de um influenciador num periodo (fase 3 §3.1–3.7): fixo + CPA + RevShare (+ override dos filhos),
 * minimo garantido, estornos e ajustes de eventos atrasados. Funcao pura: recebe fatos, acordo, cambio,
 * estado do periodo anterior e fechamentos; devolve o extrato e o estado para o proximo periodo.
 *
 * Arredondamento (so aqui, no extrato): cada linha em 2 casas (meia para cima); total = soma das linhas
 * arredondadas; carry guardado com 8 casas (numeric(20,8)).
 */
import { evaluateCpa, CPA_DEFAULTS, type CpaEvaluation } from "./cpa.js";
import { Dec, type DecIn } from "./decimal.js";
import type { Fx } from "./fx.js";
import { routePeriod, snapshotHash } from "./periods.js";
import { addNgr, ngrOf, revshareStep, ZERO_NGR, type ConvertedFact, type NgrBreakdown } from "./revshare.js";
import { addDays, comparePeriod, lastDayOfPeriod, localDay, ms, periodOfDay, startDay } from "./time.js";
import type { CarryState, Closing, CountedCpa, CpaPlayer, DealVersion, MoneyFact } from "./types.js";

export type LineType = "cpa" | "revshare" | "override" | "minimo" | "ajuste" | "estorno" | "fixo";

export interface CommissionLine {
  tipo: LineType;
  /** Valor em 2 casas, moeda do extrato. */
  valor: string;
  descricao: string;
  playerId?: string;
  filhoId?: string;
  /** Periodo original (ajustes e CPAs atrasados ou que esperaram o teto). */
  periodoRef?: string;
}

export interface ChildCommission {
  influencerId: string;
  nome?: string;
  /** Comissao do filho sobre jogo real (CPA + RevShare + estornos, >= 0), antes do complemento de minimo. */
  baseOverride: DecIn;
  moeda: string;
}

export interface InfluencerPeriodInput {
  influencerId: string;
  periodo: string;
  /** Fuso da casa (IANA). */
  tz: string;
  /** Momento do calculo: fechamento (snapshot) ou "agora" (previa). So fatos conhecidos ate aqui entram. */
  asOf: string;
  deals: DealVersion[];
  fx: Fx;
  prev: CarryState;
  closings: Closing[];
  money: MoneyFact[];
  players: CpaPlayer[];
  pagamentosCpa?: { playerId: string; pagoEm: string }[];
  entregas?: { day: string; valor?: DecIn; arrivedAt?: string; ref?: string }[];
  filhos?: ChildCommission[];
}

export interface StatementSummary {
  ggr: string;
  bonus: string;
  chargebacks: string;
  taxaAdmin: string;
  imposto: string;
  ngr: string;
  /** NGR de eventos atrasados de periodos ja fechados (entra na base). */
  ajustesNgr: string;
  carryAnterior: string;
  base: string;
  carryNovo: string;
  ftds: number;
  qualificados: number;
  fixo: string;
  cpa: string;
  revshare: string;
  override: string;
  /** cpa + revshare + fixo + override. */
  calculada: string;
  complemento: string;
  estornos: string;
  total: string;
  /** O que o pai usa para o override (>= 0, sem fixo e sem complemento). */
  baseOverride: string;
}

export interface CpaLineView extends CpaEvaluation {
  /** Periodo em que o CPA foi (ou e) contado. */
  contadoEm?: string;
  naFilaDoTeto?: boolean;
  valor?: string;
}

export interface Statement {
  influencerId: string;
  periodo: string;
  moeda: string;
  /** Versoes do acordo usadas (ids, ou "desde" quando sem id). */
  versoes: string[];
  resumo: StatementSummary;
  ajustesRef: string[];
  linhas: CommissionLine[];
  cpa: CpaLineView[];
}

export interface PeriodResult {
  statement: Statement;
  next: CarryState;
}

const r2 = (d: Dec) => d.toFixed(2);

export function sortDeals(deals: DealVersion[]): DealVersion[] {
  return [...deals].sort((a, b) => (startDay(a.desde) < startDay(b.desde) ? -1 : startDay(a.desde) > startDay(b.desde) ? 1 : 0));
}

/** Versao do acordo vigente no dia (a ultima com inicio <= dia). */
export function dealAt(deals: DealVersion[], day: string): DealVersion | undefined {
  let found: DealVersion | undefined;
  for (const d of sortDeals(deals)) if (startDay(d.desde) <= day) found = d;
  return found;
}

const versionKey = (d: DealVersion) => d.id ?? d.desde;

export function computeInfluencerPeriod(input: InfluencerPeriodInput): PeriodResult {
  const { periodo: P, tz, fx, closings, prev } = input;
  const asOf = ms(input.asOf);
  const deals = sortDeals(input.deals);
  const lastDay = lastDayOfPeriod(P);
  const pv = dealAt(deals, lastDay);
  const moeda = pv?.moeda ?? deals[0]?.moeda ?? "USD";
  const versoes = new Set<string>();
  if (pv) versoes.add(versionKey(pv));
  const linhas: CommissionLine[] = [];
  const ajustesRef = new Set<string>();

  // ------------------------------------------------------------------ NGR (proprio + ajustes), por versao do acordo
  type Seg = { deal: DealVersion | undefined; own: ConvertedFact[]; adj: ConvertedFact[] };
  const segs = new Map<string, Seg>();
  for (const f of input.money) {
    if (ms(f.arrivedAt ?? f.day) > asOf) continue;
    const day = localDay(f.day, tz);
    const natural = periodOfDay(day);
    if (comparePeriod(natural, P) > 0) continue;
    const route = routePeriod(natural, f.arrivedAt, closings);
    if (route.periodo !== P) continue;
    const deal = dealAt(deals, day);
    const key = deal ? versionKey(deal) : "-";
    if (deal) versoes.add(key);
    const seg = segs.get(key) ?? { deal, own: [], adj: [] };
    const cf: ConvertedFact = { ...f, day, amount: fx.convert(f.amount, f.currency, moeda, day) };
    if (route.ajusteDe) {
      seg.adj.push(cf);
      ajustesRef.add(route.ajusteDe);
    } else seg.own.push(cf);
    segs.set(key, seg);
  }
  if (!segs.size) segs.set(pv ? versionKey(pv) : "-", { deal: pv, own: [], adj: [] });
  const ordered = [...segs.values()].sort((a, b) => (a.deal ? startDay(a.deal.desde) : "") < (b.deal ? startDay(b.deal.desde) : "") ? -1 : 1);

  let own: NgrBreakdown = ZERO_NGR;
  let adj: NgrBreakdown = ZERO_NGR;
  const carryAnterior = Dec.of(prev.carry);
  let carry = carryAnterior;
  let revshare = Dec.ZERO;
  for (const s of ordered) {
    const rp = s.deal?.revshare ?? {};
    const o = ngrOf(s.own, rp);
    const a = ngrOf(s.adj, rp);
    own = addNgr(own, o);
    adj = addNgr(adj, a);
    if (s.deal?.revshare) {
      const step = revshareStep(o.ngr.add(a.ngr), carry, s.deal.revshare);
      revshare = revshare.add(step.comissao);
      carry = step.carryNovo;
    }
  }
  const base = own.ngr.add(adj.ngr).add(carryAnterior);
  const revshareR = revshare.round(2);
  if (ordered.some((s) => s.deal?.revshare)) linhas.push({ tipo: "revshare", valor: r2(revshareR), descricao: "RevShare sobre a base do periodo" });
  if (!adj.ngr.isZero()) linhas.push({ tipo: "ajuste", valor: "0.00", descricao: `NGR de periodos fechados (${[...ajustesRef].sort().join(", ")}): ${adj.ngr.toFixed(2)} incluido na base` });

  // ------------------------------------------------------------------ CPA
  const counted = new Map<string, CountedCpa>(prev.cpaContados.map((c) => [c.playerId, c]));
  const estornados = new Set(prev.cpaEstornados);
  const pagamentos = new Map((input.pagamentosCpa ?? []).map((p) => [p.playerId, p.pagoEm]));
  const cpaViews: CpaLineView[] = [];
  const candidatos: { ev: CpaEvaluation; valor: Dec; ref?: string; diferido: boolean }[] = [];
  const novosEstornos: string[] = [];
  let estornos = Dec.ZERO;
  let ftds = 0;

  for (const pl of input.players) {
    const known = pl.deposits.filter((d) => ms(d.at) <= asOf && ms(d.arrivedAt ?? d.at) <= asOf).sort((a, b) => ms(a.at) - ms(b.at));
    if (!known.length) continue;
    const ftdDay = localDay(known[0]!.at, tz);
    if (periodOfDay(ftdDay) === P) ftds++;
    const rulesDeal = dealAt(deals, ftdDay);
    const params = rulesDeal?.cpa;
    if (!params) continue;
    const ev = evaluateCpa(pl, params, { tz, moeda, fx, asOf: input.asOf });
    const view: CpaLineView = { ...ev };
    const c = counted.get(pl.playerId);
    if (c) {
      view.contadoEm = c.periodo;
      view.valor = c.valor;
      // estorno/cancelamento depois de contado num periodo fechado
      if (!estornados.has(pl.playerId) && ev.gatilho) {
        const pagoEm = pagamentos.get(pl.playerId) ?? c.pagoEm;
        const janela = (dealAt(deals, ev.qualificadoEm ?? ftdDay)?.cpa ?? params).janelaEstornoDias ?? CPA_DEFAULTS.janelaEstornoDias;
        const pagoAntes = pagoEm && ms(pagoEm) <= ms(ev.gatilho.em);
        const dentro = !pagoAntes || ms(ev.gatilho.em) - ms(pagoEm!) <= janela * 86_400_000;
        if (dentro) {
          const route = routePeriod(periodOfDay(localDay(ev.gatilho.em, tz)), ev.gatilho.conhecidoEm, closings);
          if (comparePeriod(route.periodo, P) <= 0) {
            const v = Dec.of(c.valor).neg();
            estornos = estornos.add(v);
            novosEstornos.push(pl.playerId);
            linhas.push({
              tipo: "estorno",
              valor: r2(v),
              playerId: pl.playerId,
              periodoRef: c.periodo,
              descricao: `${pagoAntes ? "Estorno de CPA pago" : "CPA cancelado apos fechamento"} (${ev.gatilho.tipo === "fraude" ? "fraude confirmada" : "chargeback"})`,
            });
          }
        }
      }
    } else if (ev.status === "aprovavel" && ev.aprovavelEm && ev.qualificadoEm) {
      const naturalP = periodOfDay(ev.aprovavelEm);
      const knownAt = ev.conhecidoEm && ms(ev.conhecidoEm) > ms(ev.aprovavelEm) ? ev.conhecidoEm : `${ev.aprovavelEm}T00:00:00Z`;
      const route = routePeriod(naturalP, knownAt, closings);
      if (comparePeriod(route.periodo, P) <= 0) {
        const valorDeal = dealAt(deals, ev.qualificadoEm)?.cpa ?? params;
        candidatos.push({ ev, valor: Dec.of(valorDeal.valor), ref: route.ajusteDe ?? (naturalP !== P ? naturalP : undefined), diferido: comparePeriod(route.periodo, P) < 0 });
      }
    }
    cpaViews.push(view);
  }

  candidatos.sort((a, b) => (a.ev.qualificadoEm! < b.ev.qualificadoEm! ? -1 : a.ev.qualificadoEm! > b.ev.qualificadoEm! ? 1 : a.ev.playerId < b.ev.playerId ? -1 : 1));
  const teto = pv?.cpa?.tetoPorPeriodo;
  let cpa = Dec.ZERO;
  const novosContados: CountedCpa[] = [];
  candidatos.forEach((cand, i) => {
    const view = cpaViews.find((v) => v.playerId === cand.ev.playerId)!;
    if (teto !== undefined && i >= teto) {
      view.naFilaDoTeto = true;
      return;
    }
    const v = cand.valor.round(2);
    cpa = cpa.add(v);
    view.contadoEm = P;
    view.valor = r2(v);
    novosContados.push({ playerId: cand.ev.playerId, periodo: P, valor: r2(v) });
    linhas.push({ tipo: "cpa", valor: r2(v), playerId: cand.ev.playerId, ...(cand.ref ? { periodoRef: cand.ref } : {}), descricao: cand.ref ? `CPA (ref. ${cand.ref}${cand.diferido ? ", teto" : ""})` : "CPA de depositante qualificado" });
    if (cand.ref && !cand.diferido) ajustesRef.add(cand.ref);
  });

  // ------------------------------------------------------------------ fixo
  let fixo = Dec.ZERO;
  if (pv?.fixo?.periodicidade === "mes") {
    fixo = Dec.of(pv.fixo.valor).round(2);
    linhas.push({ tipo: "fixo", valor: r2(fixo), descricao: "Fixo mensal" });
  }
  for (const e of input.entregas ?? []) {
    if (ms(e.arrivedAt ?? e.day) > asOf) continue;
    const day = localDay(e.day, tz);
    const route = routePeriod(periodOfDay(day), e.arrivedAt, closings);
    if (route.periodo !== P) continue;
    const d = dealAt(deals, day);
    if (d?.fixo?.periodicidade !== "entrega" && e.valor === undefined) continue;
    const v = Dec.of(e.valor ?? d!.fixo!.valor).round(2);
    fixo = fixo.add(v);
    linhas.push({ tipo: "fixo", valor: r2(v), descricao: `Fixo por entrega${e.ref ? ` (${e.ref})` : ""}`, ...(route.ajusteDe ? { periodoRef: route.ajusteDe } : {}) });
  }

  // ------------------------------------------------------------------ override dos filhos (nunca por recrutar)
  let override = Dec.ZERO;
  const pct = pv?.overridePct !== undefined ? Dec.of(pv.overridePct) : Dec.ZERO;
  if (pct.isPos()) {
    for (const f of input.filhos ?? []) {
      const b = fx.convert(f.baseOverride, f.moeda, moeda, lastDay);
      if (!b.isPos()) continue;
      const v = b.mul(pct).round(2);
      if (v.isZero()) continue;
      override = override.add(v);
      linhas.push({ tipo: "override", valor: r2(v), filhoId: f.influencerId, descricao: `Override ${pct.mul(100).toString()}% sobre ${f.nome ?? f.influencerId}` });
    }
  }

  // ------------------------------------------------------------------ minimo garantido e total
  const calculada = cpa.add(revshareR).add(fixo).add(override);
  let complemento = Dec.ZERO;
  if (pv?.minimo !== undefined) {
    complemento = Dec.max(Dec.ZERO, Dec.of(pv.minimo).round(2).sub(calculada));
    if (complemento.isPos()) linhas.push({ tipo: "minimo", valor: r2(complemento), descricao: "Complemento de minimo garantido" });
  }
  const total = calculada.add(complemento).add(estornos);
  const baseOverride = Dec.max(Dec.ZERO, cpa.add(revshareR).add(estornos));

  const statement: Statement = {
    influencerId: input.influencerId,
    periodo: P,
    moeda,
    versoes: [...versoes].sort(),
    resumo: {
      ggr: r2(own.ggr),
      bonus: r2(own.bonus),
      chargebacks: r2(own.chargebacks),
      taxaAdmin: r2(own.taxaAdmin),
      imposto: r2(own.imposto),
      ngr: r2(own.ngr),
      ajustesNgr: r2(adj.ngr),
      carryAnterior: carryAnterior.toFixed(8),
      base: r2(base),
      carryNovo: carry.toFixed(8),
      ftds,
      qualificados: novosContados.length,
      fixo: r2(fixo),
      cpa: r2(cpa),
      revshare: r2(revshareR),
      override: r2(override),
      calculada: r2(calculada),
      complemento: r2(complemento),
      estornos: r2(estornos),
      total: r2(total),
      baseOverride: r2(baseOverride),
    },
    ajustesRef: [...ajustesRef].sort(),
    linhas,
    cpa: cpaViews.sort((a, b) => (a.playerId < b.playerId ? -1 : 1)),
  };
  const next: CarryState = {
    carry: carry.toFixed(8),
    cpaContados: [...prev.cpaContados, ...novosContados],
    cpaEstornados: [...prev.cpaEstornados, ...novosEstornos],
  };
  return { statement, next };
}

// ---------------------------------------------------------------------------- hierarquia (2 niveis na interface; N no modelo)

export interface TreeNode {
  input: Omit<InfluencerPeriodInput, "filhos">;
  paiId?: string;
  nome?: string;
}

/** Recusa ciclo (A pai de B pai de A). */
export function assertNoCycle(parentOf: Map<string, string | undefined>): void {
  for (const start of parentOf.keys()) {
    const seen = new Set<string>([start]);
    let p = parentOf.get(start);
    while (p) {
      if (seen.has(p)) throw new Error(`ciclo na hierarquia de influenciadores (${[...seen, p].join(" -> ")})`);
      seen.add(p);
      p = parentOf.get(p);
    }
  }
}

/**
 * Calcula o periodo de varios influenciadores, filhos antes dos pais. O pai recebe override SO sobre a comissao
 * propria de cada filho direto (CPA + RevShare + estornos), nunca sobre override recebido pelo filho nem por recrutar.
 */
export function computeTreePeriod(nodes: TreeNode[]): Map<string, PeriodResult> {
  const byId = new Map(nodes.map((n) => [n.input.influencerId, n]));
  const parentOf = new Map(nodes.map((n) => [n.input.influencerId, n.paiId]));
  assertNoCycle(parentOf);
  const out = new Map<string, PeriodResult>();
  const visit = (id: string) => {
    if (out.has(id)) return;
    const n = byId.get(id)!;
    const kids = nodes.filter((k) => k.paiId === id);
    for (const k of kids) visit(k.input.influencerId);
    const filhos: ChildCommission[] = kids.map((k) => {
      const s = out.get(k.input.influencerId)!.statement;
      // base do override = comissao propria do filho (sem o override que ele recebe dos netos)
      return { influencerId: s.influencerId, nome: k.nome, baseOverride: s.resumo.baseOverride, moeda: s.moeda };
    });
    out.set(id, computeInfluencerPeriod({ ...n.input, filhos }));
  };
  for (const n of nodes) visit(n.input.influencerId);
  return out;
}

// ---------------------------------------------------------------------------- fechamento

export interface ClosedSnapshot {
  statement: Statement;
  fechadoEm: string;
  /** SHA-256 do JSON canonico do extrato (vai no rodape do PDF). */
  hash: string;
}

export function closeStatement(statement: Statement, fechadoEm: string): ClosedSnapshot {
  return { statement, fechadoEm, hash: snapshotHash(statement) };
}

/** Prazo de fechamento automatico: dia D+N apos o fim do mes (padrao N=5). */
export function autoCloseDay(periodo: string, n = 5): string {
  return addDays(lastDayOfPeriod(periodo), n);
}
