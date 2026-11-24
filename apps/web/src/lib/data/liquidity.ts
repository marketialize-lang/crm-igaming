"use client";
/** Radar de liquidez de saque. So API real; valores monetarios chegam como numero (na moeda do canal). */
import { qs, req } from "./http";

export type PayoutBalanceKind = "informado" | "evento" | "estimado" | "sem_dado";
export interface PayoutSettings { alertHours: number; windowHours: number; weeks: number; minHistoryDays: number; bigwinThreshold: number; bigwinFactor: number; stressPromoPct: number; notify: boolean }
export interface PayoutRedeposit { n: number; redeposited: number; rate: number | null }
export interface PayoutChannel {
  id: string; brandId: string; brandName: string; name: string; matchMethods: string[]; country: string | null; currency: string; active: boolean;
  floor: number; perWithdrawalLimit: number | null; dailyLimit: number | null; offline: boolean;
  balance: { value: number | null; kind: PayoutBalanceKind; informed: number | null; informedAt: string | null; topupsSince: number; paidSince: number; negative: boolean };
  history: { days: number; minDays: number; sufficient: boolean };
  pending: { count: number; amount: number; oldestSeconds: number; overPerWithdrawalLimit: number };
  paid24h: number; dailyLimitUsedPct: number | null;
  forecast: null | {
    next24h: { expected: number; p90: number }; next7d: { expected: number; p90: number };
    zeroAtExpected: string | null; zeroAtP90: string | null; floorAtExpected: string | null; floorAtP90: string | null; hoursToFloor: number | null;
    suggestedTopup: number; bigwin: { expected: number; high: number }; series: { t: string; exp: number; p90: number }[];
  };
  alternatives: { id: string; name: string; spare: number }[];
  kpis: { medianPaySeconds: number | null; firstTrySuccess: number | null; paid: number; refused: number; redeposit: { onTime: PayoutRedeposit; late: PayoutRedeposit } };
}
export interface PayoutAlert { id: string; brandId: string; at: string; ackAt: string | null; details: { channel: string; currency: string; hours: number; suggestedTopup: number; balance: number; floor: number; alternatives: { name: string; spare: number }[] } }
export interface PayoutRadar { now: string; settings: PayoutSettings; stress: { promoPct: number; offline: string[] }; kpiDays: number; channels: PayoutChannel[]; alerts: PayoutAlert[] }
export interface PayoutChannelInput { brandId?: string; name: string; matchMethods: string[]; country?: string | null; currency: string; floor: number; perWithdrawalLimit?: number | null; dailyLimit?: number | null; active: boolean; balance?: number | null }

export const payoutApi = {
  radar: (brandId: string | undefined, promoPct: number, offline: string[]) => req<PayoutRadar>("GET", "/payout/radar" + qs({ brandId, promoPct: promoPct || undefined, offline })),
  createChannel: (b: PayoutChannelInput) => req<{ id: string }>("POST", "/payout/channels", b),
  patchChannel: (id: string, b: Partial<Omit<PayoutChannelInput, "brandId" | "balance">>) => req("PATCH", `/payout/channels/${id}`, b),
  deleteChannel: (id: string) => req("DELETE", `/payout/channels/${id}`),
  defaults: (brandId: string) => req<{ created: number }>("POST", "/payout/channels/defaults", { brandId }),
  setBalance: (id: string, balance: number) => req("POST", `/payout/channels/${id}/balance`, { balance }),
  topup: (id: string, amount: number, note?: string) => req("POST", `/payout/channels/${id}/topups`, { amount, note: note || undefined }),
  putSettings: (b: Partial<PayoutSettings>) => req<PayoutSettings>("PUT", "/payout/settings", b),
  ackAlert: (id: string) => req("POST", `/money/alerts/${id}/ack`),
};
