"use client";
/** Lucro por jogo, recomendacao de jogos e "levar para outras casas" (copia de automacao provada). So API real. */
import { qs, req } from "./http";

export interface GameRow {
  gameId: string; gameName: string | null; rtp: string | null; category: string | null; provider: string; providerName: string; royaltyPct: string;
  creatorStudio: boolean; stake: string; ggr: string; royaltyCost: string; realProfit: string; betsCount: number;
}
export interface ProviderRow { provider: string; providerName: string; creatorStudio: boolean; royaltyPct: string; stake: string; ggr: string; royaltyCost: string; realProfit: string; games: number }
export interface BrandPolicy { brandId: string; name?: string; prioritizeNoRoyalty: boolean; rtpTolerancePp: number; bonusCap: number | null }
export interface GamesOverview { currency: string; from: string; to: string; games: GameRow[]; providers: ProviderRow[]; policies: (BrandPolicy & { name: string })[]; scenarioHref: string }

export interface CopyBonus { sourceBonusId: string; name: string; fromAmount: string | null; fromCurrency: string | null; toAmount: string | null; toCurrency: string; rate: string | null; cap: string | null; capped: boolean; flags: string[] }
export interface CopyTarget {
  brandId: string; brandName?: string; country?: string | null; ok: boolean; error?: string; blockers?: string[]; flags?: string[]; copyId?: string;
  language?: { mode: "ia" | "revisao" | "mantido"; from: string; to: string; texts: number }[];
  bonuses?: CopyBonus[]; currency?: { from: string; to: string; rate: string | null };
  localRules?: { quietHours: { start: number; end: number }; timezone: string; enabledChannels: string[]; bonusCap: number | null };
  translator?: "ia" | "revisao";
}
export interface CopyLink {
  id: string; originId: string; originName: string | null; originBrandId: string; originBrandName: string | null; kind: "journey" | "campaign";
  copyId: string; copyName: string | null; copyBrandId: string; copyBrandName: string | null; status: string; proofState: string;
  nTreated: number; nControl: number; daysObserved: number; reviewFlags: string[]; createdAt: string;
}

export const gamesApi = {
  overview: (q: { brandId?: string; country?: string; from?: string; to?: string }) => req<GamesOverview>("GET", "/games/overview" + qs(q)),
  putPolicy: (brandId: string, b: Partial<Omit<BrandPolicy, "brandId">>) => req<BrandPolicy>("PUT", `/games/policy/${brandId}`, b),
  copyPreview: (id: string, brandIds: string[]) => req<{ origin: { id: string; name: string }; targets: CopyTarget[] }>("POST", `/uplift/automations/${id}/copy/preview`, { brandIds }),
  copy: (id: string, brandIds: string[]) => req<{ results: CopyTarget[] }>("POST", `/uplift/automations/${id}/copy`, { brandIds }),
  copies: () => req<{ items: CopyLink[] }>("GET", "/uplift/copies"),
};
