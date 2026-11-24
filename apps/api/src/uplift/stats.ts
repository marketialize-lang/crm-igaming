/**
 * Motores 2 e 3 — matematica pura (sem banco): holdout estavel por hash, winsorizacao, intervalo SEQUENCIAL (mSPRT / always-valid),
 * Thompson sampling com exploracao minima, classificacao de segmento, filtro de jogo responsavel e custo de rodadas gratis.
 */
import { createHash } from "node:crypto";
import { Dec } from "@crm/commission";

// ------------------------------------------------------------------ holdout estavel por hash
/** Balde 0..9999 (pontos-base). Estavel: o mesmo (sal, id) cai sempre no mesmo balde. */
export function stableBucket(salt: string, id: string): number {
  const h = createHash("sha256").update(`${salt}:${id}`).digest();
  return Math.floor((h.readUInt32BE(0) / 2 ** 32) * 10_000);
}
/** pct em % (aceita fracao, ex.: 2.5). Subir o % so ADICIONA jogadores ao grupo; ninguem sai (monotonico). */
export const inGroup = (salt: string, id: string, pct: number): boolean => stableBucket(salt, id) < Math.round(pct * 100);
/** Controle global: salt por casa de dados (tenant), nunca por automacao => o mesmo jogador fica de fora de TODAS as automacoes de bonus. */
export const inGlobalHoldout = (tenantId: string, playerId: string, pct: number) => inGroup(`holdout:${tenantId}`, playerId, pct);
/** Controle local: salt por automacao. O % efetivo nunca fica abaixo do minimo da casa (toda automacao tem controle). */
export const effectiveControlPct = (pct: number | null | undefined, defaultPct: number, minPct: number) => Math.max(minPct, pct ?? defaultPct);
export const inLocalControl = (automationId: string, playerId: string, pct: number) => inGroup(`ctl:${automationId}`, playerId, pct);

// ------------------------------------------------------------------ estatistica basica
export interface ArmStats { n: number; mean: number; variance: number }
export function armStats(v: number[]): ArmStats {
  const n = v.length;
  if (!n) return { n: 0, mean: 0, variance: 0 };
  let s = 0;
  for (const x of v) s += x;
  const mean = s / n;
  let ss = 0;
  for (const x of v) ss += (x - mean) ** 2;
  return { n, mean, variance: n > 1 ? ss / (n - 1) : 0 };
}
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
/** Winsorizacao das caudas (VIPs) com os limites calculados nos dois bracos JUNTOS (simetrico: nao enviesa a comparacao). pct em % por cauda. */
export function winsorizeArms(t: number[], c: number[], pct: number): { t: number[]; c: number[]; lo: number; hi: number } {
  if (pct <= 0 || t.length + c.length < 3) return { t, c, lo: -Infinity, hi: Infinity };
  const all = [...t, ...c].sort((a, b) => a - b);
  const lo = quantile(all, pct / 100), hi = quantile(all, 1 - pct / 100);
  const cl = (x: number) => (x < lo ? lo : x > hi ? hi : x);
  return { t: t.map(cl), c: c.map(cl), lo, hi };
}

// ------------------------------------------------------------------ intervalo sequencial (mixture SPRT, "always-valid")
export interface SeqCI { diff: number; se: number; lower: number; upper: number; nT: number; nC: number }
export interface SeqOpts { alpha: number; /** n de referencia (minimo de jogadores por braco): define o prior conservador tau^2 = erro-padrao^2 em n_ref. */ nRef: number }
/**
 * Intervalo de confianca valido para olhar todo dia (nao infla falso positivo com varias olhadas).
 * Mistura normal N(0, tau^2) sobre o efeito (Johari et al.): rejeita theta0 quando
 * |diff - theta0| >= sqrt( 2 V (V + tau^2) / tau^2 * ( ln(1/alpha) + 1/2 ln((V+tau^2)/V) ) ), V = var(diff).
 * tau^2 = 2 sigma^2 / nRef (prior "o efeito tipico e do tamanho do ruido a nRef jogadores": conservador).
 */
export function sequentialCI(t: ArmStats, c: ArmStats, o: SeqOpts): SeqCI | null {
  if (t.n < 2 || c.n < 2) return null;
  const pooled = Math.max((t.variance + c.variance) / 2, 1e-12);
  const V = Math.max(t.variance / t.n + c.variance / c.n, 1e-12);
  const tau2 = (2 * pooled) / Math.max(o.nRef, 2);
  const half = Math.sqrt(((2 * V * (V + tau2)) / tau2) * (Math.log(1 / o.alpha) + 0.5 * Math.log((V + tau2) / V)));
  const diff = t.mean - c.mean;
  return { diff, se: Math.sqrt(V), lower: diff - half, upper: diff + half, nT: t.n, nC: c.n };
}

export type ProofState = "aprendendo" | "provado_lucro" | "sem_prova" | "prejuizo_provado";
export interface ProofMins { minDays: number; minPlayersPerArm: number }
/** Estados da automacao. "aprendendo" ate atingir os minimos (dias e jogadores por braco); depois pelo intervalo sequencial. */
export function proofState(ci: SeqCI | null, daysObserved: number, mins: ProofMins): ProofState {
  if (!ci || daysObserved < mins.minDays || ci.nT < mins.minPlayersPerArm || ci.nC < mins.minPlayersPerArm) return "aprendendo";
  if (ci.lower > 0) return "provado_lucro";
  if (ci.upper < 0) return "prejuizo_provado";
  return "sem_prova";
}
/** Auto-pausa so com prejuizo provado E minimos atingidos E auto-pausa ligada E sem soneca (desfazer recente). */
export function shouldAutoPause(state: ProofState, autoPause: boolean, snoozedUntil: string | null, today: string): boolean {
  return autoPause && state === "prejuizo_provado" && !(snoozedUntil && snoozedUntil >= today);
}

// ------------------------------------------------------------------ Thompson sampling com exploracao minima e teto
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const seedOf = (s: string): number => createHash("sha256").update(s).digest().readUInt32BE(0);
const normal = (rnd: () => number): number => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

export interface VariantStat { id: string; n: number; mean: number; variance: number; capPct?: number | null }
export interface AllocOpts { explorationPct: number; defaultCapPct: number; draws?: number; seed: string; priorN?: number }
/**
 * Thompson (gaussiano): posterior da media de lucro por jogador de cada variante, prior fraco centrado na media geral.
 * Peso = exploracao/K + (1 - exploracao) * P(variante e a melhor); depois aplica o teto por variante (redistribui o excesso).
 * Garante: peso >= exploracao/K e peso <= teto (se o teto permitir somar 100%). Devolve pesos em fracao (soma 1).
 */
export function thompsonAllocate(v: VariantStat[], o: AllocOpts): Map<string, number> {
  const K = v.length;
  const out = new Map<string, number>();
  if (!K) return out;
  const eps = Math.min(Math.max(o.explorationPct / 100, 0), 1);
  const totalN = v.reduce((s, x) => s + x.n, 0);
  const grand = totalN ? v.reduce((s, x) => s + x.mean * x.n, 0) / totalN : 0;
  const pooledVar = Math.max(totalN > 1 ? v.reduce((s, x) => s + x.variance * Math.max(x.n - 1, 0), 0) / Math.max(totalN - K, 1) : 1, 1e-9);
  const n0 = o.priorN ?? 10;
  const rnd = mulberry32(seedOf(o.seed));
  const wins = new Array<number>(K).fill(0);
  const draws = o.draws ?? 2000;
  const post = v.map((x) => ({ m: (n0 * grand + x.n * x.mean) / (n0 + x.n), sd: Math.sqrt(pooledVar / (n0 + x.n)) }));
  for (let d = 0; d < draws; d++) {
    let best = -1, bv = -Infinity;
    for (let i = 0; i < K; i++) {
      const s = post[i]!.m + post[i]!.sd * normal(rnd);
      if (s > bv) { bv = s; best = i; }
    }
    wins[best]!++;
  }
  let w = wins.map((c) => eps / K + (1 - eps) * (c / draws));
  // tetos: iterativo (excesso vai para quem ainda tem folga, proporcional ao peso; o piso de exploracao nunca e violado)
  const caps = v.map((x) => Math.max(x.capPct ?? o.defaultCapPct, (100 / K) + 1e-9) / 100);
  for (let it = 0; it < 20; it++) {
    let excess = 0;
    const free: number[] = [];
    w = w.map((x, i) => {
      if (x > caps[i]!) { excess += x - caps[i]!; return caps[i]!; }
      if (x < caps[i]! - 1e-12) free.push(i);
      return x;
    });
    if (excess < 1e-12 || !free.length) break;
    const tot = free.reduce((s, i) => s + w[i]!, 0) || 1;
    for (const i of free) w[i] = w[i]! + (excess * w[i]!) / tot;
  }
  const sum = w.reduce((s, x) => s + x, 0) || 1;
  v.forEach((x, i) => out.set(x.id, w[i]! / sum));
  return out;
}
/** Escolha da variante do jogador por hash estavel contra os pesos atuais (mesmo jogador, mesma variante enquanto os pesos nao mudam). */
export function pickVariant(weights: { id: string; weight: number }[], campaignId: string, playerId: string): string | null {
  const tot = weights.reduce((s, x) => s + x.weight, 0);
  if (!weights.length || tot <= 0) return null;
  const r = (stableBucket(`var:${campaignId}`, playerId) / 10_000) * tot;
  let acc = 0;
  for (const x of weights) { acc += x.weight; if (r < acc) return x.id; }
  return weights[weights.length - 1]!.id;
}

// ------------------------------------------------------------------ segmentos (uplift)
export type SegmentClass = "persuadivel" | "compraria_igual" | "nao_responde" | "reage_mal" | "sem_dados";
export interface SegmentInput {
  nT: number; nC: number;
  /** Efeito no lucro LIQUIDO (ja desconta o bonus) e no lucro ANTES do bonus (liquido + custo de bonus). */
  net: SeqCI | null; gross: SeqCI | null;
  /** Lucro bruto medio (antes do bonus) do controle: o que o jogador faz SEM bonus. */
  controlGrossMean: number;
  /** Erro-padrao dessa media: o controle so "compra igual" se o lucro dele sem bonus e distinguivel de zero (> 2 erros-padrao). */
  controlGrossSe?: number;
}
/**
 * persuadivel: o lucro liquido sobe com o bonus (limite inferior > 0).
 * reage_mal: o bonus REDUZ o lucro antes do bonus (limite superior < 0): o jogador joga/deposita menos com a oferta.
 * compraria_igual: o liquido cai (limite superior < 0), o controle ja gera lucro sem bonus e a oferta nao o aumenta: pagou bonus por algo que viria igual.
 * nao_responde: o liquido cai, o controle quase nao gera lucro e a oferta nao muda isso.
 * Sem o minimo de jogadores por braco, ou intervalo inconclusivo: sem_dados (sem dados suficientes).
 */
export function classifySegment(s: SegmentInput, minPerArm: number): SegmentClass {
  if (s.nT < minPerArm || s.nC < minPerArm || !s.net || !s.gross) return "sem_dados";
  if (s.net.lower > 0) return "persuadivel";
  if (s.gross.upper < 0) return "reage_mal";
  if (s.net.upper < 0) return s.controlGrossMean > 2 * (s.controlGrossSe ?? 0) && s.controlGrossMean > 0 ? "compraria_igual" : "nao_responde";
  return "sem_dados";
}

// ------------------------------------------------------------------ faixa de valor (decis de lucro real 90d)
export type ValueBand = "baixo" | "medio" | "alto";
export const VALUE_BANDS: ValueBand[] = ["baixo", "medio", "alto"];
/** Cortes dos decis (9 valores) de uma lista de lucros. */
export function decileCuts(values: number[]): number[] {
  const s = [...values].sort((a, b) => a - b);
  return Array.from({ length: 9 }, (_, i) => quantile(s, (i + 1) / 10));
}
/** Decil 1..10 (1 = pior). Faixas: baixo = D1-D3, medio = D4-D7, alto = D8-D10. */
export function decileOf(v: number, cuts: number[]): number {
  let d = 1;
  for (const c of cuts) if (v > c) d++;
  return d;
}
export const bandOf = (v: number, cuts: number[]): ValueBand => { const d = decileOf(v, cuts); return d <= 3 ? "baixo" : d <= 7 ? "medio" : "alto"; };

export interface SuppressionRule { active: boolean; temperature: string | null; valueBand: string | null; country: string | null; brandId: string | null }
export interface SegmentRef { brandId: string; temperature: string; valueBand: string | null; country: string }
export function ruleMatches(r: SuppressionRule, s: SegmentRef): boolean {
  return r.active && (!r.brandId || r.brandId === s.brandId) && (!r.temperature || r.temperature === s.temperature)
    && (!r.valueBand || r.valueBand === s.valueBand) && (!r.country || r.country.toUpperCase() === s.country.toUpperCase());
}

// ------------------------------------------------------------------ jogo responsavel: SEMPRE antes de qualquer modelo
export interface RgPlayer { self_excluded?: boolean; self_excluded_until?: Date | string | null; rg_level?: number | string | null }
export interface RgContext {
  /** A oferta foi disparada por perda do jogador (ex.: "perdeu hoje -> bonus")? Proibido. */
  lossTrigger?: boolean;
  /** Perda liquida recente do jogador (moeda base) e o limite acima do qual nao se oferece bonus (null = sem limite). */
  recentLoss?: number | null; lossBlockAmount?: number | null;
  /** Bonus ja concedido ao jogador nos ultimos 30 dias + este bonus, contra o teto (null = sem teto). */
  bonus30d?: number | null; offerValue?: number | null; bonusCap30d?: number | null;
}
export type RgBlock = "autoexcluido" | "risco_de_dano" | "gatilho_de_perda" | "teto_de_bonus";
export function responsibleGameFilter(p: RgPlayer, ctx: RgContext = {}): RgBlock | null {
  if (p.self_excluded) return "autoexcluido";
  if (Number(p.rg_level ?? 0) >= 2) return "risco_de_dano";
  if (ctx.lossTrigger) return "gatilho_de_perda";
  if (ctx.lossBlockAmount != null && (ctx.recentLoss ?? 0) >= ctx.lossBlockAmount) return "gatilho_de_perda";
  if (ctx.bonusCap30d != null && (ctx.bonus30d ?? 0) + (ctx.offerValue ?? 0) > ctx.bonusCap30d) return "teto_de_bonus";
  return null;
}

// ------------------------------------------------------------------ rodadas gratis
export const RTP_MIN = 50, RTP_MAX = 99.9;
export interface FreeRoundsInput { rounds: number; valuePerRound: string; rtpPct: string; providerFeePct: string }
/**
 * Custo esperado = rodadas x valor x RTP + rodadas x valor x taxa_provedor (taxa em % sobre o valor apostado; 0 em jogo do criador).
 * Aritmetica decimal exata.
 */
export function freeRoundsCost(i: FreeRoundsInput): { stake: string; expectedPayout: string; providerFee: string; total: string } {
  const stake = Dec.of(String(i.rounds)).mul(i.valuePerRound);
  const payout = stake.mul(Dec.of(i.rtpPct).div("100"));
  const fee = stake.mul(Dec.of(i.providerFeePct).div("100"));
  return { stake: stake.toFixed(2), expectedPayout: payout.toFixed(2), providerFee: fee.toFixed(2), total: payout.add(fee).toFixed(2) };
}
