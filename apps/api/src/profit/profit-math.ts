/**
 * MOTOR 1 — Lucro real: matematica PURA do ledger diario (sem banco, sem relogio, sem float).
 * Tudo em Dec (racional exato com BigInt) do @crm/commission; so o texto final e arredondado.
 *
 * Regras (docs/CONTRATOS-INTERNOS.md, secao "Lucro real"):
 *  - GGR = stake - payout. Royalty = GGR do jogo x royalty_pct do PROVEDOR (linear: GGR negativo gera credito; o fechamento e mensal).
 *    Provedor desconhecido (ou jogo sem by_game) usa o royalty padrao do tenant. Provedor do criador do CAIYUAN tem royalty configuravel (padrao 0).
 *  - Taxa de pagamento = valor x pct + fixo, por metodo e direcao (deposito|saque); metodo "*" e o curinga; sem linha, usa o padrao do tenant.
 *  - Imposto = taxa vigente na data (pais) x base (ggr|stake) do dia. O minimo mensal garantido NAO e rateado nos jogadores:
 *    vira uma linha fixa por casa/pais/mes (complemento = max(0, minimo - imposto do mes)).
 *  - Comissoes = CPA do influenciador no dia do FTD (acordo vigente na data). 提成 da equipe nao entra neste motor (v1).
 *  - net_profit = ggr - bonus - royalty - taxas de pagamento - imposto - comissoes.
 */
import { Dec, type DecIn, type Fx } from "@crm/commission";

/** Fonte única do cálculo da cascata. Custos são informados como valores positivos e
 * descontados uma única vez; cada degrau expõe o saldo resultante para a auditoria. */
export interface NetProfitWaterfallInput {
  ggr: DecIn; bonus?: DecIn; tax?: DecIn; paymentFees?: DecIn; royalty?: DecIn;
  affiliateCommissions?: DecIn; chargebacks?: DecIn; messaging?: DecIn; ai?: DecIn; payroll?: DecIn;
}
export interface NetProfitWaterfallStage { key: string; amount: string; balance: string }
export function netProfitWaterfall(input: NetProfitWaterfallInput) {
  const value = (v: DecIn | undefined) => Dec.of(v ?? 0);
  const ggr = value(input.ggr), bonus = value(input.bonus), tax = value(input.tax), fees = value(input.paymentFees);
  const royalty = value(input.royalty), commissions = value(input.affiliateCommissions), chargebacks = value(input.chargebacks);
  const messaging = value(input.messaging), ai = value(input.ai), payroll = value(input.payroll);
  const ngr = ggr.sub(bonus);
  const stages: NetProfitWaterfallStage[] = [];
  let balance = ggr;
  const add = (key: string, cost: Dec) => { balance = balance.sub(cost); stages.push({ key, amount: cost.neg().toFixed(2), balance: balance.toFixed(2) }); };
  stages.push({ key: "ggr", amount: ggr.toFixed(2), balance: ggr.toFixed(2) });
  add("bonus", bonus);
  stages.push({ key: "ngr", amount: ngr.toFixed(2), balance: ngr.toFixed(2) });
  add("tax", tax); add("payment", fees); add("royalty", royalty); add("commissions", commissions);
  add("chargebacks", chargebacks); add("messaging", messaging); add("ai", ai); add("payroll", payroll);
  stages.push({ key: "net", amount: balance.toFixed(2), balance: balance.toFixed(2) });
  return { ggr, bonusCost: bonus, ngr, tax, paymentFees: fees, royaltyCost: royalty, commissions, chargebacks, messagingCost: messaging, aiCost: ai, payrollCost: payroll, netProfit: balance, stages };
}

export const UNKNOWN_PROVIDER = "_unknown";
export const UNSPECIFIED_GAME = "_unspecified";

export interface ProviderCost { name?: string; royaltyPct: Dec; creator: boolean; prioritized: boolean }
export interface FeeRule { method: string; direction: "deposit" | "withdraw"; pct: Dec; fixed: Dec; currency: string }
export interface TaxRule { country: string; base: "ggr" | "stake"; rate: Dec; validFrom: string; validTo: string | null; monthlyMinimum: Dec; currency: string }

export interface CostConfig {
  baseCurrency: string;
  defaultRoyaltyPct: Dec;
  defaultFee: { pct: Dec; fixed: Dec; currency: string };
  providers: Map<string, ProviderCost>;
  games: Map<string, { provider: string }>;
  fees: FeeRule[];
  taxes: TaxRule[];
}

export const normProvider = (p: string | null | undefined) => (p ?? "").trim().toLowerCase();
export const normMethod = (m: string | null | undefined) => (m ?? "").trim().toLowerCase();

export function providerOf(cfg: CostConfig, gameId: string, provider?: string | null): string {
  return normProvider(provider) || cfg.games.get(gameId)?.provider || UNKNOWN_PROVIDER;
}
export function royaltyPctOf(cfg: CostConfig, provider: string): Dec {
  return cfg.providers.get(provider)?.royaltyPct ?? cfg.defaultRoyaltyPct;
}

/** Linha de pagamento: metodo exato, senao "*", senao o padrao do tenant. */
export function feeFor(cfg: CostConfig, direction: "deposit" | "withdraw", method: string | null | undefined): { pct: Dec; fixed: Dec; currency: string } {
  const m = normMethod(method);
  const hit = cfg.fees.find((f) => f.direction === direction && f.method === m) ?? cfg.fees.find((f) => f.direction === direction && f.method === "*");
  return hit ?? cfg.defaultFee;
}

/** Regra de imposto vigente em `day` para o pais (a de valid_from mais recente dentro da vigencia). */
export function taxRuleFor(cfg: CostConfig, country: string, day: string): TaxRule | null {
  let best: TaxRule | null = null;
  for (const r of cfg.taxes) {
    if (r.country !== country || r.validFrom > day || (r.validTo !== null && r.validTo < day)) continue;
    if (!best || r.validFrom > best.validFrom) best = r;
  }
  return best;
}

export interface ByGameIn { game_id: string; provider?: string | null; stake: string; payout: string; bets_count?: number }
export interface PlayerDayInput {
  date: string; // AAAA-MM-DD
  country: string; // "" = desconhecido (sem imposto)
  betCurrency: string;
  stake: string;
  payout: string;
  byGame: ByGameIn[];
  deposits: { amount: string; currency: string; method: string | null }[];
  withdrawals: { amount: string; currency: string; method: string | null }[];
  bonuses: { amount: string; currency: string }[];
  /** CPA devido no dia do FTD (valor na moeda do acordo). */
  cpa: { amount: string; currency: string }[];
}

export interface GameLine { gameId: string; provider: string; stake: Dec; payout: Dec; ggr: Dec; royalty: Dec; betsCount: number }
export interface PlayerDayResult {
  stake: Dec; payout: Dec; ggr: Dec; bonus: Dec; royalty: Dec; fees: Dec; tax: Dec; commissions: Dec; net: Dec;
  games: GameLine[];
}

export function computePlayerDay(inp: PlayerDayInput, cfg: CostConfig, fx: Fx): PlayerDayResult {
  const base = cfg.baseCurrency;
  const conv = (amount: DecIn, cur: string) => fx.convert(amount, cur, base, inp.date);
  const hasBets = Dec.of(inp.stake).cmp(0) !== 0 || Dec.of(inp.payout).cmp(0) !== 0;
  const stake = hasBets ? conv(inp.stake, inp.betCurrency) : Dec.ZERO;
  const payout = hasBets ? conv(inp.payout, inp.betCurrency) : Dec.ZERO;
  const ggr = stake.sub(payout);

  // jogos: by_game + residual (parte do dia sem detalhamento -> provedor desconhecido)
  const games: GameLine[] = [];
  let gStake = Dec.ZERO, gPayout = Dec.ZERO, gBets = 0;
  for (const g of inp.byGame) {
    const gs = conv(g.stake, inp.betCurrency), gp = conv(g.payout, inp.betCurrency);
    const prov = providerOf(cfg, g.game_id, g.provider);
    const gg = gs.sub(gp);
    games.push({ gameId: g.game_id, provider: prov, stake: gs, payout: gp, ggr: gg, royalty: gg.mul(royaltyPctOf(cfg, prov)).div(100), betsCount: g.bets_count ?? 0 });
    gStake = gStake.add(gs); gPayout = gPayout.add(gp); gBets += g.bets_count ?? 0;
  }
  const rs = stake.sub(gStake), rp = payout.sub(gPayout);
  if (hasBets && (!rs.isZero() || !rp.isZero())) {
    const gg = rs.sub(rp);
    games.push({ gameId: UNSPECIFIED_GAME, provider: UNKNOWN_PROVIDER, stake: rs, payout: rp, ggr: gg, royalty: gg.mul(cfg.defaultRoyaltyPct).div(100), betsCount: 0 });
  }
  void gBets;
  const royalty = games.reduce((a, g) => a.add(g.royalty), Dec.ZERO);

  // pagamentos
  let fees = Dec.ZERO;
  for (const [dir, list] of [["deposit", inp.deposits], ["withdraw", inp.withdrawals]] as const) {
    for (const t of list) {
      const f = feeFor(cfg, dir, t.method);
      fees = fees.add(conv(t.amount, t.currency).mul(f.pct).div(100)).add(conv(f.fixed, f.currency));
    }
  }

  const bonus = inp.bonuses.reduce((a, b) => a.add(conv(b.amount, b.currency)), Dec.ZERO);
  const commissions = inp.cpa.reduce((a, c) => a.add(conv(c.amount, c.currency)), Dec.ZERO);

  // imposto do dia (so a parte proporcional; o minimo mensal e linha fixa a parte)
  const rule = inp.country ? taxRuleFor(cfg, inp.country, inp.date) : null;
  const tax = rule ? (rule.base === "ggr" ? ggr : stake).mul(rule.rate) : Dec.ZERO;

  const net = netProfitWaterfall({ ggr, bonus, royalty, paymentFees: fees, tax, affiliateCommissions: commissions }).netProfit;
  return { stake, payout, ggr, bonus, royalty, fees, tax, commissions, net, games };
}

// ------------------------------------------------------------------ minimo mensal

export const monthOf = (day: string) => day.slice(0, 7);
export function monthBounds(month: string): { first: string; last: string; days: number } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${month}-01`, last: `${month}-${String(days).padStart(2, "0")}`, days };
}

/** Regra de imposto do mes (a vigente no ultimo dia; senao a do primeiro dia) e o complemento do minimo garantido. */
export function monthlyTaxTopup(cfg: CostConfig, country: string, month: string, taxSumBase: Dec, fx: Fx): { topup: Dec; minimumBase: Dec } {
  const b = monthBounds(month);
  const rule = taxRuleFor(cfg, country, b.last) ?? taxRuleFor(cfg, country, b.first);
  if (!rule || rule.monthlyMinimum.isZero()) return { topup: Dec.ZERO, minimumBase: Dec.ZERO };
  const minimumBase = fx.convert(rule.monthlyMinimum, rule.currency, cfg.baseCurrency, b.last);
  const diff = minimumBase.sub(taxSumBase);
  return { topup: diff.gt(0) ? diff : Dec.ZERO, minimumBase };
}

/** Parte do complemento mensal que cai no intervalo [from,to] (proporcional aos dias do mes dentro do intervalo). */
export function prorateMonth(amount: Dec, month: string, from: string, to: string): Dec {
  const b = monthBounds(month);
  const lo = from > b.first ? from : b.first;
  const hi = to < b.last ? to : b.last;
  if (lo > hi) return Dec.ZERO;
  const n = Math.round((Date.parse(`${hi}T00:00:00Z`) - Date.parse(`${lo}T00:00:00Z`)) / 86_400_000) + 1;
  return amount.mul(n).div(b.days);
}

// ------------------------------------------------------------------ cenarios

export type Scenario = "atual" | "sem_royalty" | "migracao_originais";
export interface GameAgg { provider: string; creator: boolean; ggr: Dec; royalty: Dec }
export interface ScenarioResult { scenario: Scenario; pct: number; baselineRoyalty: Dec; royalty: Dec; gain: Dec }

/**
 * Royalty sob um cenario.
 *  - atual: como esta. sem_royalty: royalty 0 em tudo.
 *  - migracao_originais (pct = 0..100): move pct% do stake dos jogos COM royalty (nao-criador) para jogos do criador, mantendo o GGR por
 *    stake desses jogos: o GGR movido (pct% do GGR do jogo) passa a pagar o royalty do criador (`creatorPct`, padrao 0) em vez do anterior.
 *    O ganho e a diferenca de royalty; GGR, bonus, taxas e imposto nao mudam (stake e GGR da casa ficam iguais).
 */
export function scenarioRoyalty(aggs: GameAgg[], scenario: Scenario, pct: number, creatorPct: Dec): ScenarioResult {
  const baseline = aggs.reduce((a, g) => a.add(g.royalty), Dec.ZERO);
  if (scenario === "atual") return { scenario, pct, baselineRoyalty: baseline, royalty: baseline, gain: Dec.ZERO };
  if (scenario === "sem_royalty") return { scenario, pct, baselineRoyalty: baseline, royalty: Dec.ZERO, gain: baseline };
  const p = Dec.of(Math.min(100, Math.max(0, pct))).div(100);
  let royalty = Dec.ZERO;
  for (const g of aggs) {
    if (g.creator || g.royalty.isZero()) royalty = royalty.add(g.royalty);
    else royalty = royalty.add(g.royalty.mul(Dec.ONE.sub(p))).add(g.ggr.mul(p).mul(creatorPct).div(100));
  }
  return { scenario, pct, baselineRoyalty: baseline, royalty, gain: baseline.sub(royalty) };
}

export const money = (d: Dec, places = 2) => d.toFixed(places);
