"use client";
/** BM de disparo (WABA do proprio dono): conectar, painel, modelos, precos e campanhas. So API real (rotas em apps/api/src/whatsapp/bm.controller.ts). */
import { req } from "./http";
import type { MultiChannelFields } from "./channels";
import type { LangText } from "./types";

export type BmStatus = "connecting" | "connected" | "error";
export type BmQuality = "GREEN" | "YELLOW" | "RED" | "UNKNOWN";
export type BmCategory = "MARKETING" | "UTILITY";
export type BmLanguage = "pt_BR" | "en" | "zh_CN" | "es";
export type BmTemplateStatus = "pending" | "approved" | "rejected" | "paused" | "disabled";
export type BmRates = Record<string, number>;
export interface BmPricing {
  isDefault?: boolean;
  currency?: string;
  rates?: { marketing?: BmRates; utility?: BmRates };
}

export interface Bm {
  id: string;
  brandId: string;
  name: string;
  wabaId: string;
  apiVersion: string;
  simulated: boolean;
  status: BmStatus;
  lastError: string | null;
  lastSyncedAt: string | null;
  /** O token nunca volta da API: so este indicador. */
  hasAccessToken: boolean;
  pricing: BmPricing;
  /** Preenchido quando a tabela e a padrao da Meta (conferir a oficial). */
  pricingNotice?: string | null;
  createdAt: string;
  numbers?: number;
  templates?: number;
}
export interface BmConnectInput {
  name: string;
  wabaId: string;
  accessToken?: string;
  simulated?: boolean;
}
export interface BmNumber {
  accountId: string;
  label: string;
  phoneNumber: string;
  enabled: boolean;
  status: string;
  quality: BmQuality | string;
  messagingTier: string | null;
  tierLimit: number;
  dailyLimit: number;
  effectiveLimit: number;
  sentToday: number;
  remaining: number;
  healthy: boolean;
  lastError: string | null;
}
export interface BmTemplate {
  id: string;
  bmId: string;
  name: string;
  language: BmLanguage;
  category: BmCategory;
  status: BmTemplateStatus;
  reason: string | null;
  variables: string[];
  metaTemplateId: string | null;
  origin: string;
  submittedAt: string | null;
  statusAt: string | null;
  createdAt: string;
  aiMediaId?: string | null;
}
export interface BmTemplateInput {
  name: string;
  language: BmLanguage;
  category: BmCategory;
  body: string;
  examples?: Record<string, string>;
  aiMediaId?: string;
}
export interface BmAlert {
  level: "critical" | "warning" | "info";
  code: string;
  message: string;
  accountId?: string;
  templateId?: string;
  campaignId?: string;
}
export interface BmProgress {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  expired: number;
  queued: number;
  suppressed: number;
  sentPct: number;
  etaMinutes: number | null;
  etaAt: string | null;
  etaReason: string | null;
}
export interface BmDashboard {
  bm: Bm;
  numbers: BmNumber[];
  totals: { numbers: number; healthy: number; capacityToday: number; sentToday: number; remainingToday: number };
  templates: { pending: number; approved: number; rejected: number; paused: number; disabled: number; items: BmTemplate[] };
  campaigns: { id: string; name: string; status: string; pauseReason: string | null; pausedAt: string | null; numbers: number; progress?: BmProgress }[];
  alerts: BmAlert[];
  generatedAt: string;
}
export interface BmCampaignInput {
  brandId: string;
  name: string;
  filters: { temperature?: string[]; source?: string };
  bonusId?: string | null;
  linkUrl?: string | null;
  multi?: MultiChannelFields & { channelBody?: LangText };
  controlPct: number;
  scheduledFor?: string | null;
  smart?: { prioritizeFreeWindows?: boolean; onlyExpectedReturn?: { enabled: boolean; factor?: number } };
  bm: { bmId: string; accountIds: string[]; templateId: string; maxPerSecond: number };
}
/** Campanha de BM como a API devolve (estados em portugues). */
export interface BmCampaign {
  id: string;
  brandId: string;
  name: string;
  status: string;
  bm: { bmId: string; accountIds: string[]; templateId: string; maxPerSecond: number } | null;
  pauseReason: string | null;
  pausedAt: string | null;
  estimate: BmEstimate | null;
  estimatedAt: string | null;
}
export interface BmEstimate {
  category: "marketing" | "utility";
  currency: string | null;
  audience: number;
  control: number;
  test: number;
  billable: number;
  byCountry: { country: string; recipients: number; rate: number | null; cost: number | null }[];
  total: number;
  missingRates: string[];
  capacity: { healthyNumbers: number; availableToday: number; perDay: number; maxPerSecond: number; daysNeeded: number | null; minutesAtCeiling: number };
  generatedAt: string;
}

export const bmApi = {
  list: (brandId: string) => req<Bm[]>("GET", `/brands/${brandId}/wa/bms`),
  connect: (brandId: string, input: BmConnectInput) => req<Bm>("POST", `/brands/${brandId}/wa/bms`, input),
  remove: (id: string) => req<void>("DELETE", `/wa/bms/${id}`),
  sync: (id: string) => req<{ ok: boolean }>("POST", `/wa/bms/${id}/sync`),
  dashboard: (id: string) => req<BmDashboard>("GET", `/wa/bms/${id}/dashboard`),
  setPricing: (id: string, pricing: { currency: string; rates: { marketing?: BmRates; utility?: BmRates } }) => req<Bm>("PUT", `/wa/bms/${id}/pricing`, pricing),
  templates: (id: string) => req<BmTemplate[]>("GET", `/wa/bms/${id}/templates`),
  createTemplate: (id: string, input: BmTemplateInput) => req<BmTemplate>("POST", `/wa/bms/${id}/templates`, input),
  syncTemplates: (id: string) => req<{ ok: boolean }>("POST", `/wa/bms/${id}/templates/sync`),
  createCampaign: (input: BmCampaignInput) => {
    const { brandId, multi, ...rest } = input;
    return req<BmCampaign>("POST", `/brands/${brandId}/campaigns`, { ...rest, message: { bonusId: input.bonusId ?? null, linkUrl: input.linkUrl ?? null, ...(multi ?? {}) } });
  },
  update: (id: string, patch: Omit<BmCampaignInput, "brandId" | "scheduledFor">) =>
    req<BmCampaign>("PATCH", `/campaigns/${id}`, { name: patch.name, filters: patch.filters, message: { bonusId: patch.bonusId ?? null, linkUrl: patch.linkUrl ?? null, ...(patch.multi ?? {}) }, bm: patch.bm, controlPct: patch.controlPct, ...(patch.smart ? { smart: patch.smart } : {}) }),
  estimate: (id: string) => req<BmEstimate & { campaign: BmCampaign }>("POST", `/campaigns/${id}/estimate`),
  send: (id: string) => req<BmCampaign>("POST", `/campaigns/${id}/send`),
  pause: (id: string) => req<BmCampaign>("POST", `/campaigns/${id}/pause`),
  resume: (id: string) => req<BmCampaign>("POST", `/campaigns/${id}/resume`, {}),
  /** Campanhas da casa, so as de BM (com status em portugues e motivo de pausa). */
  campaigns: async (brandId: string) => (await req<BmCampaign[]>("GET", `/brands/${brandId}/campaigns`)).filter((c) => c.bm),
};
