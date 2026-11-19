/**
 * NGR, RevShare escalonado e prejuizo acumulado (fase 3 §3.2–3.3).
 *
 *   NGR    = GGR − custo de bonus − chargebacks − taxa_admin_pct×GGR (se GGR>0) − imposto_pct×GGR (se GGR>0)
 *   base   = NGR + carry_anterior           (carry <= 0)
 *   comissao = faixas(max(0, base))
 *   carry_novo = min(0, base) se prejuizo acumulado; senao 0
 *
 * Acordo trocado no meio do mes (C-1): ver `monthRevshare` — uma base por MES; cada versao recebe a parte da base
 * proporcional ao NGR positivo dos seus dias.
 */
import { Dec, type DecIn } from "./decimal.js";
import type { Faixa, MoneyFact, RevShareParams } from "./types.js";

export interface NgrBreakdown {
  ggr: Dec;
  bonus: Dec;
  chargebacks: Dec;
  taxaAdmin: Dec;
  imposto: Dec;
  ngr: Dec;
}

export const ZERO_NGR: NgrBreakdown = { ggr: Dec.ZERO, bonus: Dec.ZERO, chargebacks: Dec.ZERO, taxaAdmin: Dec.ZERO, imposto: Dec.ZERO, ngr: Dec.ZERO };

/** Fatos ja convertidos para a moeda do acordo. */
export type ConvertedFact = Omit<MoneyFact, "amount" | "currency"> & { amount: Dec };

export function ngrOf(facts: ConvertedFact[], p: Pick<RevShareParams, "taxaAdminPct" | "impostoPct" | "custoBonus"> = {}): NgrBreakdown {
  let ggr = Dec.ZERO;
  let bonus = Dec.ZERO;
  let chargebacks = Dec.ZERO;
  const custo = p.custoBonus ?? "concedido";
  for (const f of facts) {
    switch (f.kind) {
      case "ggr":
        ggr = ggr.add(f.amount);
        break;
      case "bonus_concedido":
        if (custo === "concedido") bonus = bonus.add(f.amount);
        break;
      case "bonus_cancelado":
        if (custo === "concedido") bonus = bonus.sub(f.amount);
        break;
      case "bonus_cumprido":
        if (custo === "cumprido") bonus = bonus.add(f.amount);
        break;
      case "chargeback":
        chargebacks = chargebacks.add(f.amount);
        break;
    }
  }
  const taxaAdmin = ggr.isPos() ? ggr.mul(p.taxaAdminPct ?? 0) : Dec.ZERO;
  const imposto = ggr.isPos() ? ggr.mul(p.impostoPct ?? 0) : Dec.ZERO;
  return { ggr, bonus, chargebacks, taxaAdmin, imposto, ngr: ggr.sub(bonus).sub(chargebacks).sub(taxaAdmin).sub(imposto) };
}

export function addNgr(a: NgrBreakdown, b: NgrBreakdown): NgrBreakdown {
  return {
    ggr: a.ggr.add(b.ggr),
    bonus: a.bonus.add(b.bonus),
    chargebacks: a.chargebacks.add(b.chargebacks),
    taxaAdmin: a.taxaAdmin.add(b.taxaAdmin),
    imposto: a.imposto.add(b.imposto),
    ngr: a.ngr.add(b.ngr),
  };
}

/** Faixas validas: limites crescentes, so a ultima pode ser aberta (null). */
export function normalizeFaixas(p: Pick<RevShareParams, "pct" | "faixas">): { ate: Dec | null; pct: Dec }[] {
  if (p.faixas && p.faixas.length) {
    const out = p.faixas.map((f: Faixa) => ({ ate: f.ate === null ? null : Dec.of(f.ate), pct: Dec.of(f.pct) }));
    let prev = Dec.ZERO;
    out.forEach((f, i) => {
      if (f.ate === null && i !== out.length - 1) throw new RangeError("faixa sem limite so pode ser a ultima");
      if (f.ate !== null) {
        if (!f.ate.gt(prev)) throw new RangeError("limites das faixas devem ser crescentes e > 0");
        prev = f.ate;
      }
      if (f.pct.isNeg()) throw new RangeError("percentual negativo");
    });
    return out;
  }
  if (p.pct === undefined || p.pct === null) throw new RangeError("RevShare sem percentual nem faixas");
  return [{ ate: null, pct: Dec.of(p.pct) }];
}

/** Aplica o percentual de cada faixa sobre a parte da base dentro dela (marginal). Base <= 0 => 0. */
export function tiered(base: DecIn, faixas: { ate: Dec | null; pct: Dec }[]): Dec {
  const b = Dec.of(base);
  if (!b.isPos()) return Dec.ZERO;
  let total = Dec.ZERO;
  let floor = Dec.ZERO;
  for (const f of faixas) {
    const top = f.ate === null ? b : Dec.min(b, f.ate);
    if (top.gt(floor)) total = total.add(top.sub(floor).mul(f.pct));
    if (f.ate === null || b.lte(f.ate)) break;
    floor = f.ate;
  }
  return total;
}

export interface RevShareStep {
  base: Dec;
  comissao: Dec;
  carryNovo: Dec;
}

/** Um passo do RevShare com prejuizo acumulado. */
export function revshareStep(ngr: DecIn, carryAnterior: DecIn, p: Pick<RevShareParams, "pct" | "faixas" | "carry">): RevShareStep {
  const carry = Dec.of(carryAnterior);
  if (carry.isPos()) throw new RangeError("carry anterior deve ser <= 0");
  const base = Dec.of(ngr).add(carry);
  const comissao = tiered(base, normalizeFaixas(p));
  const carryNovo = p.carry ? Dec.min(Dec.ZERO, base) : Dec.ZERO;
  return { base, comissao, carryNovo };
}

// ---------------------------------------------------------------------------- mes com mais de uma versao do acordo (C-1)

export interface MonthSegment {
  /** Id (ou "desde") da versao do acordo vigente nos dias destes fatos. */
  versao: string;
  /** RevShare dessa versao (ausente = a versao nao paga RevShare). */
  revshare?: RevShareParams;
  /** Fatos do proprio periodo, na moeda do acordo. */
  own: ConvertedFact[];
  /** Fatos atrasados de periodos fechados que entram como ajuste neste periodo. */
  adj: ConvertedFact[];
}

export interface MonthRevshare {
  own: NgrBreakdown;
  adj: NgrBreakdown;
  /** NGR do mes (proprio + ajustes) + carry anterior. */
  base: Dec;
  comissao: Dec;
  carryNovo: Dec;
  partes: { versao: string; ngr: Dec; peso: Dec; pct: string | null; comissao: Dec }[];
}

/**
 * RevShare do periodo quando o acordo muda no meio do mes (C-1). O MES continua sendo a unidade de calculo (§3.3):
 *
 *  1. GGR, custo de bonus e chargebacks somam os fatos de todas as versoes (bonus pela regra de cada versao).
 *  2. Taxa admin e imposto incidem sobre o GGR DO MES (se > 0), repartido entre as versoes na proporcao do GGR positivo
 *     de cada uma (com o mesmo % nas versoes, = % x GGR do mes).
 *  3. base = NGR do mes (+ ajustes) + carry anterior. base <= 0 => comissao 0 (nunca ha comissao em mes de NGR <= 0).
 *  4. base > 0: peso_v = max(0, NGR_v) / soma(max(0, NGR_w)); comissao = soma(peso_v x faixas_v(base)).
 *     Com um percentual unico por versao: comissao = soma(pct_v x peso_v x base).
 *  5. carry_novo pela regra da versao vigente no FIM do mes (sem RevShare nela => 0).
 *
 * Com uma versao so o resultado e identico ao de `revshareStep` sobre o NGR do mes.
 */
export function monthRevshare(segs: MonthSegment[], carryAnterior: DecIn, fimDoMes: Pick<RevShareParams, "carry"> | undefined): MonthRevshare {
  const carry = Dec.of(carryAnterior);
  if (carry.isPos()) throw new RangeError("carry anterior deve ser <= 0");
  const parts = segs.map((s) => ({ s, raw: ngrOf(s.own, { custoBonus: s.revshare?.custoBonus }), adj: ngrOf(s.adj, s.revshare ?? {}) }));
  const ggrMes = Dec.sum(parts.map((p) => p.raw.ggr));
  const ggrPos = Dec.sum(parts.map((p) => Dec.max(Dec.ZERO, p.raw.ggr)));
  let own = ZERO_NGR;
  let adj = ZERO_NGR;
  const ngrs: Dec[] = [];
  for (const p of parts) {
    const share = ggrMes.isPos() && ggrPos.isPos() ? ggrMes.mul(Dec.max(Dec.ZERO, p.raw.ggr)).div(ggrPos) : Dec.ZERO;
    const taxaAdmin = share.mul(p.s.revshare?.taxaAdminPct ?? 0);
    const imposto = share.mul(p.s.revshare?.impostoPct ?? 0);
    const o: NgrBreakdown = { ...p.raw, taxaAdmin, imposto, ngr: p.raw.ggr.sub(p.raw.bonus).sub(p.raw.chargebacks).sub(taxaAdmin).sub(imposto) };
    own = addNgr(own, o);
    adj = addNgr(adj, p.adj);
    ngrs.push(o.ngr.add(p.adj.ngr));
  }
  const base = own.ngr.add(adj.ngr).add(carry);
  const pos = Dec.sum(ngrs.map((n) => Dec.max(Dec.ZERO, n)));
  let comissao = Dec.ZERO;
  const partes = parts.map((p, i) => {
    const peso = base.isPos() && pos.isPos() ? Dec.max(Dec.ZERO, ngrs[i]!).div(pos) : Dec.ZERO;
    const c = p.s.revshare && peso.isPos() ? tiered(base, normalizeFaixas(p.s.revshare)).mul(peso) : Dec.ZERO;
    comissao = comissao.add(c);
    const pct = p.s.revshare ? (p.s.revshare.faixas?.length ? "faixas" : Dec.of(p.s.revshare.pct ?? 0).toString()) : null;
    return { versao: p.s.versao, ngr: ngrs[i]!, peso, pct, comissao: c };
  });
  const carryNovo = fimDoMes?.carry ? Dec.min(Dec.ZERO, base) : Dec.ZERO;
  return { own, adj, base, comissao, carryNovo, partes };
}
