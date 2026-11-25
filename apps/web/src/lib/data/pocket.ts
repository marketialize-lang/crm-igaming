"use client";
/** Chefe no bolso: so API real (apps/api/src/pocket). */
import { req } from "./http";

export type PocketChannel = "telegram" | "whatsapp";
export type PocketAlert = "autopausa" | "liquidez" | "baleia" | "queda_depositos" | "pagamentos" | "saques";
export interface PocketLink {
  id: string; userId: string; userName: string | null; userRole: string | null; channel: PocketChannel; chatHint: string; active: boolean;
  locale: "pt-BR" | "en" | "zh-CN" | "es" | null; reportEnabled: boolean; reportHour: number; topActions: boolean; alerts: PocketAlert[]; voice: boolean; dropPct: number;
  linkedAt: string; windowOpen: boolean | null;
}
export interface PocketConfig {
  canConfigure: boolean; alertCategories: PocketAlert[]; defaultAlerts: PocketAlert[];
  telegram: { configured: boolean; enabled: boolean; botUsername: string | null; webhookUrl: string | null };
  whatsapp: { configured: boolean; enabled: boolean; phoneNumberId: string | null; displayPhone: string | null; templateName: string | null; templateLang: string; hasAppSecret: boolean; webhookUrl: string | null; verifyToken: string | null };
  tts: { provider: "none" | "http"; url: string | null; hasToken: boolean; ffmpeg: boolean };
  links: PocketLink[];
}
export interface PocketWhatsappInput { accessToken?: string; appSecret?: string; phoneNumberId: string; displayPhone?: string; templateName: string; templateLang: string; enabled: boolean }
export interface PocketLinkCode { code: string; expiresAt: string; deepLink: string | null; instruction: string }

export const pocketApi = {
  config: () => req<PocketConfig>("GET", "/pocket"),
  putTelegram: (b: { botToken?: string; enabled: boolean }) => req<{ ok: boolean; botUsername: string | null }>("PUT", "/pocket/telegram", b),
  putWhatsapp: (b: PocketWhatsappInput) => req<{ ok: boolean }>("PUT", "/pocket/whatsapp", b),
  removeChannel: (c: PocketChannel) => req<{ ok: boolean }>("DELETE", `/pocket/channels/${c}`),
  putTts: (b: { provider: "none" | "http"; url?: string; token?: string }) => req<{ ok: boolean }>("PUT", "/pocket/tts", b),
  linkCode: (channel: PocketChannel) => req<PocketLinkCode>("POST", "/pocket/link-code", { channel }),
  patchLink: (id: string, b: Partial<Pick<PocketLink, "active" | "locale" | "reportEnabled" | "reportHour" | "topActions" | "alerts" | "voice" | "dropPct">>) => req<{ ok: boolean }>("PATCH", `/pocket/links/${id}`, b),
  deleteLink: (id: string) => req<{ ok: boolean }>("DELETE", `/pocket/links/${id}`),
  test: (id: string) => req<{ ok: boolean }>("POST", `/pocket/links/${id}/test`),
};
