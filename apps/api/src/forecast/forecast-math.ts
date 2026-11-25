/**
 * Simulador de lucro antes do disparo — matematica pura (sem banco).
 *
 * Previsao por segmento (temperatura) a partir do HISTORICO da propria casa: diferenca tratado x controle (holdout) em
 * lucro bruto por jogador (lucro real + custo de bonus), taxa de retorno (>= 1 deposito na janela) e custo de bonus.
 * Faixa p10-p90 por aproximacao normal do erro-padrao da diferenca. Segmentos sem historico suficiente (minimo de jogadores
 * POR BRACO) usam um prior CONSERVADOR editavel pelo dono e a previsao sai marcada "estimativa fraca".
 *
 *   lucro incremental liquido = n x diferenca_bruta - custo do bonus da oferta escolhida - custo das mensagens
 */
import { armStats, winsorizeArms } from "../uplift/stats.js";

/** z do percentil 90 da normal (p10 = -z, p90 = +z). */
export const Z80 = 1.2815515655446004;

export interface HistUnit {
  treated: boolean;
  /** Lucro real na janela (ja desconta o bonus). */
  net: number;
  /** Custo de bonus na janela. */
  bc: number;
  /** Fez >= 1 deposito confirmado na janela. */
  returned: boolean;
  depCount: number;
  depValue: number;
}

export interface SegmentEffect {
  nT: number; nC: number;
  /** Diferenca de lucro BRUTO (net + bonus) por jogador tratado e erro-padrao. */
  gross: { diff: number; se: number };
  /** Taxa de retorno do controle, diferenca (tratado - controle) e erro-padrao. */
  ret: { rateC: number; diff: number; se: number };
  depPerReturner: number;
  ticket: number;
  bonusPerT: number;
}

/** Efeito medido de um segmento; null se algum braco ficar abaixo do minimo de jogadores. */
export function segmentEffect(units: HistUnit[], minPerArm: number, winsorPct = 1): SegmentEffect | null {
  const T = units.filter((u) => u.treated), C = units.filter((u) => !u.treated);
  if (T.length < Math.max(2, minPerArm) || C.length < Math.max(2, minPerArm)) return null;
  const w = winsorizeArms(T.map((u) => u.net + u.bc), C.map((u) => u.net + u.bc), winsorPct);
  const gT = armStats(w.t), gC = armStats(w.c);
  const gross = { diff: gT.mean - gC.mean, se: Math.sqrt(gT.variance / gT.n + gC.variance / gC.n) };
  const pT = T.filter((u) => u.returned).length / T.length, pC = C.filter((u) => u.returned).length / C.length;
  const ret = { rateC: pC, diff: pT - pC, se: Math.sqrt((pT * (1 - pT)) / T.length + (pC * (1 - pC)) / C.length) };
  const retT = T.filter((u) => u.returned);
  const deps = retT.reduce((s, u) => s + u.depCount, 0);
  const depVal = retT.reduce((s, u) => s + u.depValue, 0);
  return {
    nT: T.length, nC: C.length, gross, ret,
    depPerReturner: retT.length ? deps / retT.length : 0,
    ticket: deps ? depVal / deps : 0,
    bonusPerT: T.reduce((s, u) => s + u.bc, 0) / T.length,
  };
}

/** Prior conservador (usado so onde nao ha historico suficiente). Tudo editavel pelo dono. */
export interface Prior {
  /** % extra de jogadores que voltam por causa da oferta (p50; o p90 e o dobro, o p10 e zero). */
  returnPct: number;
  /** % que voltaria sem a oferta (base de custo: bonus pago a quem voltaria igual). */
  baselinePct: number;
  /** % do valor depositado que fica como lucro liquido. */
  marginPct: number;
  /** % do ticket pago como bonus a cada jogador que volta. */
  bonusPct: number;
  depositsPerReturner: number;
}
export const DEFAULT_PRIOR: Prior = { returnPct: 1.5, baselinePct: 4, marginPct: 10, bonusPct: 5, depositsPerReturner: 2.5 };

export interface SegmentInput {
  key: string;
  /** Jogadores TRATADOS previstos (publico ja sem autoexcluidos/risco de dano e sem o grupo de controle). */
  audience: number;
  /** Ticket medio de deposito do publico (moeda base). */
  ticket: number;
  effect: SegmentEffect | null;
  /** Origem do efeito: historico de ofertas parecidas, historico geral da casa ou prior. */
  basis: "historico_similar" | "historico_geral" | "prior";
}

export interface Band { p10: number; p50: number; p90: number }
export interface SegmentForecast extends Band {
  key: string; audience: number; basis: SegmentInput["basis"]; returners: Band; incrementalReturners: Band;
}

export interface ForecastInput {
  segments: SegmentInput[];
  prior: Prior;
  /** Custo de bonus por jogador tratado da OFERTA ESCOLHIDA (rodadas gratis: exato, com RTP e taxa do provedor). null = estimar. */
  offerCostPerPlayer: number | null;
  /** Custo das mensagens (BM/SMS) na moeda base. */
  messageCost: number;
}
export interface ForecastResult {
  audience: number;
  weak: boolean;
  coveragePct: number;
  returners: Band;
  incrementalReturners: Band;
  deposits: { count: Band; value: Band };
  bonusCost: Band;
  messageCost: number;
  grossIncremental: Band;
  netIncremental: Band;
  segments: SegmentForecast[];
}

interface Acc { mid: number; lo: number; hi: number; sq: number }
const acc = (): Acc => ({ mid: 0, lo: 0, hi: 0, sq: 0 });
/** Soma segmentos: historicos independentes (raiz da soma dos quadrados); priors totalmente correlacionados (soma linear = conservador). */
function band(a: Acc, floor0 = false): Band {
  const w = Math.sqrt(a.sq);
  const b = { p10: a.mid - a.lo - w, p50: a.mid, p90: a.mid + a.hi + w };
  if (floor0) b.p10 = Math.max(0, b.p10);
  return b;
}
const r2 = (x: number) => Math.round(x * 100) / 100;
const roundBand = (b: Band): Band => ({ p10: r2(b.p10), p50: r2(b.p50), p90: r2(b.p90) });

export function forecast(i: ForecastInput): ForecastResult {
  const ret = acc(), inc = acc(), depN = acc(), depV = acc(), bonus = acc(), gross = acc();
  const segs: SegmentForecast[] = [];
  let covered = 0, total = 0;
  for (const s of i.segments) {
    const n = Math.max(0, s.audience);
    if (!n) continue;
    total += n;
    const e = s.effect;
    const sr = acc(), si = acc(), sg = acc();
    if (e && s.basis !== "prior") {
      covered += n;
      const incR = n * e.ret.diff, w = Z80 * n * e.ret.se;
      const retMid = n * (e.ret.rateC + e.ret.diff);
      const dpr = e.depPerReturner || i.prior.depositsPerReturner;
      const ticket = e.ticket || s.ticket;
      for (const [a, mid, wid] of [[ret, retMid, w], [inc, incR, w], [depN, retMid * dpr, w * dpr], [depV, retMid * dpr * ticket, w * dpr * ticket]] as const) { a.mid += mid; a.sq += wid * wid; }
      const gm = n * e.gross.diff, gw = Z80 * n * e.gross.se;
      gross.mid += gm; gross.sq += gw * gw; sg.mid = gm; sg.sq = gw * gw;
      const cost = i.offerCostPerPlayer ?? e.bonusPerT;
      bonus.mid += n * cost;
      sr.mid = retMid; sr.sq = w * w; si.mid = incR; si.sq = w * w;
    } else {
      const p = i.prior, ticket = s.ticket;
      const r = (p.returnPct / 100) * n, b = (p.baselinePct / 100) * n;
      // retorno total: de b (ninguem a mais volta) a b + 2r; incremental de 0 a 2r
      const retMid = b + r;
      ret.mid += retMid; ret.lo += r; ret.hi += r;
      inc.mid += r; inc.lo += r; inc.hi += r;
      const dpr = p.depositsPerReturner;
      depN.mid += retMid * dpr; depN.lo += r * dpr; depN.hi += r * dpr;
      depV.mid += retMid * dpr * ticket; depV.lo += r * dpr * ticket; depV.hi += r * dpr * ticket;
      const g = r * dpr * ticket * (p.marginPct / 100);
      gross.mid += g; gross.lo += g; gross.hi += g;
      sg.mid = g; sg.lo = g; sg.hi = g;
      // conservador: bonus pago a todos que voltam, inclusive os que voltariam igual
      bonus.mid += i.offerCostPerPlayer !== null ? n * i.offerCostPerPlayer : retMid * ticket * (p.bonusPct / 100);
      sr.mid = retMid; sr.lo = r; sr.hi = r; si.mid = r; si.lo = r; si.hi = r;
    }
    const sc = i.offerCostPerPlayer ?? (e && s.basis !== "prior" ? e.bonusPerT : (n ? ((i.prior.baselinePct + i.prior.returnPct) / 100) * s.ticket * (i.prior.bonusPct / 100) : 0));
    const sNet = band({ mid: sg.mid - n * sc, lo: sg.lo, hi: sg.hi, sq: sg.sq });
    segs.push({ key: s.key, audience: n, basis: s.basis, ...roundBand(sNet), returners: roundBand(band(sr, true)), incrementalReturners: roundBand(band(si, true)) });
  }
  const bonusBand = { p10: bonus.mid, p50: bonus.mid, p90: bonus.mid };
  const g = band(gross);
  const msg = i.messageCost;
  const net: Band = { p10: g.p10 - bonus.mid - msg, p50: g.p50 - bonus.mid - msg, p90: g.p90 - bonus.mid - msg };
  const coveragePct = total ? Math.round((covered / total) * 1000) / 10 : 0;
  return {
    audience: Math.round(total), weak: coveragePct < 50, coveragePct,
    returners: roundBand(band(ret, true)), incrementalReturners: roundBand(band(inc, true)),
    deposits: { count: roundBand(band(depN, true)), value: roundBand(band(depV, true)) },
    bonusCost: roundBand(bonusBand), messageCost: r2(msg), grossIncremental: roundBand(g), netIncremental: roundBand(net), segments: segs,
  };
}

// ------------------------------------------------------------------ prometido x entregue
export type DeliveryStatus = "aprendendo" | "dentro_da_faixa" | "acima" | "abaixo" | "sem_previsao";
export interface Delivered {
  /** Lucro incremental medido pelo holdout (diff x tratados), ja liquido de bonus; as mensagens saem a parte. */
  incremental: number; ciLow: number | null; ciHigh: number | null; state: string; daysObserved: number;
}
export function promisedVsDelivered(promised: Band | null, messageCost: number, d: Delivered | null): {
  status: DeliveryStatus; delivered: number | null; promised: Band | null; gap: number | null;
} {
  if (!promised) return { status: "sem_previsao", delivered: d ? r2(d.incremental - messageCost) : null, promised: null, gap: null };
  if (!d || d.state === "aprendendo") return { status: "aprendendo", delivered: d ? r2(d.incremental - messageCost) : null, promised, gap: null };
  const delivered = d.incremental - messageCost;
  const status: DeliveryStatus = delivered < promised.p10 ? "abaixo" : delivered > promised.p90 ? "acima" : "dentro_da_faixa";
  return { status, delivered: r2(delivered), promised, gap: r2(delivered - promised.p50) };
}
