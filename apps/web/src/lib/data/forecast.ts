"use client";
/** Simulador de lucro antes do disparo, prometido x entregue e Fila de dinheiro. So API real. */
import { qs, req } from "./http";

export interface Band { p10: number; p50: number; p90: number }
export interface ForecastSegment { key: string; audience: number; basis: "historico_similar" | "historico_geral" | "prior"; p10: number; p50: number; p90: number; returners: Band; incrementalReturners: Band }
export interface ForecastOut {
  currency: string; brandId: string; kind: "campaign" | "journey"; automationId: string | null; snapshotId: string | null;
  audience: { total: number; excluded: number; eligible: number; controlPct: number; treated: number; byTemperature: { key: string; eligible: number; treated: number; basis: string }[] };
  history: { minPerArm: number; windowDays: number; similarAutomations: number };
  offer: { bonusId: string | null; type: string | null; costPerPlayer: number | null; costSource: string; rtpAssumed: boolean };
  messages: { cost: number; missing: boolean; channel: string | null; source: string };
  weak: boolean; notes: string[];
  result: {
    audience: number; weak: boolean; coveragePct: number; returners: Band; incrementalReturners: Band; deposits: { count: Band; value: Band };
    bonusCost: Band; messageCost: number; grossIncremental: Band; netIncremental: Band; segments: ForecastSegment[];
  };
}
export interface SimulateInput {
  brandId?: string; kind?: "campaign" | "journey"; automationId?: string; filters?: Record<string, unknown>; controlPct?: number; bonusId?: string | null; channel?: string;
  audienceOverride?: number; bonusCostPerPlayer?: number; messageCost?: number; save?: boolean;
}
export type DeliveryStatus = "aprendendo" | "dentro_da_faixa" | "acima" | "abaixo" | "sem_previsao";
export interface DeliveredItem {
  automationId: string; kind: "campaign" | "journey"; brandId: string; name: string | null; snapshotAt: string; weak: boolean; messageCost: number;
  proofState: string; daysObserved: number; status: DeliveryStatus; delivered: number | null; promised: Band | null; gap: number | null;
  measured: { incremental: number; ciLow: number | null; ciHigh: number | null } | null;
}
export interface MoneySettings {
  licenseCostMonth: number | null; priorReturnPct: number; priorBaselinePct: number; priorMarginPct: number; priorBonusPct: number; priorDepositsPerReturner: number;
  whaleRecoverPct: number; stallLossPct: number; migratePct: number;
}
export type MoneyKind = "parar_bonus_desperdicado" | "pausar_automacao_prejuizo" | "reativar_segmento" | "recarregar_canal" | "priorizar_jogos_sem_royalty" | "levar_automacao_provada" | "contatar_baleia";
export interface MoneyAction {
  key: string; kind: MoneyKind; brandId: string | null; brandName: string | null; args: Record<string, unknown>; summary: string;
  value: { low: number; mid: number; high: number }; confidence: number; score: number; basis: "holdout" | "previsao" | "heuristica"; mode: "execute" | "open";
  open: { route: string; query: Record<string, string> } | null; openedAt: string | null;
}
export interface MoneyQueueSummary { month: string; currency: string; generated: number; provedAutomations: number; licenseCostMonth: number | null; paidTimes: number | null }
export interface MoneyQueue {
  currency: string; generatedAt: string; summary: MoneyQueueSummary; totalExpected: { low: number; mid: number; high: number }; items: MoneyAction[];
  recent: { id: string; key: string; kind: string; mode: "executada" | "aberta"; summary: string; expectedMid: number | null; at: string }[];
}

export const forecastApi = {
  simulate: (b: SimulateInput) => req<ForecastOut>("POST", "/forecast/simulate", b),
  delivered: (q: { brandId?: string; automationId?: string } = {}) => req<{ items: DeliveredItem[] }>("GET", "/forecast/delivered" + qs(q)),
  settings: () => req<MoneySettings>("GET", "/money/settings"),
  putSettings: (b: Partial<MoneySettings>) => req<MoneySettings>("PUT", "/money/settings", b),
  queue: (brandId?: string) => req<MoneyQueue>("GET", "/money-queue" + qs({ brandId })),
  run: (key: string, confirm: boolean) => req<{ ok: boolean; mode: "executada" | "aberta"; result: Record<string, unknown>; open: { route: string; query: Record<string, string> } | null }>("POST", `/money-queue/actions/${encodeURIComponent(key)}/run`, { confirm }),
};
