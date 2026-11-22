/**
 * Gabarito: o que o CRM DEVE mostrar depois de receber todos os eventos gerados.
 * Usado pelo A2 (QA) e pelo scripts/e2e.sh para comparar com /board e /dashboard/summary.
 */
import { computeTemperature, nextTemperatureChangeAt, DEFAULT_TEMPERATURE_RULES, TEMPERATURES, type Temperature, type TemperatureRules } from "@crm/shared";
import type { SimResult } from "./generator.js";
import { DAY, HOUR } from "./time.js";

export interface ExpectedPlayer {
  playerId: string;
  profile: string;
  refId: string | null;
  depositCount: number;
  firstDepositAt: string | null;
  lastDepositAt: string | null;
  deposits7d: number;
  totalDeposited: string;
  temperature: Temperature;
  /** Perto de uma fronteira de temperatura (±2h): tolerar diferenca de coluna na comparacao. */
  borderline: boolean;
  selfExcluded: boolean;
  pendingUnpaid: number;
}

export interface ExpectedSummary {
  generatedAt: string;
  asOf: string;
  currency: string;
  timezone: string;
  rules: TemperatureRules;
  totals: {
    players: number;
    registrations: number;
    ftd: number;
    secondDepositors: number;
    secondDepositRate: number | null;
    deposits: number;
    depositedSum: string;
    withdrawalsPaid: number;
    pendingUnpaidTransactions: number;
    selfExcluded: number;
    events: number;
    eventsByType: Record<string, number>;
  };
  byTemperature: Record<Temperature, number>;
  byTemperatureStrict: Record<Temperature, number>;
  byInfluencer: Record<string, { registrations: number; ftd: number; depositedSum: string; fraudulent: boolean }>;
  players: ExpectedPlayer[];
}

/** Soma decimais como inteiros de 1e-8 para nao perder precisao. */
function addDec(a: bigint, s: string): bigint {
  const neg = s.startsWith("-");
  const [i, f = ""] = (neg ? s.slice(1) : s).split(".");
  const v = BigInt(i!) * 100000000n + BigInt((f + "00000000").slice(0, 8));
  return neg ? a - v : a + v;
}
function decToStr(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const i = abs / 100000000n;
  const f = (abs % 100000000n).toString().padStart(8, "0").slice(0, 2);
  return `${neg ? "-" : ""}${i}.${f}`;
}

export function buildExpected(sim: SimResult, asOf: Date = new Date(sim.options.end), rules: TemperatureRules = DEFAULT_TEMPERATURE_RULES): ExpectedSummary {
  const now = asOf.getTime();
  const eventsByType: Record<string, number> = {};
  const deposits = new Map<string, { t: number; amount: string }[]>();
  const started = new Map<string, string>(); // tx -> player
  const resolved = new Set<string>();
  let withdrawalsPaid = 0;

  for (const e of sim.events) {
    if (e._t > now) continue;
    eventsByType[e.type] = (eventsByType[e.type] ?? 0) + 1;
    if (e.type === "deposito") {
      const list = deposits.get(e.player_id) ?? [];
      list.push({ t: e._t, amount: String(e.amount) });
      deposits.set(e.player_id, list);
      resolved.add(String(e.transaction_id));
    } else if (e.type === "deposito_iniciado") {
      started.set(String(e.transaction_id), e.player_id);
    } else if (e.type === "deposito_falhou") {
      resolved.add(String(e.transaction_id));
    } else if (e.type === "saque_pago") {
      withdrawalsPaid++;
    }
  }

  const pendingByPlayer = new Map<string, number>();
  let pendingTotal = 0;
  for (const [tx, pid] of started) {
    if (!resolved.has(tx)) {
      pendingTotal++;
      pendingByPlayer.set(pid, (pendingByPlayer.get(pid) ?? 0) + 1);
    }
  }

  const byTemperature = Object.fromEntries(TEMPERATURES.map((t) => [t, 0])) as Record<Temperature, number>;
  const byTemperatureStrict = { ...byTemperature };
  const infMeta = new Map(sim.influencers.map((i) => [i.refId, i]));
  const byInfluencer: ExpectedSummary["byInfluencer"] = {};
  for (const i of sim.influencers) byInfluencer[i.refId] = { registrations: 0, ftd: 0, depositedSum: "0.00", fraudulent: i.fraudulent };
  const infSums = new Map<string, bigint>();

  let ftd = 0;
  let second = 0;
  let registrations = 0;
  let selfExcluded = 0;
  let depositsTotal = 0;
  let sumAll = 0n;
  const players: ExpectedPlayer[] = [];

  for (const p of sim.players) {
    if (p.registeredAt > now) continue;
    registrations++;
    const list = (deposits.get(p.playerId) ?? []).sort((a, b) => a.t - b.t);
    const depositCount = list.length;
    let sum = 0n;
    for (const d of list) sum = addDec(sum, d.amount);
    sumAll += sum;
    depositsTotal += depositCount;
    if (depositCount >= 1) ftd++;
    if (depositCount >= 2) second++;
    const last = list.length ? list[list.length - 1]!.t : null;
    const deposits7d = list.filter((d) => d.t > now - 7 * DAY).length;
    const input = { now: asOf, depositCount, lastDepositAt: last === null ? null : new Date(last), deposits7d };
    const temperature = computeTemperature(input, rules);
    const nextChange = nextTemperatureChangeAt(input, rules);
    // Tambem e "fronteira" se o jogador acabou de entrar (a API pode processar um pouco depois).
    const borderline = (nextChange !== null && nextChange.getTime() - now < 2 * HOUR) || (last !== null && now - last < 5 * 60_000);
    byTemperature[temperature]++;
    if (!borderline) byTemperatureStrict[temperature]++;
    const isSelfExcluded = p.selfExcludedAt !== null && p.selfExcludedAt <= now;
    if (isSelfExcluded) selfExcluded++;

    if (p.refId && byInfluencer[p.refId]) {
      byInfluencer[p.refId]!.registrations++;
      if (depositCount >= 1) byInfluencer[p.refId]!.ftd++;
      infSums.set(p.refId, (infSums.get(p.refId) ?? 0n) + sum);
    }

    players.push({
      playerId: p.playerId,
      profile: p.profile,
      refId: p.refId,
      depositCount,
      firstDepositAt: list.length ? new Date(list[0]!.t).toISOString() : null,
      lastDepositAt: last === null ? null : new Date(last).toISOString(),
      deposits7d,
      totalDeposited: decToStr(sum),
      temperature,
      borderline,
      selfExcluded: isSelfExcluded,
      pendingUnpaid: pendingByPlayer.get(p.playerId) ?? 0,
    });
  }
  for (const [ref, s] of infSums) if (byInfluencer[ref]) byInfluencer[ref]!.depositedSum = decToStr(s);
  void infMeta;

  return {
    generatedAt: new Date().toISOString(),
    asOf: asOf.toISOString(),
    currency: sim.options.currency,
    timezone: sim.options.timezone,
    rules,
    totals: {
      players: sim.players.length,
      registrations,
      ftd,
      secondDepositors: second,
      secondDepositRate: ftd ? Number((second / ftd).toFixed(4)) : null,
      deposits: depositsTotal,
      depositedSum: decToStr(sumAll),
      withdrawalsPaid,
      pendingUnpaidTransactions: pendingTotal,
      selfExcluded,
      events: Object.values(eventsByType).reduce((a, b) => a + b, 0),
      eventsByType,
    },
    byTemperature,
    byTemperatureStrict,
    byInfluencer,
    players,
  };
}
