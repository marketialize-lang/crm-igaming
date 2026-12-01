"use client";
/** Motores 2 e 3: prova de lucro (holdout), piloto automatico, bonus desperdicado e rodadas gratis. So API real; valores monetarios chegam como numero/string decimal. */
import { qs, req } from "./http";

export type ProofState = "aprendendo" | "provado_lucro" | "sem_prova" | "prejuizo_provado";
export type SegmentClass = "persuadivel" | "compraria_igual" | "nao_responde" | "reage_mal" | "sem_dados";
export interface UpliftSettings {
  globalHoldoutPct: number; defaultControlPct: number; minControlPct: number; autoPause: boolean; monthlyBudget: number | null; minReturn: number;
  explorationPct: number; variantCapPct: number; windowDays: number; minDays: number; minPlayersArm: number; segMinPlayers: number; winsorPct: number;
  alpha: number; bonusCap30d: number | null; lossBlockAmount: number | null; creatorPriority: boolean; budgetBlocked: boolean; budgetSpent: number;
}
export interface Variant { id: string; bonusId: string; name: string; weight: number; capPct: number | null; active: boolean }
export interface ProofItem {
  automationId: string; kind: "journey" | "campaign"; brandId: string; name: string; status: string; state: ProofState; nTreated: number; nControl: number;
  diff: number | null; ciLow: number | null; ciHigh: number | null; incrementalTotal: number; bonusCost: number; roi: number | null; daysObserved: number;
  belowMinReturn: boolean; autoPause: boolean; autoPauseOverride: boolean | null; pausedByAutopilot: boolean; controlPct: number; effectiveControlPct: number;
  history: { day: string; diff: number; lo: number | null; hi: number | null }[]; variants: Variant[];
  /** T29: margem incremental (lucro incremental − chargebacks incrementais − canal pago), intervalo e custos que faltam cadastrar. */
  margin?: { currency: string | null; windowDays: number; incrementalProfit: number; chargebacks: number; channelCost: number;
    channelCostOtherCurrency: { amount: number; currencies: string[] } | null; margin: number; low: number | null; high: number | null; missing: string[] };
}
export interface WasteItem {
  key: string; brandId: string; temperature: string; valueBand: string; country: string; nTreated: number; nControl: number; bonusCost: string; klass: SegmentClass;
  incremental: string | null; incrementalLow: string | null; incrementalHigh: string | null; wasted: string; alreadySuppressed: boolean;
}
export interface WasteReport { windowDays: number; minPlayers: number; totals: { bonusCost: string; wastedBuyAnyway: string; noResponse: string; reactsBadly: string; persuadable: string; insufficient: string }; items: WasteItem[] }
export interface UpliftRule { id: string; brandId: string | null; temperature: string | null; valueBand: string | null; country: string | null; source: string; klass: string | null; active: boolean }
export interface AutopilotLog { id: number; kind: string; actor: string; summary: string; at: string; undoable: boolean; undoneAt: string | null }
export interface FrGame { gameId: string; name: string | null; provider: string; rtp: string | null; rtpAssumed: boolean; providerFeePct: string; creator: boolean; suggested: boolean }
export interface FrCost { gameId: string; name: string | null; creator: boolean; rtp: string; providerFeePct: string; stake: string; expectedPayout: string; providerFee: string; total: string }
export interface FrCompare { selected: FrCost; comparisons: { other: FrCost; saving: string; creatorIsCheaper: boolean }[] }

export const upliftApi = {
  settings: () => req<UpliftSettings>("GET", "/uplift/settings"),
  putSettings: (b: Partial<UpliftSettings>) => req<UpliftSettings>("PUT", "/uplift/settings", b),
  proof: (brandId?: string) => req<{ currency: string | null; settings: UpliftSettings; items: ProofItem[] }>("GET", "/uplift/proof" + qs({ brandId })),
  run: () => req<{ ran: boolean }>("POST", "/uplift/run"),
  controls: (id: string, b: { controlPct?: number | null; autoPause?: boolean | null }) => req("PUT", `/uplift/automations/${id}/controls`, b),
  reallocate: (campaignId: string) => req<Variant[]>("POST", `/uplift/variants/${campaignId}/reallocate`),
  waste: (brandId?: string) => req<WasteReport>("GET", "/uplift/waste" + qs({ brandId })),
  suppress: (segments?: string[]) => req<{ created: number }>("POST", "/uplift/waste/suppress", { segments }),
  rules: () => req<UpliftRule[]>("GET", "/uplift/rules"),
  patchRule: (id: string, b: { active: boolean }) => req<UpliftRule>("PATCH", `/uplift/rules/${id}`, b),
  log: () => req<AutopilotLog[]>("GET", "/uplift/log"),
  undo: (id: number) => req("POST", `/uplift/log/${id}/undo`),
  frGames: () => req<{ creatorPriority: boolean; items: FrGame[] }>("GET", "/free-rounds/games"),
  frCompare: (q: { rounds: number; valuePerRound: string; gameId: string }) => req<FrCompare>("GET", "/free-rounds/compare" + qs(q)),
};
