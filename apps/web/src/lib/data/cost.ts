"use client";
/** Economia de WhatsApp: janelas gratis, modo "somente janelas gratis", robo, custo da campanha e carteira (revenda). So API real (apps/api/src/whatsapp/cost.controller.ts). */
import { req } from "./http";

/** Disparo inteligente (campanhas e reguas). */
export interface SmartOptions {
  prioritizeFreeWindows?: boolean;
  onlyExpectedReturn?: { enabled: boolean; factor?: number };
}

export interface FreeOnlySettings {
  enabled: boolean;
  allowance: number;
  ttlDays: number;
}
export interface WaBotSettings {
  enabled: boolean;
  texts: Record<string, string>;
}
export interface WaEconomySettings {
  freeOnly: FreeOnlySettings;
  bot: WaBotSettings;
}
export interface FreeWindowsReport {
  brandId: string;
  windowDays: number;
  freeOnly: FreeOnlySettings;
  sent: { total: number; free: number; paid: number; byClass: Record<string, number> };
  awaitingWindow: number;
  releasedFromQueue: number;
  expiredWithoutWindow: number;
  allowance: {
    perNumberPerMonth: number;
    numbers: { accountId: string; label: string; phoneNumber: string; used: number; remaining: number; pct: number }[];
  };
}
export interface PlayerWindows {
  accountId: string | null;
  service: { openedAt: string | null; expiresAt: string | null; open: boolean };
  freeEntryPoint: { referralAt: string | null; openedAt: string | null; expiresAt: string | null; open: boolean };
  origin: { ctwaClid: string | null; adId: string | null; adCampaignId: string | null; sourceType: string | null; firstTouchAt: string | null };
}
export interface CampaignCostReport {
  campaignId: string;
  currency: string | null;
  estimatedCost: number | null;
  expectedCost: number;
  actualCost: number;
  actualMessagesPriced: number;
  messages: number;
  freeMessages: number;
  paidMessages: number;
  byClass: Record<string, number>;
  savings: { freeWindows: number; skippedByExpectedReturn: number; total: number };
  skippedByExpectedReturn: number;
  categoryMismatches: number;
  chargedToWalletUsd: number;
}

export interface WalletPricing {
  multiplier: number;
  fixed?: { marketing?: Record<string, number>; utility?: Record<string, number> };
}
export interface Wallet {
  enabled: boolean;
  balanceUsd: number;
  pricing: WalletPricing;
  lowBalanceUsd: number;
  low: boolean;
}
export interface WalletLedgerItem {
  id: string;
  kind: "topup" | "debit" | "refund" | "adjust" | string;
  amountUsd: number;
  balanceAfterUsd: number;
  messageId: string | null;
  campaignId: string | null;
  category: string | null;
  country: string | null;
  costClass: string | null;
  metaCostUsd: number | null;
  note: string | null;
  by: string | null;
  at: string;
}
export type WalletConfigInput = { enabled?: boolean; multiplier?: number; lowBalanceUsd?: number; fixed?: WalletPricing["fixed"] };
export type VendorWallet = Wallet & { ledger: WalletLedgerItem[] };

export const costApi = {
  settings: (brandId: string) => req<WaEconomySettings>("GET", `/brands/${brandId}/wa/free-windows`),
  setFreeOnly: (brandId: string, body: Partial<FreeOnlySettings>) => req<unknown>("PUT", `/brands/${brandId}/wa/free-only`, body),
  setBot: (brandId: string, body: Partial<WaBotSettings>) => req<WaBotSettings>("PUT", `/brands/${brandId}/wa/bot`, body),
  report: (brandId: string, days = 30) => req<FreeWindowsReport>("GET", `/brands/${brandId}/wa/free-windows/report?days=${days}`),
  playerWindows: (playerId: string) => req<PlayerWindows | null>("GET", `/players/${playerId}/wa/windows`),
  campaignCost: (campaignId: string) => req<CampaignCostReport>("GET", `/campaigns/${campaignId}/cost-report`),

  wallet: () => req<Wallet>("GET", "/wa/wallet"),
  ledger: (limit = 50) => req<WalletLedgerItem[]>("GET", `/wa/wallet/ledger?limit=${limit}`),
  topup: (amountUsd: number, note?: string) => req<{ balanceUsd: number }>("POST", "/wa/wallet/topup", { amountUsd, ...(note ? { note } : {}) }),
  configure: (body: WalletConfigInput) => req<Wallet>("PUT", "/wa/wallet/config", body),
  vendorWallet: (tenantId: string) => req<VendorWallet>("GET", `/vendor/wallets/${tenantId}`),
  vendorTopup: (tenantId: string, amountUsd: number, note?: string) => req<{ balanceUsd: number }>("POST", `/vendor/wallets/${tenantId}/topup`, { amountUsd, ...(note ? { note } : {}) }),
  vendorConfigure: (tenantId: string, body: WalletConfigInput) => req<Wallet>("PUT", `/vendor/wallets/${tenantId}/config`, body),
};
