"use client";
/** Canais gratis (e-mail, notificacao web, pop-up), modelos de e-mail e relatorio por canal. So API real (apps/api/src/channels). */
import { req, qs } from "./http";
import type { LangText } from "./types";

/** Ordem de preferência padrão; inbox só é elegível em réguas/jornadas. */
export const CHANNELS = ["webpush", "email", "popup", "inbox", "sms", "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];
export const FREE_CHANNELS = ["webpush", "email", "popup", "inbox"] as const;

/** Campos multicanal aceitos pelo passo de regua e pela campanha. */
export interface MultiChannelFields {
  channels?: Channel[];
  freeOnly?: boolean;
  subject?: LangText;
  emailTemplateId?: string | null;
}

export interface EmailConfig {
  enabled: boolean;
  mode: "instance" | "brand";
  host: string | null;
  port: number | null;
  secure: boolean | null;
  user: string | null;
  hasPassword: boolean;
  fromName: string | null;
  fromEmail: string | null;
  replyTo: string | null;
  instanceSmtpAvailable: boolean;
  usable: boolean;
}
export interface SmsConfigView {
  enabled: boolean;
  provider: "twilio" | "vonage" | "http";
  senderId: string;
  usable: boolean;
  twilio: { accountSid: string; hasAuthToken: boolean; messagingServiceSid: string; apiBase: string };
  vonage: { apiKey: string; hasApiSecret: boolean; apiBase: string };
  http: { url: string; method: "POST" | "PUT" | "GET"; headerNames: string[]; bodyTemplate: string; successPath: string; successValue: string; idPath: string };
  webhook: { hasSecret: boolean; secretLast4: string | null; path: string };
}
export interface SmsConfigInput {
  enabled: boolean;
  provider: "twilio" | "vonage" | "http";
  senderId: string;
  twilio?: { accountSid: string; authToken?: string; messagingServiceSid?: string; apiBase?: string };
  vonage?: { apiKey: string; apiSecret?: string; apiBase?: string };
  http?: { url: string; method: "POST" | "PUT" | "GET"; headers?: Record<string, string>; bodyTemplate: string; successPath?: string; successValue?: string; idPath?: string };
}
export interface SmsCostRow { country: string; currency: string; pricePerSegment: number }
export interface SmsEstimate {
  upperBound: true;
  segments: number;
  encoding: string;
  billable: number;
  byCountry: { country: string; recipients: number; segments: number; rate: number | null; currency: string | null; cost: number | null }[];
  totals: { currency: string; cost: number }[];
  missingRates: string[];
  perLanguage?: Record<string, { encoding: string; units: number; segments: number; perSegment: number; remaining: number }>;
}
export interface SmsOptOuts { players: number; list: { id: string; ref: string; source: string; at: string }[] }

export interface ChannelsConfig {
  email: EmailConfig;
  sms: SmsConfigView;
  push: { enabled: boolean; ttlSeconds: number; iconUrl: string | null; vapidPublicKey: string };
  popup: { enabled: boolean; ttlHours: number };
}
export interface EmailConfigInput {
  enabled: boolean;
  mode: "instance" | "brand";
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  /** So escrita: omitido mantem a atual, "" apaga. */
  password?: string;
  fromName?: string;
  fromEmail?: string;
  replyTo?: string;
}
export type EmailLangContent = { subject: string; html?: string; text?: string };
export interface EmailTemplate {
  id: string;
  brandId: string;
  name: string;
  content: Partial<Record<"pt-BR" | "en" | "zh-CN" | "es", EmailLangContent>>;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface EmailTemplateInput {
  name: string;
  content: EmailTemplate["content"];
  active?: boolean;
}
export interface ChannelReportRow {
  channel: Channel;
  paid: boolean;
  total: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  suppressed: number;
  failed: number;
  depositors: number;
  depositedBase: string;
  cost: number;
  costCurrency: string | null;
}
export interface ChannelsReport {
  id?: string;
  windowDays: number;
  channels: ChannelReportRow[];
}

/** Variaveis aceitas nos modelos de e-mail. */
export const EMAIL_VARS = ["nome", "bonus", "codigo_bonus", "jogo_recomendado", "link", "valor_ultimo_deposito", "dias_sem_depositar", "unsubscribe_url"] as const;

/** Campanha com SMS pago: criada como rascunho; o envio so acontece depois de o dono ver a estimativa de custo e confirmar. */
export class SmsEstimatePending extends Error {
  constructor(readonly campaignId: string, readonly estimate: SmsEstimate) {
    super("sms_estimate_pending");
  }
}

/** Campanha criada como rascunho; a prévia de alcance precisa ser revisada antes do envio. */
export class CampaignPreviewPending extends Error {
  constructor(readonly campaignId: string, readonly preview: CampaignReachPreview, readonly estimate: SmsEstimate | null = null) {
    super("campaign_preview_pending");
  }
}

export interface CampaignReachPreview {
  audience: number;
  control: number;
  test: number;
  eligible: number;
  channel: string;
  blocked: Record<string, number>;
}

export const channelsApi = {
  config: (brandId: string) => req<ChannelsConfig>("GET", `/brands/${brandId}/channels`),
  putEmail: (brandId: string, b: EmailConfigInput) => req<ChannelsConfig>("PUT", `/brands/${brandId}/channels/email`, b),
  testEmail: (brandId: string, to: string) => req<{ ok: boolean }>("POST", `/brands/${brandId}/channels/email/test`, { to }),
  putPush: (brandId: string, b: { enabled: boolean; ttlSeconds: number; iconUrl?: string }) => req<ChannelsConfig>("PUT", `/brands/${brandId}/channels/push`, b),
  putPopup: (brandId: string, b: { enabled: boolean; ttlHours: number }) => req<ChannelsConfig>("PUT", `/brands/${brandId}/channels/popup`, b),
  templates: (brandId: string) => req<EmailTemplate[]>("GET", `/brands/${brandId}/email-templates`),
  createTemplate: (brandId: string, b: EmailTemplateInput) => req<EmailTemplate>("POST", `/brands/${brandId}/email-templates`, b),
  updateTemplate: (id: string, b: Partial<EmailTemplateInput>) => req<EmailTemplate>("PATCH", `/email-templates/${id}`, b),
  deleteTemplate: (id: string) => req<void>("DELETE", `/email-templates/${id}`),
  putSms: (brandId: string, b: SmsConfigInput) => req<ChannelsConfig>("PUT", `/brands/${brandId}/channels/sms`, b),
  testSms: (brandId: string, to: string, text?: string) => req<{ ok: boolean; error?: string; segments: number }>("POST", `/brands/${brandId}/channels/sms/test`, { to, ...(text ? { text } : {}) }),
  smsWebhookSecret: (brandId: string) => req<{ secret: string; path: string }>("POST", `/brands/${brandId}/channels/sms/webhook-secret`),
  smsCosts: (brandId: string) => req<{ rows: SmsCostRow[] }>("GET", `/brands/${brandId}/channels/sms/costs`),
  putSmsCosts: (brandId: string, rows: SmsCostRow[]) => req<{ rows: SmsCostRow[] }>("PUT", `/brands/${brandId}/channels/sms/costs`, { rows }),
  smsEstimate: (brandId: string, texts: Record<string, string>, recipients: { country: string | null; n: number }[]) => req<SmsEstimate>("POST", `/brands/${brandId}/channels/sms/estimate`, { texts, recipients }),
  smsOptOuts: (brandId: string) => req<SmsOptOuts>("GET", `/brands/${brandId}/channels/sms/optouts`),
  addSmsOptOut: (brandId: string, phone: string) => req<SmsOptOuts>("POST", `/brands/${brandId}/channels/sms/optouts`, { phone }),
  removeSmsOptOut: (brandId: string, id: string) => req<SmsOptOuts>("DELETE", `/brands/${brandId}/channels/sms/optouts/${id}`),
  brandReport: (brandId: string, days = 30, window = 7) => req<ChannelsReport>("GET", `/brands/${brandId}/channels/report${qs({ days, window })}`),
  campaignReport: (id: string, days = 7) => req<ChannelsReport>("GET", `/campaigns/${id}/channels-report${qs({ days })}`),
  journeyReport: (id: string, days = 7) => req<ChannelsReport>("GET", `/journeys/${id}/channels-report${qs({ days })}`),
};
