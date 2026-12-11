/**
 * Contrato de eventos v1 (casa -> CRM).
 * Fonte da verdade: docs/CONTRATO-DE-EVENTOS-V1.md (igual ao doc "02-contrato-de-eventos-v1" do projeto).
 *
 * Regras gerais:
 *  - Valores monetarios SEMPRE como string decimal ("150.00") + currency (ISO 4217 ou cripto, ex.: USDT).
 *  - Celular em E.164 (+5511999998888). Sem "+", o CRM normaliza pelo pais da casa.
 *  - Campos desconhecidos sao preservados em `extra` (passthrough), nunca rejeitados.
 */
import { z } from "zod";

export const SCHEMA_VERSION = 1 as const;
/** Versao menor do contrato (v1.1: `by_game` no resumo_apostas e `provider` na aposta; retrocompativel). */
export const CONTRACT_MINOR_VERSION = "1.1" as const;
export const MAX_BATCH_SIZE = 500;
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Nomes dos cabecalhos HTTP do webhook de entrada. */
export const HEADERS = {
  brandKey: "x-brand-key",
  timestamp: "x-timestamp",
  signature: "x-signature",
} as const;

export const decimalString = z
  .string()
  .regex(/^-?\d{1,18}(\.\d{1,8})?$/, "valor deve ser string decimal, ex.: \"150.00\"");

export const currencyCode = z
  .string()
  .regex(/^[A-Z0-9]{3,10}$/, "moeda: codigo ISO 4217 ou cripto em maiusculas (BRL, USD, INR, PHP, USDT...)");

const isoDateTime = z.string().datetime({ offset: true });

export const EVENT_TYPES = [
  "cadastro",
  "atualizacao_jogador",
  "deposito_iniciado",
  "deposito",
  "deposito_falhou",
  "saque_solicitado",
  "saque_pago",
  "saque_recusado",
  "saque_cancelado",
  "bonus_concedido",
  "bonus_cumprido",
  "bonus_cancelado",
  "resumo_apostas",
  "aposta",
  "login",
  "autoexclusao",
  "responsible_pause",
  "deposit_limit",
  "kyc",
  "chargeback",
  "ticket_aberto",
  "ticket_resolvido",
  "saldo_canal",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const GAME_CATEGORIES = ["esporte", "cassino", "crash", "ao_vivo", "outro"] as const;
export type GameCategory = (typeof GAME_CATEGORIES)[number];

const envelope = {
  event_id: z.string().min(1).max(128),
  occurred_at: isoDateTime,
  player_id: z.string().min(1).max(128),
  schema_version: z.literal(1).optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
};

const playerProfile = {
  name: z.string().max(200).optional(),
  phone: z.string().max(32).optional(),
  email: z.string().email().max(254).optional(),
  country: z.string().length(2).optional(), // ISO 3166-1 alpha-2
  language: z.string().max(10).optional(),
  currency: currencyCode.optional(),
  ref_id: z.string().max(128).optional(), // ID do influenciador/indicacao
  ref_sub: z.string().max(128).optional(), // sub-ID do link (campanha/rede do influenciador)
  coupon: z.string().max(64).optional(),
  utm_source: z.string().max(200).optional(),
  utm_medium: z.string().max(200).optional(),
  utm_campaign: z.string().max(200).optional(),
  utm_content: z.string().max(200).optional(),
  utm_term: z.string().max(200).optional(),
  ad_id: z.string().max(64).optional(),
  adset_id: z.string().max(64).optional(),
  campaign_id: z.string().max(64).optional(),
  fbp: z.string().max(256).optional(),
  fbc: z.string().max(512).optional(),
  fbclid: z.string().max(512).optional(),
  ip: z.string().max(64).optional(),
  user_agent: z.string().max(1024).optional(),
  device_id: z.string().max(256).optional(),
  document_hash: z.string().max(256).optional(),
  birth_year: z.number().int().min(1900).max(2100).optional(),
  marketing_consent: z
    .object({ whatsapp: z.boolean().optional(), email: z.boolean().optional(), sms: z.boolean().optional(), inbox: z.boolean().optional(), ads: z.boolean().optional() })
    .optional(),
};

const money = { amount: decimalString, currency: currencyCode };

export const cadastroSchema = z.object({ ...envelope, type: z.literal("cadastro"), ...playerProfile }).passthrough();
export const atualizacaoJogadorSchema = z
  .object({ ...envelope, type: z.literal("atualizacao_jogador"), ...playerProfile })
  .passthrough();
export const depositoIniciadoSchema = z
  .object({ ...envelope, type: z.literal("deposito_iniciado"), transaction_id: z.string().min(1).max(128), ...money, method: z.string().max(64).optional(), gateway: z.string().max(64).optional() })
  .passthrough();
export const depositoSchema = z
  .object({ ...envelope, type: z.literal("deposito"), transaction_id: z.string().min(1).max(128), ...money, method: z.string().max(64).optional(), gateway: z.string().max(64).optional(), bonus_id: z.string().max(128).optional(), is_first: z.boolean().optional() })
  .passthrough();
export const depositoFalhouSchema = z
  .object({ ...envelope, type: z.literal("deposito_falhou"), transaction_id: z.string().min(1).max(128), reason: z.enum(["recusado", "expirado", "cancelado", "outro"]), amount: decimalString.optional(), currency: currencyCode.optional(), method: z.string().max(64).optional(), gateway: z.string().max(64).optional(), detail: z.string().max(500).optional() })
  .passthrough();
export const saqueSolicitadoSchema = z
  .object({ ...envelope, type: z.literal("saque_solicitado"), transaction_id: z.string().min(1).max(128), ...money, method: z.string().max(64).optional() })
  .passthrough();
export const saquePagoSchema = z
  .object({ ...envelope, type: z.literal("saque_pago"), transaction_id: z.string().min(1).max(128), amount: decimalString.optional(), currency: currencyCode.optional() })
  .passthrough();
export const saqueRecusadoSchema = z
  .object({ ...envelope, type: z.literal("saque_recusado"), transaction_id: z.string().min(1).max(128), reason: z.string().max(500).optional() })
  .passthrough();
/** Jogador cancelou o proprio saque (A1 rodada 2: sinal de risco de jogo; nunca gatilho de oferta). */
export const saqueCanceladoSchema = z
  .object({ ...envelope, type: z.literal("saque_cancelado"), transaction_id: z.string().min(1).max(128), reason: z.string().max(500).optional() })
  .passthrough();
export const bonusConcedidoSchema = z
  .object({ ...envelope, type: z.literal("bonus_concedido"), bonus_grant_id: z.string().min(1).max(128), ...money, bonus_id: z.string().max(128).optional(), bonus_type: z.string().max(64).optional() })
  .passthrough();
export const bonusCumpridoSchema = z
  .object({ ...envelope, type: z.literal("bonus_cumprido"), bonus_grant_id: z.string().min(1).max(128), converted_amount: decimalString.optional() })
  .passthrough();
export const bonusCanceladoSchema = z
  .object({ ...envelope, type: z.literal("bonus_cancelado"), bonus_grant_id: z.string().min(1).max(128), reason: z.string().max(500).optional() })
  .passthrough();
/** Linha por jogo do resumo diario (v1.1). `provider` = estudio/provedor do jogo ("caiyuan-originals" = jogos do criador do CAIYUAN). */
export const byGameSchema = z.object({
  game_id: z.string().min(1).max(128),
  provider: z.string().min(1).max(64),
  stake: decimalString,
  payout: decimalString,
  bets_count: z.number().int().min(0),
  bonus_stake: decimalString.optional(),
});
export type ByGame = z.infer<typeof byGameSchema>;
export const CREATOR_PROVIDER = "caiyuan-originals" as const;

export const resumoApostasSchema = z
  .object({
    ...envelope,
    type: z.literal("resumo_apostas"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    bets_count: z.number().int().min(0),
    stake: decimalString,
    payout: decimalString,
    currency: currencyCode,
    bonus_stake: decimalString.optional(),
    valid_stake: decimalString.optional(),
    by_category: z
      .array(z.object({ category: z.enum(GAME_CATEGORIES), stake: decimalString, payout: decimalString, bets_count: z.number().int().min(0) }))
      .max(20)
      .optional(),
    by_game: z.array(byGameSchema).max(500).optional(),
  })
  .passthrough();
export const apostaSchema = z
  .object({ ...envelope, type: z.literal("aposta"), bet_id: z.string().min(1).max(128), stake: decimalString, currency: currencyCode, category: z.enum(GAME_CATEGORIES), payout: decimalString.optional(), multiplier: z.number().min(1).max(1000).optional(), game_id: z.string().max(128).optional(), provider: z.string().min(1).max(64).optional() })
  .passthrough();
export const loginSchema = z
  .object({ ...envelope, type: z.literal("login"), ip: z.string().max(64).optional(), device_id: z.string().max(256).optional(), user_agent: z.string().max(1024).optional() })
  .passthrough();
export const autoexclusaoSchema = z
  .object({ ...envelope, type: z.literal("autoexclusao"), active: z.boolean(), until: isoDateTime.optional(), scope: z.string().max(64).optional() })
  .passthrough();
/** Verified operator account state. A pause without `until` remains active until a later inactive event. */
export const responsiblePauseSchema = z
  .object({ ...envelope, type: z.literal("responsible_pause"), active: z.boolean(), until: isoDateTime.optional() })
  .passthrough();
export const depositLimitSchema = z
  .object({ ...envelope, type: z.literal("deposit_limit"), active: z.boolean() })
  .passthrough();
export const kycSchema = z
  .object({ ...envelope, type: z.literal("kyc"), status: z.enum(["pendente", "aprovado", "rejeitado"]) })
  .passthrough();
export const chargebackSchema = z
  .object({ ...envelope, type: z.literal("chargeback"), transaction_id: z.string().min(1).max(128), ...money, reason: z.string().max(500).optional() })
  .passthrough();
export const ticketAbertoSchema = z
  .object({ ...envelope, type: z.literal("ticket_aberto"), ticket_id: z.string().min(1).max(128), subject: z.string().max(500).optional() })
  .passthrough();
export const ticketResolvidoSchema = z
  .object({ ...envelope, type: z.literal("ticket_resolvido"), ticket_id: z.string().min(1).max(128) })
  .passthrough();

/**
 * Opcional (Radar de saque): saldo atual de um canal de pagamento da casa. Nao e de jogador: `player_id` e dispensado.
 * `channel` e o nome do canal cadastrado no painel ou um dos metodos/gateways dele (ex.: "pix", "gcash", "usdt-trc20").
 */
export const saldoCanalSchema = z
  .object({
    event_id: z.string().min(1).max(128),
    occurred_at: isoDateTime,
    player_id: z.string().max(128).default("_canal"),
    schema_version: z.literal(1).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
    type: z.literal("saldo_canal"),
    channel: z.string().min(1).max(80),
    balance: decimalString,
    currency: currencyCode.optional(),
  })
  .passthrough();

export const crmEventSchema = z.discriminatedUnion("type", [
  cadastroSchema,
  atualizacaoJogadorSchema,
  depositoIniciadoSchema,
  depositoSchema,
  depositoFalhouSchema,
  saqueSolicitadoSchema,
  saquePagoSchema,
  saqueRecusadoSchema,
  saqueCanceladoSchema,
  bonusConcedidoSchema,
  bonusCumpridoSchema,
  bonusCanceladoSchema,
  resumoApostasSchema,
  apostaSchema,
  loginSchema,
  autoexclusaoSchema,
  responsiblePauseSchema,
  depositLimitSchema,
  kycSchema,
  chargebackSchema,
  ticketAbertoSchema,
  ticketResolvidoSchema,
  saldoCanalSchema,
]);
export type CrmEvent = z.infer<typeof crmEventSchema>;

/** Corpo aceito: um evento solto ou { events: [...] } com ate 500. Validacao por evento e feita depois. */
export const ingestBodySchema = z.union([
  z.object({ events: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_BATCH_SIZE) }),
  z.record(z.string(), z.unknown()),
]);

export type IngestStatus = "accepted" | "duplicate" | "rejected";
export interface IngestResult {
  event_id: string | null;
  status: IngestStatus;
  reason?: string;
}
export interface IngestResponse {
  results: IngestResult[];
}

/** Precedencia de estado final de uma transacao (maior vence). */
export const DEPOSIT_STATE_PRECEDENCE: Record<string, number> = {
  deposito_iniciado: 1,
  deposito_falhou: 2,
  deposito: 3,
};
export const WITHDRAWAL_STATE_PRECEDENCE: Record<string, number> = {
  saque_solicitado: 1,
  saque_recusado: 2,
  saque_cancelado: 2,
  saque_pago: 2,
};

/** Janelas de tempo do contrato. */
export const TIME_RULES = {
  maxFutureSkewMinutes: 10,
  historicalAfterDays: 90, // mais antigo que isso: aceito como historico, sem regua/Pixel
  freshForAutomationMinutes: 120, // regua e Pixel so para eventos com ate 2h de atraso (configuravel)
} as const;
