/**
 * Diagnostico gratuito — analise pura (sem banco, sem rede) sobre o export pseudonimizado do operador.
 * Tudo aqui e INDICIO a partir de observacao; a prova de lucro exige grupo de controle (holdout), proposto na "decisao combinada".
 */
import type { Dataset } from "./types.js";

export const DAY = 86_400_000;
const HOUR = 3_600_000;
const r2 = (x: number) => Math.round(x * 100) / 100;
const r1 = (x: number) => Math.round(x * 10) / 10;
const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
export function quantile(a: number[], q: number): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

export interface AnalysisOptions {
  /** % do GGR de jogos com royalty migrado para jogos sem royalty. */
  migratePcts?: number[];
  slaHours?: number;
  pilotDays?: number;
  /** Controle (holdout) da proposta de piloto, em %. */
  holdoutPct?: number;
  /** % do lucro incremental PROVADO cobrado no piloto (proposta editavel). */
  pilotFeePct?: number;
  /** Janela (dias) para ligar bonus a deposito. */
  bonusWindowDays?: number;
}

export interface Diagnosis {
  meta: {
    from: string; to: string; days: number; currency: string; source: string;
    players: number; depositors: number;
    deposits: { count: number; total: number };
    withdrawals: { count: number; paid: number };
    bonus: { count: number; total: number };
    ggr: number | null;
    holdRate: number | null;
    notes: string[];
  };
  revenueAtRisk: {
    players: number; depositsAtRisk30d: number; ggrAtRisk30d: number | null; alreadyLost: number; lostDeposits30d: number; singleDepositPlayers: number;
    whales: { count: number; atRisk30d: number };
    top: { id: string; ticket: number; intervalDays: number; daysSince: number; atRisk30d: number; whale: boolean }[];
  };
  bonus: {
    total: number; count: number; hasData: boolean;
    depositariaIgual: { count: number; amount: number; pct: number };
    semRetorno: { count: number; amount: number; pct: number };
    foraDoRitmo: { count: number; amount: number; pct: number };
    semHistorico: { count: number; amount: number; pct: number };
    byCampaign: { key: string; amount: number; depositariaIgualAmount: number; pct: number }[];
    amount30dIndicio: number;
  };
  losers: null | {
    count: number; pctOfPlayers: number; totalLoss: number; bonusToLosers: number; bonusExceededGgr: number;
    top: { id: string; net: number; ggr: number; bonus: number; royalty: number }[];
    playersAnalyzed: number;
  };
  royalty: null | {
    total: number; total30d: number; nonCreator: number; hasCreator: boolean;
    byProvider: { provider: string; ggr: number; pct: number; royalty: number; creator: boolean }[];
    scenarios: { pct: number; saving: number; saving30d: number }[];
  };
  liquidity: {
    avgDaily: number; p90Daily: number; peakRatio: number;
    pending: { count: number; amount: number; oldestHours: number };
    payTime: { medianHours: number | null; p90Hours: number | null; lateShare: number | null; slaHours: number };
    byMethod: { method: string; share: number; avgDaily: number; p90Daily: number; balance: number | null; coverDaysAvg: number | null; coverDaysP90: number | null; risk: "alto" | "medio" | "baixo" | "sem_saldo" }[];
    flags: string[];
  };
  pilot: {
    days: number; windowDays: number; holdoutPct: number; feePct: number; licenseCostMonth: number | null;
    targets: { atRiskPlayers: number; bonusIndicioAmount30d: number; royaltySaving30d: number | null };
    expected: { low: number; mid: number; high: number };
    feeAtMid: number;
    successCriterion: string;
  };
}

export function analyze(ds: Dataset, o: AnalysisOptions = {}): Diagnosis {
  const notes: string[] = [];
  const confirmed = ds.deposits.filter((d) => d.status === "confirmado");
  // ---------------------------------------------------------------- periodo
  const stamps: number[] = [...ds.deposits.map((d) => d.at.getTime()), ...ds.withdrawals.map((w) => w.requested_at.getTime()), ...ds.bonuses.map((b) => b.at.getTime())];
  for (const b of ds.bets) if (b.date) stamps.push(Date.parse(`${b.date}T00:00:00Z`));
  if (!stamps.length) stamps.push(Date.now());
  const t0 = Math.min(...stamps), t1 = Math.max(...stamps);
  const days = Math.max(1, Math.ceil((t1 - t0) / DAY) + (t1 - t0 < DAY ? 0 : 1));
  const k30 = 30 / days;
  if (days < 21) notes.push("periodo_curto");
  if (days > 120) notes.push("periodo_longo");
  const End = t1;

  // ---------------------------------------------------------------- GGR e custos
  const cost = (type: string, key: string) => ds.costs.find((c) => c.type === type && c.key === key)?.value;
  const costDefault = (type: string) => ds.costs.find((c) => c.type === type && (c.key === "*" || c.key === ""))?.value;
  const creators = new Set(ds.costs.filter((c) => c.type === "creator_provider").map((c) => c.key));
  const royaltyPct = (provider: string) => (creators.has(provider.toLowerCase()) ? 0 : (cost("royalty_pct", provider.toLowerCase()) ?? costDefault("royalty_pct") ?? 0));
  const hasBets = ds.bets.length > 0;
  const ggrTotal = hasBets ? ds.bets.reduce((s, b) => s + (b.stake - b.payout), 0) : null;
  const depTotal = confirmed.reduce((s, d) => s + d.amount, 0);
  const holdRate = ggrTotal !== null && depTotal > 0 ? Math.min(1, Math.max(0, ggrTotal / depTotal)) : null;
  if (!hasBets) notes.push("sem_apostas");
  if (!ds.costs.some((c) => c.type === "royalty_pct")) notes.push("sem_custos_royalty");

  // ---------------------------------------------------------------- depositos por jogador
  const depBy = new Map<string, { at: number; amount: number }[]>();
  for (const d of confirmed) (depBy.get(d.player_id) ?? depBy.set(d.player_id, []).get(d.player_id)!).push({ at: d.at.getTime(), amount: d.amount });
  for (const l of depBy.values()) l.sort((a, b) => a.at - b.at);
  const totals = [...depBy.entries()].map(([id, l]) => ({ id, total: l.reduce((s, x) => s + x.amount, 0) })).sort((a, b) => b.total - a.total);
  const whaleSet = new Set(totals.slice(0, Math.max(1, Math.ceil(totals.length * 0.05))).map((x) => x.id));

  // ---------------------------------------------------------------- 1) receita em risco
  const risk: Diagnosis["revenueAtRisk"]["top"] = [];
  let lostPlayers = 0, lostDeposits30d = 0, single = 0;
  for (const [id, l] of depBy) {
    if (l.length < 2) { single++; continue; }
    const ints = l.slice(1).map((x, i) => (x.at - l[i]!.at) / DAY);
    const interval = Math.max(1, mean(ints));
    const since = (End - l[l.length - 1]!.at) / DAY;
    const ticket = mean(l.map((x) => x.amount));
    // esperado em 30 dias: pelo ritmo, mas nunca acima do que o proprio jogador depositou, em media por 30 dias, no periodo
    const exp30 = Math.min(ticket * (30 / interval), l.reduce((s, x) => s + x.amount, 0) * k30);
    if (since > 90) { lostPlayers++; lostDeposits30d += exp30; continue; }
    const ratio = since / interval;
    const f = Math.min(1, Math.max(0, (ratio - 1) / 2));
    if (f > 0) risk.push({ id, ticket: r2(ticket), intervalDays: r1(interval), daysSince: r1(since), atRisk30d: r2(exp30 * f), whale: whaleSet.has(id) });
  }
  risk.sort((a, b) => b.atRisk30d - a.atRisk30d);
  const atRiskTotal = risk.reduce((s, x) => s + x.atRisk30d, 0);
  const revenueAtRisk: Diagnosis["revenueAtRisk"] = {
    players: risk.length, depositsAtRisk30d: r2(atRiskTotal), ggrAtRisk30d: holdRate === null ? null : r2(atRiskTotal * holdRate), alreadyLost: lostPlayers, lostDeposits30d: r2(lostDeposits30d), singleDepositPlayers: single,
    whales: { count: risk.filter((x) => x.whale).length, atRisk30d: r2(risk.filter((x) => x.whale).reduce((s, x) => s + x.atRisk30d, 0)) }, top: risk.slice(0, 10),
  };

  // ---------------------------------------------------------------- 2) bonus: indicio de quem depositaria igual
  const win = (o.bonusWindowDays ?? 7) * DAY;
  const cls = { depositariaIgual: [0, 0], semRetorno: [0, 0], foraDoRitmo: [0, 0], semHistorico: [0, 0] } as Record<string, [number, number]>;
  const byCamp = new Map<string, { amount: number; same: number }>();
  for (const b of ds.bonuses) {
    const l = depBy.get(b.player_id) ?? [];
    const t = b.at.getTime();
    const prior = l.filter((x) => x.at < t - HOUR && x.at >= t - 30 * DAY);
    const next = l.find((x) => x.at >= t - HOUR && x.at <= t + win);
    let k: keyof typeof cls;
    if (!next) k = "semRetorno";
    else if (prior.length >= 2) {
      const all = l.filter((x) => x.at < t - HOUR);
      const last = all[all.length - 1]!;
      const ints = prior.slice(1).map((x, i) => (x.at - prior[i]!.at) / DAY);
      const avg = Math.max(0.25, mean(ints));
      const gap = (next.at - last.at) / DAY;
      k = gap <= 1.25 * avg ? "depositariaIgual" : "foraDoRitmo";
    } else k = "semHistorico";
    cls[k]![0]++; cls[k]![1] += b.amount;
    const key = b.campaign || b.kind || "-";
    const e = byCamp.get(key) ?? { amount: 0, same: 0 };
    e.amount += b.amount; if (k === "depositariaIgual") e.same += b.amount;
    byCamp.set(key, e);
  }
  const bonusTotal = ds.bonuses.reduce((s, b) => s + b.amount, 0);
  const pc = (x: number) => (bonusTotal > 0 ? r1((x / bonusTotal) * 100) : 0);
  const cell = (k: string) => ({ count: cls[k]![0], amount: r2(cls[k]![1]), pct: pc(cls[k]![1]) });
  const bonus: Diagnosis["bonus"] = {
    total: r2(bonusTotal), count: ds.bonuses.length, hasData: ds.bonuses.length > 0,
    depositariaIgual: cell("depositariaIgual"), semRetorno: cell("semRetorno"), foraDoRitmo: cell("foraDoRitmo"), semHistorico: cell("semHistorico"),
    byCampaign: [...byCamp].map(([key, e]) => ({ key, amount: r2(e.amount), depositariaIgualAmount: r2(e.same), pct: e.amount > 0 ? r1((e.same / e.amount) * 100) : 0 })).sort((a, b) => b.depositariaIgualAmount - a.depositariaIgualAmount).slice(0, 8),
    amount30dIndicio: r2(cls.depositariaIgual![1] * k30),
  };

  // ---------------------------------------------------------------- 3) jogadores que dao prejuizo (lucro real aproximado por jogador)
  let losers: Diagnosis["losers"] = null;
  const withPlayer = ds.bets.filter((b) => b.player_id);
  if (withPlayer.length) {
    const fee = costDefault("payment_fee_pct") ?? 0, tax = costDefault("tax_pct") ?? 0;
    const per = new Map<string, { ggr: number; royalty: number }>();
    for (const b of withPlayer) {
      const g = b.stake - b.payout;
      const e = per.get(b.player_id) ?? { ggr: 0, royalty: 0 };
      e.ggr += g; e.royalty += g * (royaltyPct(b.provider) / 100);
      per.set(b.player_id, e);
    }
    const bonusBy = new Map<string, number>();
    for (const b of ds.bonuses) bonusBy.set(b.player_id, (bonusBy.get(b.player_id) ?? 0) + b.amount);
    const flow = new Map<string, number>();
    for (const d of confirmed) flow.set(d.player_id, (flow.get(d.player_id) ?? 0) + d.amount);
    for (const w of ds.withdrawals) if (w.status === "pago") flow.set(w.player_id, (flow.get(w.player_id) ?? 0) + w.amount);
    const rows = [...per].map(([id, e]) => {
      const bn = bonusBy.get(id) ?? 0;
      const net = e.ggr - bn - e.royalty - (flow.get(id) ?? 0) * (fee / 100) - e.ggr * (tax / 100);
      return { id, net, ggr: e.ggr, bonus: bn, royalty: e.royalty };
    });
    const neg = rows.filter((x) => x.net < 0).sort((a, b) => a.net - b.net);
    losers = {
      count: neg.length, pctOfPlayers: rows.length ? r1((neg.length / rows.length) * 100) : 0, totalLoss: r2(neg.reduce((s, x) => s + x.net, 0)),
      bonusToLosers: r2(neg.reduce((s, x) => s + x.bonus, 0)), bonusExceededGgr: neg.filter((x) => x.bonus > Math.max(0, x.ggr)).length,
      top: neg.slice(0, 10).map((x) => ({ id: x.id, net: r2(x.net), ggr: r2(x.ggr), bonus: r2(x.bonus), royalty: r2(x.royalty) })), playersAnalyzed: rows.length,
    };
  } else if (hasBets) notes.push("apostas_sem_jogador");

  // ---------------------------------------------------------------- 4) royalty e ganho ao migrar para jogos sem royalty
  let royalty: Diagnosis["royalty"] = null;
  if (hasBets && ds.costs.some((c) => c.type === "royalty_pct")) {
    const prov = new Map<string, number>();
    for (const b of ds.bets) prov.set(b.provider.toLowerCase(), (prov.get(b.provider.toLowerCase()) ?? 0) + (b.stake - b.payout));
    const byProvider = [...prov].map(([provider, ggr]) => ({ provider, ggr: r2(ggr), pct: royaltyPct(provider), royalty: r2(ggr * (royaltyPct(provider) / 100)), creator: creators.has(provider) })).sort((a, b) => b.royalty - a.royalty);
    const total = byProvider.reduce((s, p) => s + p.royalty, 0);
    const nonCreator = byProvider.filter((p) => !p.creator).reduce((s, p) => s + p.royalty, 0);
    royalty = {
      total: r2(total), total30d: r2(total * k30), nonCreator: r2(nonCreator), hasCreator: creators.size > 0, byProvider,
      scenarios: (o.migratePcts ?? [10, 25, 50]).map((pct) => ({ pct, saving: r2(nonCreator * (pct / 100)), saving30d: r2(nonCreator * (pct / 100) * k30) })),
    };
  }

  // ---------------------------------------------------------------- 5) liquidez de saque
  const sla = o.slaHours ?? cost("sla_hours", "*") ?? costDefault("sla_hours") ?? 24;
  const perDay = new Map<string, number>(), perMethodDay = new Map<string, Map<string, number>>();
  const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
  const hours: number[] = [];
  let pendingCount = 0, pendingAmount = 0, oldest = 0;
  for (const w of ds.withdrawals) {
    if (w.status === "pago") {
      const t = (w.paid_at ?? w.requested_at).getTime(), k = dayKey(t);
      perDay.set(k, (perDay.get(k) ?? 0) + w.amount);
      const m = w.method || "-";
      const md = perMethodDay.get(m) ?? new Map<string, number>();
      md.set(k, (md.get(k) ?? 0) + w.amount); perMethodDay.set(m, md);
      if (w.paid_at) hours.push((w.paid_at.getTime() - w.requested_at.getTime()) / HOUR);
    } else if (w.status === "solicitado") {
      pendingCount++; pendingAmount += w.amount;
      oldest = Math.max(oldest, (End - w.requested_at.getTime()) / HOUR);
    }
  }
  const series = (m: Map<string, number>) => {
    const out: number[] = [];
    for (let i = 0; i < days; i++) out.push(m.get(dayKey(t0 + i * DAY)) ?? 0);
    return out;
  };
  const daily = series(perDay);
  const avgDaily = mean(daily), p90Daily = quantile(daily, 0.9);
  const totalPaid = daily.reduce((s, x) => s + x, 0);
  const byMethod: Diagnosis["liquidity"]["byMethod"] = [...perMethodDay].map(([method, m]) => {
    const s = series(m), avg = mean(s), p90 = quantile(s, 0.9);
    const bal = cost("channel_balance", method.toLowerCase()) ?? null;
    const coverAvg = bal !== null && avg > 0 ? r1(bal / avg) : null, coverP90 = bal !== null && p90 > 0 ? r1(bal / p90) : null;
    const risk: Diagnosis["liquidity"]["byMethod"][number]["risk"] = bal === null ? "sem_saldo" : coverP90 !== null && coverP90 < 1 ? "alto" : coverAvg !== null && coverAvg < 3 ? "medio" : "baixo";
    return { method, share: totalPaid > 0 ? r1((s.reduce((a, b) => a + b, 0) / totalPaid) * 100) : 0, avgDaily: r2(avg), p90Daily: r2(p90), balance: bal, coverDaysAvg: coverAvg, coverDaysP90: coverP90, risk };
  }).sort((a, b) => b.share - a.share);
  const lateShare = hours.length ? r1((hours.filter((h) => h > sla).length / hours.length) * 100) : null;
  const flags: string[] = [];
  for (const m of byMethod) if (m.risk === "alto") flags.push(`saldo_baixo:${m.method}`); else if (m.risk === "medio") flags.push(`saldo_curto:${m.method}`);
  if (lateShare !== null && lateShare > 10) flags.push("pagamento_lento");
  if (oldest > sla) flags.push("pendente_acima_do_sla");
  if (byMethod[0] && byMethod[0].share > 70 && byMethod.length > 1) flags.push(`concentracao:${byMethod[0].method}`);
  const liquidity: Diagnosis["liquidity"] = {
    avgDaily: r2(avgDaily), p90Daily: r2(p90Daily), peakRatio: avgDaily > 0 ? r1(p90Daily / avgDaily) : 0, pending: { count: pendingCount, amount: r2(pendingAmount), oldestHours: r1(oldest) },
    payTime: { medianHours: hours.length ? r1(quantile(hours, 0.5)) : null, p90Hours: hours.length ? r1(quantile(hours, 0.9)) : null, lateShare, slaHours: sla }, byMethod, flags,
  };

  // ---------------------------------------------------------------- 6) decisao combinada (proposta de piloto pago com holdout)
  const roy30 = royalty ? (royalty.scenarios.find((s) => s.pct === 10)?.saving30d ?? 0) : 0;
  const base = revenueAtRisk.ggrAtRisk30d ?? revenueAtRisk.depositsAtRisk30d * 0.05;
  // faixa conservadora (hipotese, nao promessa): recupera 3% / 6% / 10% do risco, economiza 20% / 40% / 60% do bonus com indicio e migra 0% / 50% / 100% do cenario de 10% de royalty
  const range = (rec: number, sav: number, roy: number) => r2(base * rec + bonus.amount30dIndicio * sav + roy30 * roy);
  const expected = { low: range(0.03, 0.2, 0), mid: range(0.06, 0.4, 0.5), high: range(0.1, 0.6, 1) };
  const feePct = o.pilotFeePct ?? 15;
  const pilot: Diagnosis["pilot"] = {
    days: o.pilotDays ?? 30, windowDays: 7, holdoutPct: o.holdoutPct ?? 10, feePct, licenseCostMonth: cost("license_cost_month", "*") ?? costDefault("license_cost_month") ?? null,
    targets: { atRiskPlayers: revenueAtRisk.players, bonusIndicioAmount30d: bonus.amount30dIndicio, royaltySaving30d: royalty ? roy30 : null },
    expected, feeAtMid: r2(Math.max(0, expected.mid) * (feePct / 100)),
    successCriterion: "lucro real incremental liquido > 0, com intervalo de confianca sequencial (alfa 5%), medido por holdout",
  };

  return {
    meta: {
      from: new Date(t0).toISOString().slice(0, 10), to: new Date(t1).toISOString().slice(0, 10), days, currency: ds.currency, source: ds.source,
      players: Math.max(ds.players.length, new Set([...depBy.keys()]).size), depositors: depBy.size,
      deposits: { count: confirmed.length, total: r2(depTotal) }, withdrawals: { count: ds.withdrawals.length, paid: r2(totalPaid) }, bonus: { count: ds.bonuses.length, total: r2(bonusTotal) },
      ggr: ggrTotal === null ? null : r2(ggrTotal), holdRate: holdRate === null ? null : r2(holdRate * 100), notes,
    },
    revenueAtRisk, bonus, losers, royalty, liquidity, pilot,
  };
}
