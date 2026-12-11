/**
 * Contrato API <-> servico Meta CAPI (ver docs/CONTRATO-META-CAPI.md). Fonte da verdade dos formatos.
 * Exportado em "@crm/meta-capi/contract" para a API (produtor de pedidos/comandos, consumidor do log).
 *
 * Filas (BullMQ, mesmo Redis e prefixo "bull" da API):
 *   capi-send     API -> servico   CapiSendRequest   (1 job por evento do contrato; jobId = requestId)
 *   capi-control  API -> servico   CapiControlCommand (configuracao do Pixel por casa)
 *   capi-events   servico -> API   CapiLogEvent      (log por evento Meta: enviado / erro / suprimido / retentando)
 */
import { z } from "zod";

export const CAPI_QUEUES = {
  send: "capi-send",
  control: "capi-control",
  events: "capi-events",
} as const;

/** Versao padrao da Graph API (configuravel por casa e por META_GRAPH_VERSION). */
export const DEFAULT_GRAPH_VERSION = "v23.0";
/** Limite da Meta por chamada. */
export const META_MAX_BATCH = 1000;
/** Meta recusa a chamada inteira com event_time mais velho que 7 dias. */
export const META_MAX_EVENT_AGE_MS = 7 * 86_400_000;
/** Retentativa exponencial por ate 24h (spec fase 3 §7.4). */
export const RETRY_DEADLINE_MS = 24 * 3_600_000;

const iso = z.string().datetime({ offset: true });
const decimalString = z.string().regex(/^-?\d{1,18}(\.\d{1,8})?$/);
const currencyCode = z.string().regex(/^[A-Z0-9]{3,10}$/);
const metaEventName = z.string().regex(/^[A-Za-z0-9_]{1,50}$/, "nome de evento Meta: letras, numeros e _ (max 50)");

// ---------------------------------------------------------------------------------------------- configuracao por casa

export const eventMapSchema = z.object({
  /** cadastro -> CompleteRegistration (padrao) ou Lead; null = nao envia. */
  cadastro: z.enum(["CompleteRegistration", "Lead"]).nullable().default("CompleteRegistration"),
  /** todo deposito -> Purchase (com value + currency); null = nao envia. */
  deposito: metaEventName.nullable().default("Purchase"),
  /** evento personalizado extra no 1o deposito. */
  ftd: metaEventName.nullable().default("FTD"),
  /** evento personalizado extra no 2o deposito. */
  segundoDeposito: metaEventName.nullable().default("SegundoDeposito"),
});
export type EventMap = z.infer<typeof eventMapSchema>;

export const pixelConfigSchema = z.object({
  tenantId: z.string().uuid(),
  brandId: z.string().uuid(),
  enabled: z.boolean(),
  /** "graph" = Conversions API de verdade; "simulated" = demo/testes (so com CAPI_ENABLE_SIMULATED/DEMO_MODE/TRIAL_MODE). */
  provider: z.enum(["graph", "simulated"]).default("graph"),
  /** ID do Pixel (dataset). So digitos: nunca vira URL arbitraria. */
  pixelId: z.string().regex(/^\d{5,20}$/),
  /** Token de acesso criptografado com a chave do CRM (formato "v1.iv.tag.ct", info "crm:enc:v1"). */
  accessTokenEnc: z.string().regex(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/).optional(),
  apiVersion: z.string().regex(/^v\d{1,2}\.\d$/).optional(),
  /** Codigo de teste do Gerenciador de Eventos (opcional). */
  testEventCode: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  /** Homologacao: TODO evento sai com test_event_code. */
  modoTeste: z.boolean().default(false),
  /** Politica (a): so envia com marketing_consent.ads = true. Padrao (b): envia, salvo opt-out explicito. */
  exigirConsentimentoAds: z.boolean().default(false),
  /** Atraso maximo entre occurred_at e o recebimento pelo CRM (padrao 120 min; maximo 7 dias). */
  frescorMinutos: z.number().int().min(1).max(7 * 24 * 60).default(120),
  /** URL do site da casa: event_source_url quando o evento nao traz extra.page_url. */
  websiteUrl: z.string().url().optional(),
  eventMap: eventMapSchema.prefault({}),
  simulated: z.object({ failRate: z.number().min(0).max(1).optional(), latencyMs: z.number().int().min(0).max(10_000).optional(), seed: z.number().int().optional() }).optional(),
  updatedAt: iso.optional(),
});
export type PixelConfig = z.infer<typeof pixelConfigSchema>;

export const controlCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pixel.upsert"), pixel: pixelConfigSchema }),
  z.object({ type: z.literal("pixel.remove"), brandId: z.string().uuid() }),
]);
export type CapiControlCommand = z.infer<typeof controlCommandSchema>;

// ---------------------------------------------------------------------------------------------- pedido de envio

/** Dados do jogador. Em claro SO dentro do Redis interno; prefira `userEnc` (o mesmo objeto criptografado). */
export const capiUserSchema = z.object({
  email: z.string().max(254).optional(),
  /** E.164 (+5511999998888). Sem "+", normaliza pelo `country`. */
  phone: z.string().max(32).optional(),
  /** ISO 3166-1 alpha-2. */
  country: z.string().length(2).optional(),
  name: z.string().max(200).optional(),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  ip: z.string().max(64).optional(),
  userAgent: z.string().max(1024).optional(),
  fbp: z.string().max(256).optional(),
  fbc: z.string().max(512).optional(),
  fbclid: z.string().max(512).optional(),
  /** Instante do cadastro (para montar fbc a partir de fbclid). */
  registeredAt: iso.optional(),
});
export type CapiUser = z.infer<typeof capiUserSchema>;

export const capiFlagsSchema = z.object({
  birthYear: z.number().int().min(1900).max(2100).optional(),
  /** Menor de idade (KYC/data de nascimento). */
  isMinor: z.boolean().default(false),
  /** Autoexclusao ativa na hora do envio. */
  selfExcluded: z.boolean().default(false),
  /** marketing_consent.ads: true / false (opt-out) / null (nao informado). */
  consentAds: z.boolean().nullable().default(null),
});

export const capiSendRequestSchema = z
  .object({
    /** ID unico do pedido = jobId. Recomendado: `${brandId}:${event_id}`. */
    requestId: z.string().min(1).max(200),
    tenantId: z.string().uuid(),
    brandId: z.string().uuid(),
    /** ID interno do jogador na API (vai para o log). */
    playerId: z.string().min(1).max(128),
    /** player_id da casa (contrato v1): base do external_id. */
    externalPlayerId: z.string().min(1).max(128),
    source: z.enum(["cadastro", "deposito"]),
    event: z.object({
      /** event_id do contrato: vira o event_id da Meta (deduplicacao com o Pixel do navegador). */
      eventId: z.string().min(1).max(128),
      occurredAt: iso,
      /** Quando o CRM recebeu o evento (frescor). */
      receivedAt: iso,
      /** Ordem do deposito do jogador (1 = FTD). Obrigatorio em "deposito". */
      depositSeq: z.number().int().min(1).optional(),
      amount: decimalString.optional(),
      currency: currencyCode.optional(),
      /** Valor para a Meta quando a moeda nao e ISO 4217 (ex.: USDT): a API converte. */
      metaValue: z.object({ amount: decimalString, currency: z.string().regex(/^[A-Z]{3}$/) }).optional(),
      /** extra.page_url do evento. */
      pageUrl: z.string().url().max(2000).optional(),
    }),
    user: capiUserSchema.optional(),
    /** `user` criptografado (JSON) com a chave do CRM. Tem precedencia sobre `user`. */
    userEnc: z.string().optional(),
    flags: capiFlagsSchema.prefault({}),
    /** Botao "Enviar evento de teste": sai com o test_event_code da casa. */
    teste: z.boolean().default(false),
    /** "Reenviar" do log: permite tentar de novo um evento que terminou em erro (nunca um ja enviado). */
    reenvio: z.boolean().default(false),
    createdAt: iso,
  })
  .superRefine((r, ctx) => {
    if (r.source === "deposito") {
      if (!r.event.depositSeq) ctx.addIssue({ code: "custom", path: ["event", "depositSeq"], message: "obrigatorio em deposito" });
      if (!r.event.amount || !r.event.currency) ctx.addIssue({ code: "custom", path: ["event", "amount"], message: "amount e currency obrigatorios em deposito" });
    }
  });
export type CapiSendRequest = z.infer<typeof capiSendRequestSchema>;
export type CapiSendRequestInput = z.input<typeof capiSendRequestSchema>;

// ---------------------------------------------------------------------------------------------- log (servico -> API)

export const SUPPRESSION_REASONS = [
  "pixel_desligado",
  "menor_de_idade",
  "autoexclusao",
  "opt_out_ads",
  "sem_consentimento_ads",
  "evento_atrasado",
  "historico",
  "evento_nao_mapeado",
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export type CapiLogStatus = "enviado" | "erro" | "suprimido" | "retentando";

export interface CapiLogEvent {
  type: "capi.log";
  /** Unico por (requestId, eventName, tentativa). */
  logId: string;
  requestId: string;
  tenantId: string;
  brandId: string;
  playerId: string;
  /** event_id do contrato (= event_id enviado a Meta). */
  sourceEventId: string;
  source: "cadastro" | "deposito" | "desconhecido";
  /** Evento Meta (Purchase, FTD...) ou null quando suprimido antes do mapeamento. */
  eventName: string | null;
  status: CapiLogStatus;
  /** Motivo de supressao ou de erro (curto, sem dado pessoal). */
  motivo?: string;
  errorCode?: string;
  attempts: number;
  teste: boolean;
  eventsReceived?: number;
  fbtraceId?: string;
  metaMessages?: string[];
  at: string;
}
