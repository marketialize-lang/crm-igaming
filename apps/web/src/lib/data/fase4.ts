"use client";
/** Fase 4 — camada de dinheiro: fila do dia, dinheiro, relatorio diario e comissao da equipe. So API real (formato em apps/api/README.md). */
import type { Locale, Temperature } from "@crm/shared/browser";
import { qs, req } from "./http";

export type QueueOutcome = "contatado" | "sem_resposta" | "nao_quis" | "depositou" | "nao_contatar_hoje";
export interface QueueItem {
  id: string;
  status: "aberto" | QueueOutcome;
  isNew: boolean;
  player: {
    id: string; name: string | null; externalId: string; phoneMasked: string | null; temperature: Temperature; riskScore: number | null;
    registeredAt: string | null; firstDepositAt: string | null; lastDepositAt: string | null; daysSinceLastDeposit: number | null;
  };
  reason: { code: string; args: Record<string, unknown> };
  valueAtStakeBase: string;
  predicted90Base: string;
  offerAllowed: boolean;
  actions: string[];
}
export interface QueueSection {
  section: number;
  key: string;
  count: number;
  open: number;
  items: QueueItem[];
}
export interface DailyQueue {
  day: string;
  userId: string;
  total: number;
  treated: number;
  treatedPct: number | null;
  sections: QueueSection[];
}

export type NextBestActionKind = "message" | "offer" | "vip_call" | "none";
export type NextBestActionReason = "self_excluded" | "at_risk" | "negative_incremental" | "no_proof" | "positive_proof" | "no_consent";
export interface NextBestActionRecommendation {
  action: NextBestActionKind;
  expectedIncrementalProfit: string;
  currency: string | null;
  cost: string;
  reason: string;
  reasonCode: NextBestActionReason;
  reasonParams?: Record<string, unknown>;
  blockedReason: "self_excluded" | "at_risk" | null;
  evidence: {
    source: "profit_proof";
    automationId: string;
    state: string;
    treated: number;
    control: number;
    daysObserved: number;
    computedDay?: string;
  } | null;
}
export interface PlayerNextBestAction {
  playerId: string;
  recommendation: NextBestActionRecommendation;
}
export interface NextBestActionApproval {
  id: string;
  brandId: string;
  playerId: string;
  action: Exclude<NextBestActionKind, "none">;
  expectedIncrementalProfit: string;
  cost: string;
  currency: string | null;
  reason: string;
  evidence: NextBestActionRecommendation["evidence"];
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  createdBy: string;
  playerName: string | null;
}

export interface TopStat {
  players: number;
  /** Fração 0–1 do total de depósitos. */
  depositos: string;
  /** Fração 0–1 do NGR total. */
  ngr: string;
  /** Valores em dinheiro (moeda base). */
  depositosBase?: string;
  ngrBase?: string;
}
export interface Concentration {
  days: number;
  players: number;
  totalDepositsBase: string;
  totalNgrBase: string;
  ngrSource: string;
  top10: TopStat;
  top50: TopStat;
  top100: TopStat;
  top1pct: TopStat;
  curve: { playersPct: number; depositsPct: number }[];
  top50WithAssignee: number;
  top50Count: number;
  items: { rank: number; player: { id: string; name: string | null; externalId: string; phoneMasked: string | null }; depositsBase: string; ngrBase: string; temperature: Temperature; riskScore: number | null; assignee: { id: string; name: string } | null }[];
}

export type BonusBand = "saudavel" | "atencao" | "emergencia" | "sem_dados";
export interface BonusRow {
  costBase: string;
  grants: number;
  ggrBase: string | null;
  costOverGgr: number | null;
  band: BonusBand;
  name?: string | null;
  campaign?: string;
  influencer?: { refId: string; name: string } | null;
}
export interface BonusHealth {
  days: number;
  total: { costBase: string; ggrBase: string | null; costOverGgr: number | null; band: BonusBand };
  byBrand: BonusRow[];
  byCampaign: BonusRow[];
  byInfluencer: BonusRow[];
  roiByBonus: { bonusId: string; grants: number; costBase: string; deposits7dBase: string; roi: number | null; returnMultiple: number | null; status: string }[];
  bonusDependency: { deposits: number; withBonus: number; pct: number | null };
  bonusHunters: { playerId: string; brandId: string; externalId: string; phoneMasked: string | null; markedAt: string | null; reasons: unknown }[];
  bands: Record<string, string>;
  goldenRule: string;
}

export interface Payments {
  timezone?: string;
  byHour: { hour: number | string; method: string; gateway: string; approved: number; refused: number; approvalRate: number | null; volumeBase: string; avgSeconds: number | null }[];
  conversion: { firstDeposit: ConvRate; repeatDeposit: ConvRate };
  registrationToFtd?: unknown;
  chargeback30d: { chargebacks: number; deposits: number; pct: number | null; band: string; schemeLimitPct: number };
  depositsVsWithdrawals: { day: string; depositsBase: string; withdrawalsBase: string; ratio: number | null }[];
  alerts: ({ kind: string; at: string } & Record<string, unknown>)[];
}
export interface ConvRate {
  initiated: number;
  confirmed: number;
  rate: number | null;
  reference?: unknown;
}

export interface WithdrawalStats {
  paid: number;
  medianSeconds: number | null;
  p90Seconds: number | null;
}
export interface Withdrawals {
  days: number;
  slaHours: number;
  vipHours: number;
  overall: WithdrawalStats;
  byBrandMethod: ({ brandId: string; method: string } & WithdrawalStats)[];
  pending: {
    count: number;
    byAge: { bucket: string; count: number }[];
    items: { transactionId: string; playerId: string; externalId: string; phoneMasked: string | null; method: string; amountBase: string; ageSeconds: number; vip: boolean; overSla: boolean; overVip: boolean }[];
  };
  redeposit7d?: unknown;
}

export interface CohortRow {
  cohort: string;
  group: { key: string; label: string | null } | null;
  players: number;
  ftds: number;
  d1: number | null;
  d7: number | null;
  d30: number | null;
  d60: number | null;
  d90: number | null;
  redeposit30d: number | null;
  valuePerFtdBase: string | null;
}
export interface Cohorts {
  by: string;
  base: string;
  groupBy: string | null;
  timezone: string;
  rows: CohortRow[];
}

export interface RgPanel {
  days: number;
  level2: number;
  level3: number;
  offersSuppressed: number;
  careContactsDone: number;
  signals: Record<string, number>;
}
export interface MoneyAlert {
  id: string;
  brandId: string;
  kind: string;
  at: string;
  ackAt: string | null;
  details: Record<string, unknown> | null;
  /** Opcional: codigo estavel + parametros para traduzir no painel (fallback: details). */
  code?: string | null;
  params?: Record<string, string | number> | null;
  player: { id: string; externalId: string; phoneMasked: string | null } | null;
}

export type CommissionRule =
  | { tipo: "pct_depositos"; pct: string }
  | { tipo: "pct_liquido"; pct: string }
  | { tipo: "fixo_ftd"; valor: string }
  | { tipo: "escalonado"; faixas: { ate: string | null; pct: string }[]; modo?: "total" | "marginal" };
export interface TeamCommission {
  period: string;
  currency: string;
  janelaHoras: number;
  items: { agent: { id: string; name: string | null }; team: { id: string; name: string } | null; rule: CommissionRule | null; depositos: string; ftds: number; saques: string; ajusteSaques: string; base: string; valor: string | null; atribuidos: number }[];
  organico: { count: number; totalBase: string } | null;
  naoElegivel: { count: number; totalBase: string } | null;
  status: string;
}
export interface Attribution {
  transactionId: string;
  resultado: "atendente" | "organico" | "nao_elegivel";
  agentId: string | null;
  motivo: string | null;
  player: { id: string; externalId: string; phoneMasked: string | null };
  at: string;
  amountBase: string;
  isFtd: boolean;
}

export type ReportScope = "all" | "brand" | "team" | "agent";
export interface Kpi {
  value: string | number | null;
  vsYesterdayPct: number | null;
  vsLastWeekPct: number | null;
}
export interface DailyReport {
  scope: ReportScope;
  scopeId?: string | null;
  scopeLabel?: string | null;
  date: string;
  timezone: string;
  locale: Locale;
  currency: string;
  kpis: { deposits: Kpi; depositCount: Kpi; ftd: Kpi; secondDeposits: Kpi; withdrawals: Kpi; ngr: Kpi; registrations: Kpi };
  revenueAtRiskBase: string;
  alerts: Record<string, number>;
  agents: { agent: { id: string; name: string | null }; attributedDeposits: number; attributedBase: string }[];
  text: string;
  generatedAt?: string;
}
export interface ReportSubscription {
  id: string;
  userId: string;
  scope: ReportScope;
  scopeId: string | null;
  hour: number;
  locale: Locale | null;
  channel: string;
  active: boolean;
}
export interface ReportHistoryItem {
  id: string;
  scope: ReportScope;
  date: string;
  locale: Locale;
  generatedAt: string;
  content: DailyReport;
}

type ChargebackMetrics = { chargebacks: number; deposits: number; rate: number | null };
export interface Chargebacks {
  brands: (ChargebackMetrics & {
    id: string;
    name: string;
    totalBase: string;
    byPayment: (ChargebackMetrics & { method: string | null; gateway: string | null })[];
    bySource: (ChargebackMetrics & { source: "ad" | "influencer" | "affiliate" | "organic" | "unknown" })[];
  })[];
  recent: {
    id: string;
    brandId: string;
    playerId: string;
    externalId: string;
    amount: string | null;
    currency: string | null;
    reason: string | null;
    at: string;
    repeated: boolean;
  }[];
}

export const api4 = {
  chargebacks: (brandId?: string, days?: number) => req<Chargebacks>("GET", "/money/chargebacks" + qs({ brandId, days })),
  queue: (userId?: string, day?: string) => req<DailyQueue>("GET", "/queue" + qs({ userId, day })),
  nextBestAction: (playerId: string) => req<PlayerNextBestAction>("GET", `/players/${encodeURIComponent(playerId)}/next-best-action`),
  nextBestActions: (brandId?: string, limit?: number, playerIds?: string[]) => req<{ items: PlayerNextBestAction[] }>("GET", "/next-best-actions" + qs({ brandId, limit, playerIds })),
  nextBestActionApproval: (playerId: string) => req<{ id: string; status: "pending"; reused: boolean }>("POST", `/players/${encodeURIComponent(playerId)}/next-best-action/approval`, {}),
  nextBestActionApprovals: (status = "pending") => req<{ items: NextBestActionApproval[] }>("GET", "/next-best-action-approvals" + qs({ status })),
  decideNextBestActionApproval: (id: string, decision: "approved" | "rejected") => req<{ id: string; status: "approved" | "rejected" }>("PATCH", `/next-best-action-approvals/${encodeURIComponent(id)}`, { decision }),
  queueOutcome: (id: string, status: QueueOutcome, note?: string) => req("POST", `/queue/items/${id}/outcome`, { status, note: note || undefined }),
  queueReassign: (id: string, userId: string) => req("POST", `/queue/items/${id}/reassign`, { userId }),
  concentration: (brandId: string | undefined, days: number) => req<Concentration>("GET", "/money/concentration" + qs({ brandId, days })),
  bonusHealth: (brandId: string | undefined, days: number) => req<BonusHealth>("GET", "/money/bonus-health" + qs({ brandId, days })),
  payments: (brandId: string | undefined, days: number) => req<Payments>("GET", "/money/payments" + qs({ brandId, days })),
  withdrawals: (brandId: string | undefined, days: number) => req<Withdrawals>("GET", "/money/withdrawals" + qs({ brandId, days })),
  cohorts: (brandId: string | undefined, by: "week" | "month", base: "ftd" | "registro") => req<Cohorts>("GET", "/money/cohorts" + qs({ brandId, by, base })),
  rgPanel: (brandId: string | undefined) => req<RgPanel>("GET", "/money/responsible-gaming" + qs({ brandId })),
  alerts: (brandId: string | undefined, open: boolean) => req<{ items: MoneyAlert[] }>("GET", "/money/alerts" + qs({ brandId, open: open ? "1" : undefined, limit: 200 })),
  ackAlert: (id: string) => req("POST", `/money/alerts/${id}/ack`),
  rgRelease: (playerId: string, note: string) => req("POST", `/players/${playerId}/rg/release`, { note }),
  hunterRelease: (playerId: string, note: string) => req("POST", `/players/${playerId}/bonus-hunter/release`, { note }),
  teamCommission: (period: string, brandId?: string) => req<TeamCommission>("GET", "/team-commission" + qs({ period, brandId })),
  attributions: (period: string, brandId: string | undefined, result?: string) => req<{ period: string; items: Attribution[] }>("GET", "/team-commission/attributions" + qs({ period, brandId, result })),
  setCommissionRule: (teamId: string, rule: CommissionRule | null) => req("PUT", `/teams/${teamId}/commission-rule`, { rule }),
  dailyReport: (scope: ReportScope, scopeId: string | undefined, date: string | undefined, locale: Locale) => req<DailyReport>("GET", "/reports/daily" + qs({ scope, scopeId, date, locale })),
  reportHistory: () => req<{ items: ReportHistoryItem[] }>("GET", "/reports/daily/history"),
  subscriptions: () => req<ReportSubscription[]>("GET", "/reports/subscriptions"),
  subscribe: (b: { scope: ReportScope; scopeId?: string | null; hour: number; locale?: Locale | null }) => req("POST", "/reports/subscriptions", b),
  unsubscribe: (id: string) => req("DELETE", `/reports/subscriptions/${id}`),
};

/** pct: a API usa fracao ("0.02"), a tela usa % (2). Sem erro de ponto flutuante. */
export function fractionToPercent(f: string): string {
  const n = Math.round(Number(f) * 1e10) / 1e8;
  return Number.isFinite(n) ? String(n) : "";
}
export function percentToFraction(p: string): string | null {
  const n = Number(p.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return (Math.round(n * 1e8) / 1e10).toFixed(10).replace(/0+$/, "").replace(/\.$/, "") || "0";
}
