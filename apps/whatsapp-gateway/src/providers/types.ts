/** Interface unica de provedor de WhatsApp. Implementacoes: cloud (oficial), simulated (demo/testes) e plugin (servico externo). */
import type { InboundReferral } from "@crm/shared";
import type { AccountConfig, AccountStatus, BmPhoneNumber, BmTemplateInfo, OutboundMessage, QualityRating } from "../contract.js";

export interface ProviderSendInput {
  requestId: string;
  account: AccountConfig;
  /** E.164 */
  to: string;
  message: OutboundMessage;
  /** Texto pronto para provedores sem templates da Meta. */
  fallbackText?: string;
}

export interface ProviderSendResult {
  providerMessageId: string;
}

export type AccountEffect = "restricted" | "banned" | "disconnected" | null;

/** Erro de envio com classificacao: quem resolve (pedido, destinatario ou conta) e se vale tentar de novo. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable: boolean,
    readonly scope: "request" | "recipient" | "account" = "request",
    readonly accountEffect: AccountEffect = null,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export type ProviderEvent =
  | { type: "status"; accountId: string; providerMessageId: string; status: "sent" | "delivered" | "read" | "failed"; at: Date; errorCode?: string; errorDetail?: string; pricing?: { billable: boolean; category: string; model?: string | null } }
  | {
      type: "inbound";
      accountId: string;
      providerMessageId: string;
      fromPhone: string;
      text: string | null;
      mediaType: "image" | "video" | "audio" | "document" | "sticker" | "location" | "button" | "interactive" | null;
      replyToProviderMessageId: string | null;
      at: Date;
      /** Anuncio Click-to-WhatsApp / CTA (webhook `referral`). */
      referral?: InboundReferral;
    }
  | { type: "account"; accountId: string; status?: AccountStatus; quality?: QualityRating; messagingTier?: string | null; detail?: string | null }
  | { type: "qr"; accountId: string; qr: string; expiresAt: Date }
  /** Webhook message_template_status_update (accountId = uma conta da WABA, so para identificar casa e autorizacao do app). */
  | { type: "template"; accountId: string; wabaId: string; name: string; language: string; metaTemplateId: string | null; status: string; reason: string | null };

export interface TemplateInfo {
  name: string;
  language: string;
  status: string;
  category: string;
  components: unknown;
}

/** Credenciais da BM (WABA) ja descriptografaveis pelo provedor. */
export interface BmCredentials {
  wabaId: string;
  accessTokenEnc: string;
  apiVersion: string;
}
export interface BmSyncResult {
  name: string | null;
  phoneNumbers: BmPhoneNumber[];
  /** null = nao deu para listar os modelos (os numeros continuam validos). */
  templates: BmTemplateInfo[] | null;
}

export interface ProviderContext {
  emit: (e: ProviderEvent) => void;
  decrypt: (enc: string) => string;
  log: (msg: string, extra?: Record<string, unknown>) => void;
  fetch?: typeof fetch;
}

export interface Provider {
  /** "cloud" | "simulated" | "plugin:<nome>" */
  readonly kind: string;
  /** Envia templates aprovados da Meta? (senao precisa de fallbackText) */
  readonly supportsTemplates: boolean;
  /** Exige aceite de risco registrado na conta antes de conectar/enviar. */
  readonly requiresRiskAcceptance: boolean;
  connect(account: AccountConfig): Promise<void>;
  disconnect(accountId: string): Promise<void>;
  logout?(accountId: string): Promise<void>;
  send(input: ProviderSendInput): Promise<ProviderSendResult>;
  syncTemplates?(account: AccountConfig): Promise<TemplateInfo[]>;
  /** BM de disparo: valida o token, lista os numeros e os modelos da WABA. */
  bmSync?(bm: BmCredentials): Promise<BmSyncResult>;
  /** BM de disparo: envia um modelo novo para aprovacao da Meta. */
  bmCreateTemplate?(bm: BmCredentials, t: { name: string; language: string; category: string; components: unknown[]; mediaAsset?: { assetId: string; pngBase64: string } }): Promise<{ metaTemplateId: string; status: string }>;
  /** Qualidade/limite atuais (Cloud API). */
  refreshInfo?(account: AccountConfig): Promise<{ quality?: QualityRating; messagingTier?: string | null; status?: AccountStatus }>;
  close(): Promise<void>;
}
