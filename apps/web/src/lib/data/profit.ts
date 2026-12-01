"use client";
/** Motor 1 — Lucro real: GGR -> bonus -> royalty -> pagamento -> imposto -> comissoes -> lucro real. So API real; valores monetarios chegam como string decimal. */
import { qs, req } from "./http";

export type ProfitScenario = "atual" | "sem_royalty" | "migracao_originais";
export interface ProfitTotals {
  stake: string; payout: string; ggr: string; bonusCost: string; ngr: string; royaltyCost: string; paymentFees: string;
  tax: string; taxMinimumTopup: string; commissions: string; chargebacks: string; messagingCost: string; aiCost: string; payrollCost: string; netProfit: string;
}
export interface ProfitGroup extends ProfitTotals { baselineNetProfit: string; country?: string; brandId?: string; brandName?: string }
export interface ProfitSummary {
  currency: string; from: string; to: string; scenario: ProfitScenario; pct: number;
  hasCreatorStudio: boolean; creatorRoyaltyPct: string;
  totals: ProfitTotals;
  baseline: { royaltyCost: string; netProfit: string };
  gain: string; gainPerMonth: string;
  cascade: { key: "ggr" | "bonus" | "ngr" | "royalty" | "payment" | "tax" | "commissions" | "chargebacks" | "messaging" | "ai" | "payroll" | "net"; value: string }[];
  comparison: { from: string; to: string; totals: ProfitTotals } | null;
  targetNetProfit: string | null;
  costAlerts: { key: "bonus" | "tax" | "payment" | "royalty" | "commissions" | "chargebacks" | "messaging" | "ai" | "payroll"; currentRatio: string; previousRatio: string; increasePct: string }[];
  byCountry: (ProfitGroup & { country: string })[];
  byBrand: (ProfitGroup & { brandId: string; brandName: string })[];
  daily: { date: string; ggr: string; netProfit: string }[];
}
export interface ProfitPlayer {
  playerId: string; brandId: string; brandName: string; externalId: string; name: string | null; country: string | null; phoneMasked: string | null;
  tags: string[]; semBonus: boolean; stake: string; ggr: string; bonusCost: string; royaltyCost: string; paymentFees: string; tax: string; commissions: string; netProfit: string;
}
export interface ProfitPlayers { currency: string; from: string; to: string; page: number; pageSize: number; total: number; items: ProfitPlayer[] }
export interface ProfitGame {
  gameId: string; gameName: string | null; rtp: string | null; provider: string; providerId: string | null; providerName: string; royaltyPct: string;
  creatorStudio: boolean; prioritized: boolean; knownProvider: boolean; stake: string; payout: string; ggr: string; royaltyCost: string; net: string; betsCount: number;
}
export interface CostProvider { id: string; provider: string; name: string; royaltyPct: string; isCreatorStudio: boolean; prioritized: boolean }
export interface CostGame { id: string; gameId: string; provider: string; name: string | null; rtp: string | null; fsProviderFeePct?: string }
export interface CostFee { id: string; method: string; direction: "deposit" | "withdraw"; pct: string; fixed: string; currency: string }
export interface CostTax { id: string; country: string; base: "ggr" | "stake"; rate: string; validFrom: string; validTo: string | null; monthlyMinimum: string; currency: string }
export interface CostTables {
  settings: { defaultRoyaltyPct: string; defaultPaymentPct: string; defaultPaymentFixed: string };
  providers: CostProvider[]; games: CostGame[]; paymentFees: CostFee[]; taxes: CostTax[];
}
export type ProfitFilter = { brandId?: string; country?: string; from: string; to: string };
export type WaterfallStage = ProfitSummary["cascade"][number]["key"];
export interface WaterfallEntries { stage: WaterfallStage; from: string; to: string; query: string; items: { id: string; date: string; brandId: string; description: string; amount: string; origin: Record<string, unknown> }[] }
export interface ProfitReportPreferences { frequencies: ("daily" | "weekly" | "monthly")[]; channels: ("telegram" | "whatsapp" | "email")[]; locale: "pt-BR" | "en" | "zh-CN" | "es" | null; hour: number; enabled: boolean; availableChannels: string[] }

export const profitApi = {
  summary: (f: ProfitFilter & { scenario?: ProfitScenario; pct?: number }) => req<ProfitSummary>("GET", "/profit/summary" + qs({ ...f, pct: f.scenario === "migracao_originais" ? f.pct : undefined })),
  waterfallEntries: (f: ProfitFilter & { stage: WaterfallStage }) => req<WaterfallEntries>("GET", "/profit/waterfall/entries" + qs(f)),
  reportPreferences: () => req<ProfitReportPreferences>("GET", "/profit/reports/preferences"),
  saveReportPreferences: (b: Omit<ProfitReportPreferences, "availableChannels">) => req<ProfitReportPreferences>("PUT", "/profit/reports/preferences", b),
  players: (f: ProfitFilter & { order: "worst" | "best"; page?: number; pageSize?: number; lossOnly?: boolean }) =>
    req<ProfitPlayers>("GET", "/profit/players" + qs({ ...f, lossOnly: f.lossOnly ? "1" : undefined })),
  games: (f: ProfitFilter) => req<{ currency: string; items: ProfitGame[] }>("GET", "/profit/games" + qs(f)),
  recalc: (b: { brandId?: string; from?: string; to?: string }) => req<{ mode: "inline" | "queued" }>("POST", "/profit/recalc", b),
  tag: (playerIds: string[]) => req<{ tagged: number; requested: number; alreadyHadTag: number }>("POST", "/profit/players/tag", { playerIds, tag: "sem_bonus" }),
  costs: () => req<CostTables>("GET", "/profit/costs"),
  putSettings: (b: Partial<CostTables["settings"]>) => req<CostTables>("PUT", "/profit/costs/settings", b),
  upsert: (res: "providers" | "games" | "payment-fees" | "taxes", b: Record<string, unknown>) => req<{ id: string }>("POST", `/profit/costs/${res}`, b),
  patchProvider: (id: string, b: Partial<{ prioritized: boolean; royaltyPct: string; isCreatorStudio: boolean; name: string }>) => req("PATCH", `/profit/costs/providers/${id}`, b),
  remove: (res: "providers" | "games" | "payment-fees" | "taxes", id: string) => req("DELETE", `/profit/costs/${res}/${id}`),
};
