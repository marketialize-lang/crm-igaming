/**
 * Contrato API <-> gateway de WhatsApp (ver docs/CONTRATO-WHATSAPP.md). Fonte da verdade dos formatos,
 * usada pela API (produtor de pedidos/comandos, consumidor de eventos) e pelo gateway.
 *
 * Filas (BullMQ, mesmo Redis da API):
 *   wa-send     API -> gateway   SendRequest           (1 job por mensagem; jobId = requestId)
 *   wa-control  API -> gateway   ControlCommand        (contas, pausa, politicas, templates, QR)
 *   wa-events   gateway -> API   GatewayEvent          (status, mensagens recebidas, opt-out, saude)
 * Opcional: os mesmos GatewayEvent tambem via HTTP (POST assinado) para a API.
 */
import { z } from "zod";

export const WA_QUEUES = {
  send: "wa-send",
  control: "wa-control",
  events: "wa-events",
} as const;

/** Categoria define quais regras valem (marketing e utility: todas; service: resposta do atendente na janela de 24h). */
export const WA_CATEGORIES = ["marketing", "utility", "service"] as const;
export type MessageCategory = (typeof WA_CATEGORIES)[number];

// ---------------------------------------------------------------------------
// Mensagem (o que mandar)
// ---------------------------------------------------------------------------

const templateParam = z.union([
  z.object({ type: z.literal("text"), text: z.string().max(1024) }),
  z.object({ type: z.literal("currency"), code: z.string(), amount1000: z.number().int(), fallback: z.string() }),
  z.object({ type: z.literal("date_time"), fallback: z.string() }),
]);

export const templateMessageSchema = z.object({
  kind: z.literal("template"),
  /** Nome do template aprovado na Meta (Cloud API). */
  name: z.string().min(1).max(512),
  /** Codigo de idioma do template na Meta: pt_BR, en_US, zh_CN, es... */
  language: z.string().min(2).max(10),
  header: z
    .union([
      z.object({ type: z.literal("text"), params: z.array(templateParam).max(1) }),
      z.object({ type: z.enum(["image", "video", "document"]), link: z.string().url(), filename: z.string().optional() }),
    ])
    .optional(),
  bodyParams: z.array(templateParam).max(30).default([]),
  /** Parametros de botoes de URL dinamica (ex.: link rastreavel). index = posicao do botao. */
  buttons: z.array(z.object({ index: z.number().int().min(0).max(9), subType: z.enum(["url", "quick_reply"]), param: z.string().max(2000) })).max(10).default([]),
});

export const textMessageSchema = z.object({
  kind: z.literal("text"),
  text: z.string().min(1).max(4096),
  previewUrl: z.boolean().default(false),
});

export const mediaMessageSchema = z.object({
  kind: z.literal("media"),
  mediaType: z.enum(["image", "video", "audio", "document"]),
  link: z.string().url(),
  caption: z.string().max(1024).optional(),
  filename: z.string().max(240).optional(),
});

export const outboundMessageSchema = z.discriminatedUnion("kind", [templateMessageSchema, textMessageSchema, mediaMessageSchema]);
export type OutboundMessage = z.infer<typeof outboundMessageSchema>;

// ---------------------------------------------------------------------------
// Pedido de envio (API -> gateway, fila wa-send)
// ---------------------------------------------------------------------------

export const recipientSchema = z.object({
  /** Celular E.164. */
  phone: z.string().regex(/^\+\d{6,15}$/),
  /** Fuso do jogador (IANA). Sem fuso do jogador, a API manda o fuso da casa. */
  timezone: z.string().min(1),
  /** Consentimento de WhatsApp registrado (marketing_consent.whatsapp). */
  optInWhatsapp: z.boolean(),
  selfExcluded: z.boolean().default(false),
  /** Trava de risco de jogo responsavel ativa. */
  riskLocked: z.boolean().default(false),
  /** Menor de idade. */
  isMinor: z.boolean().default(false),
  /** Idade confirmada pela casa (KYC/data de nascimento). Com a politica requireAgeVerified, sem isso nao ha marketing (G-5). */
  ageVerified: z.boolean().default(false),
  /**
   * Opt-out registrado NA API (Postgres = fonte da verdade, G-3). O gateway bloqueia se a API OU o cache dele disserem que saiu.
   * A janela de atendimento de 24h NAO vem da API: o gateway usa a ultima mensagem recebida que ELE registrou (G-2).
   */
  optedOutAt: z.string().datetime({ offset: true }).nullable().default(null),
  /** Conta (numero) do atendente responsavel, se houver. */
  assignedAccountId: z.string().nullable().default(null),
});
export type Recipient = z.infer<typeof recipientSchema>;

export const sendRequestSchema = z.object({
  /** ID unico do pedido (a API gera; tambem e o jobId). Idempotente: o mesmo requestId nunca e enviado duas vezes. */
  requestId: z.string().min(1).max(128),
  tenantId: z.string().uuid(),
  brandId: z.string().uuid(),
  /** ID interno do jogador na API. */
  playerId: z.string().min(1).max(128),
  category: z.enum(WA_CATEGORIES),
  recipient: recipientSchema,
  message: outboundMessageSchema,
  /**
   * Texto pronto (variaveis ja preenchidas) para provedores sem templates da Meta (simulado e plugins).
   * Obrigatorio quando `message.kind = "template"` e a casa usa contas que nao sao da Cloud API.
   */
  fallbackText: z.string().max(4096).optional(),
  /** Forcar uma conta (ex.: atendente respondendo pelo proprio numero). */
  accountId: z.string().optional(),
  /** Origem, para relatorios. */
  campaignId: z.string().optional(),
  journeyRunId: z.string().optional(),
  /** Nao enviar antes de / descartar depois de (ISO). */
  notBefore: z.string().datetime({ offset: true }).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  createdAt: z.string().datetime({ offset: true }),
});
export type SendRequest = z.infer<typeof sendRequestSchema>;

// ---------------------------------------------------------------------------
// Contas e politicas (API -> gateway, fila wa-control)
// ---------------------------------------------------------------------------

/** Teto do limite diario por numero, por tipo de provedor (G-7). Cloud segue o tier da Meta; QR/plugin tem teto baixo. */
export const DAILY_LIMIT_CAP: Record<"cloud" | "simulated" | "plugin", number> = { cloud: 100_000, simulated: 100_000, plugin: 1_000 };
export const DAILY_LIMIT_DEFAULT = 250;

/** Credenciais sempre CRIPTOGRAFADAS (formato "v1.iv.tag.ct" de crypto.ts, mesma derivacao HKDF da API). */
export const accountConfigSchema = z.object({
  id: z.string().min(1),
  tenantId: z.string().uuid(),
  brandId: z.string().uuid(),
  /** "cloud" | "simulated" | "plugin:<nome>" (plugins sao servicos separados, registrados no gateway por WA_PLUGINS) */
  provider: z.string().regex(/^(cloud|simulated|plugin:[a-z0-9-]{1,40})$/),
  label: z.string().max(80),
  /** Numero exibido (E.164). */
  phoneNumber: z.string().regex(/^\+\d{6,15}$/),
  enabled: z.boolean().default(true),
  /** Limite de mensagens iniciadas por dia neste numero (marketing + utility). */
  dailyLimit: z.number().int().min(1).max(100_000).default(DAILY_LIMIT_DEFAULT),
  /** Atendentes (usuarios da API) que usam este numero. */
  agentIds: z.array(z.string()).default([]),
  cloud: z
    .object({
      /** So digitos (G-6): vai no caminho da Graph API. */
      phoneNumberId: z.string().regex(/^\d{5,30}$/),
      wabaId: z.string().regex(/^\d{5,30}$/),
      accessTokenEnc: z.string().min(1),
      /** Opcional: segredo do app da Meta por conta (senao, META_APP_SECRET do gateway). */
      appSecretEnc: z.string().optional(),
      apiVersion: z.string().regex(/^v\d{1,3}\.\d{1,2}$/).default("v23.0"),
    })
    .optional(),
  simulated: z
    .object({
      deliverRate: z.number().min(0).max(1).default(0.97),
      readRate: z.number().min(0).max(1).default(0.7),
      replyRate: z.number().min(0).max(1).default(0.15),
      /** Fracao das RESPOSTAS que sao pedido de saida (SAIR/STOP/退订). */
      optOutRate: z.number().min(0).max(1).default(0.05),
      failRate: z.number().min(0).max(1).default(0.02),
      /** Atraso medio (ms) entre cada etapa. */
      latencyMs: z.number().int().min(0).max(600_000).default(1500),
      seed: z.number().int().optional(),
    })
    .optional(),
  /**
   * Aceite de risco registrado (obrigatorio para plugins que declaram requiresRiskAcceptance, ex.: QR Code).
   * A API registra quem aceitou, quando e qual versao do termo.
   */
  riskAcceptance: z
    .object({ acceptedByUserId: z.string().min(1), acceptedAt: z.string().datetime({ offset: true }), termsVersion: z.string().min(1) })
    .optional(),
}).superRefine((a, ctx) => {
  const kind = a.provider.startsWith("plugin:") ? "plugin" : (a.provider as "cloud" | "simulated");
  const cap = DAILY_LIMIT_CAP[kind];
  if (a.dailyLimit > cap) ctx.addIssue({ code: z.ZodIssueCode.too_big, maximum: cap, type: "number", inclusive: true, path: ["dailyLimit"], message: `limite diario maximo para ${kind}: ${cap}` });
  if (a.provider === "cloud" && !a.cloud) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["cloud"], message: "conta cloud exige phoneNumberId, wabaId e accessTokenEnc" });
});
export type AccountConfig = z.infer<typeof accountConfigSchema>;

/**
 * Palavras de saida OBRIGATORIAS (G-1): valem para toda casa e NAO podem ser removidas — a casa so pode acrescentar.
 * Erra para o lado seguro (G-9): na duvida, considera pedido de saida e registra a palavra para o atendente conferir.
 */
export const MANDATORY_OPT_OUT_KEYWORDS = [
  // pt
  "SAIR", "PARAR", "PARE", "CANCELAR", "DESCADASTRAR", "NAO QUERO", "REMOVER",
  // en
  "STOP", "UNSUBSCRIBE", "OPT OUT", "OPTOUT", "CANCEL", "END", "QUIT",
  // es
  "BAJA", "ALTO", "DETENER",
  // zh
  "退订", "取消订阅", "停止", "退出", "TD",
  // hi / fil / id / vi / th / ko
  "BAND", "BAND KARO", "TIGIL", "BERHENTI", "UNREG", "HUY", "TU CHOI", "หยุด", "수신거부",
] as const;
/** Pedido de voltar: NUNCA reativa sozinho (a API registra novo consentimento). A casa pode acrescentar palavras. */
export const MANDATORY_OPT_IN_KEYWORDS = ["VOLTAR", "START", "UNSTOP", "订阅", "ALTA"] as const;
/** Compatibilidade com o nome antigo. */
export const DEFAULT_OPT_OUT_KEYWORDS = MANDATORY_OPT_OUT_KEYWORDS;
export const DEFAULT_OPT_IN_KEYWORDS = MANDATORY_OPT_IN_KEYWORDS;

/**
 * Limites do horario de silencio (G-1): a casa ajusta, mas nao desliga.
 * Inicio entre 19h e 23h, fim entre 6h e 10h (no fuso do JOGADOR) => sempre de 7h a 15h de silencio.
 */
export const QUIET_LIMITS = { startMin: 19, startMax: 23, endMin: 6, endMax: 10 } as const;

const brandPolicyBase = z.object({
  /** Horario de silencio no fuso do JOGADOR: nao envia de quietStart ate quietEnd (padrao 22h-8h). */
  quietStartHour: z.number().int().min(QUIET_LIMITS.startMin).max(QUIET_LIMITS.startMax).default(22),
  quietEndHour: z.number().int().min(QUIET_LIMITS.endMin).max(QUIET_LIMITS.endMax).default(8),
  /** O que fazer no horario de silencio: adiar para o fim do silencio (padrao) ou descartar. */
  quietHoursAction: z.enum(["defer", "drop"]).default("defer"),
  /** Limite de mensagens (marketing + utility) por pessoa por dia, SOMANDO todas as casas do mesmo dono. */
  dailyCapPerPerson: z.number().int().min(1).max(5).default(2),
  /** Palavras EXTRAS de saida/volta (somadas as obrigatorias, nunca substituem). */
  extraOptOutKeywords: z.array(z.string().min(1).max(40)).max(50).default([]),
  extraOptInKeywords: z.array(z.string().min(1).max(40)).max(20).default([]),
  /** Bloquear marketing para quem nao tem idade confirmada pela casa (G-5). */
  requireAgeVerified: z.boolean().default(false),
  /** Se um numero da casa for restringido/banido pela Meta, pausa TODO o marketing da casa ate um humano retomar. Sempre ligado. */
  pauseMarketingOnRestriction: z.literal(true).default(true),
});
export const brandPolicySchema = brandPolicyBase;
/** Para comandos parciais da API: so os campos ajustaveis, com os mesmos limites. Campos desconhecidos sao rejeitados. */
export const brandPolicyPatchSchema = brandPolicyBase.partial().strict();
export type BrandPolicy = z.infer<typeof brandPolicySchema>;

export function effectiveOptOutKeywords(p: BrandPolicy): string[] {
  return [...MANDATORY_OPT_OUT_KEYWORDS, ...p.extraOptOutKeywords];
}
export function effectiveOptInKeywords(p: BrandPolicy): string[] {
  return [...MANDATORY_OPT_IN_KEYWORDS, ...p.extraOptInKeywords];
}


// ---------------------------------------------------------------------------
// BM de disparo (WhatsApp Business Account do proprio dono): conectar, sincronizar numeros/modelos, criar modelo
// ---------------------------------------------------------------------------

/** Credenciais da BM, sempre CRIPTOGRAFADAS (mesmo formato de `accessTokenEnc` das contas). `simulated` = BM de demonstracao (nao fala com a Meta). */
const bmRef = {
  tenantId: z.string().uuid(),
  brandId: z.string().uuid(),
  bmId: z.string().min(1),
  wabaId: z.string().regex(/^\d{5,30}$/),
  accessTokenEnc: z.string().min(1),
  apiVersion: z.string().regex(/^v\d{1,3}\.\d{1,2}$/).default("v23.0"),
  simulated: z.boolean().default(false),
};

export const BM_TEMPLATE_CATEGORIES = ["MARKETING", "UTILITY"] as const;
export const BM_TEMPLATE_LANGUAGES = ["pt_BR", "en", "zh_CN", "es"] as const;
export type BmTemplateCategory = (typeof BM_TEMPLATE_CATEGORIES)[number];
export type BmTemplateLanguage = (typeof BM_TEMPLATE_LANGUAGES)[number];

export const bmSyncCommandSchema = z.object({ type: z.literal("bm.sync"), ...bmRef });
const bmTemplateCreateCommandBaseSchema = z.object({
  type: z.literal("bm.template.create"),
  ...bmRef,
  /** Id do modelo no CRM (volta no evento). */
  templateId: z.string().min(1),
  name: z.string().regex(/^[a-z0-9_]{1,512}$/),
  language: z.enum(BM_TEMPLATE_LANGUAGES),
  category: z.enum(BM_TEMPLATE_CATEGORIES),
  components: z.array(z.record(z.unknown())).min(1).max(8),
  /** PNG aprovado enviado apenas pelo Redis interno para o gateway gerar header_handle temporário da Meta. */
  mediaAsset: z.object({ assetId: z.string().uuid(), pngBase64: z.string().min(4).max(734_000).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/) }).optional(),
});
function refineBmTemplateMedia(v: z.infer<typeof bmTemplateCreateCommandBaseSchema>, ctx: z.RefinementCtx) {
  const imageHeader = v.components.some((c) => c.type === "HEADER" && c.format === "IMAGE");
  if (imageHeader !== !!v.mediaAsset) ctx.addIssue({ code: "custom", path: ["mediaAsset"], message: "header IMAGE requer bytes PNG aprovados e não aceita URL do cliente" });
}
export const bmTemplateCreateCommandSchema = bmTemplateCreateCommandBaseSchema.superRefine(refineBmTemplateMedia);

export const controlCommandSchema = z.discriminatedUnion("type", [
  bmSyncCommandSchema,
  bmTemplateCreateCommandBaseSchema,
  z.object({ type: z.literal("account.upsert"), account: accountConfigSchema }),
  z.object({ type: z.literal("account.remove"), accountId: z.string() }),
  z.object({ type: z.literal("brand.policy"), tenantId: z.string().uuid(), brandId: z.string().uuid(), policy: brandPolicyPatchSchema }),
  /** "Pausar tudo": para marketing e utility da casa (service continua, para o atendimento nao parar). */
  z.object({ type: z.literal("brand.pause"), tenantId: z.string().uuid(), brandId: z.string().uuid(), reason: z.string().max(200), byUserId: z.string().optional() }),
  z.object({ type: z.literal("brand.resume"), tenantId: z.string().uuid(), brandId: z.string().uuid(), byUserId: z.string().optional() }),
  /** Opt-out/opt-in vindo de outro canal (painel, casa). */
  z.object({ type: z.literal("contact.optout"), tenantId: z.string().uuid(), phone: z.string(), source: z.string().max(40) }),
  z.object({ type: z.literal("contact.optin"), tenantId: z.string().uuid(), phone: z.string(), source: z.string().max(40) }),
  /** Busca os templates aprovados na Meta e devolve um evento templates.synced. */
  z.object({ type: z.literal("templates.sync"), accountId: z.string() }),
  /** Plugins de QR: iniciar pareamento / desconectar. */
  z.object({ type: z.literal("account.connect"), accountId: z.string() }),
  z.object({ type: z.literal("account.logout"), accountId: z.string() }),
]).superRefine((v, ctx) => { if (v.type === "bm.template.create") refineBmTemplateMedia(v, ctx); });
export type ControlCommand = z.infer<typeof controlCommandSchema>;

// ---------------------------------------------------------------------------
// Eventos (gateway -> API, fila wa-events e/ou webhook HTTP)
// ---------------------------------------------------------------------------

export const MESSAGE_STATUSES = ["accepted", "sent", "delivered", "read", "failed", "blocked", "deferred", "expired"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/** Motivos de bloqueio (nada foi enviado). */
export const BLOCK_REASONS = [
  "no_opt_in",
  "opted_out",
  "self_excluded",
  "risk_locked",
  "minor",
  "age_unverified",
  "daily_cap",
  "quiet_hours",
  "brand_paused",
  "outside_service_window",
  "no_account_available",
  "account_unavailable",
  "account_capacity",
  "template_required",
  "invalid_request",
  "expired",
] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export type AccountStatus = "connected" | "connecting" | "qr_required" | "disconnected" | "restricted" | "banned" | "disabled";
export type QualityRating = "GREEN" | "YELLOW" | "RED" | "UNKNOWN";

export interface AccountHealth {
  accountId: string;
  tenantId: string;
  brandId: string;
  provider: string;
  phoneNumber: string;
  status: AccountStatus;
  quality: QualityRating;
  /** Tier de limite da Cloud API (ex.: TIER_250, TIER_1K...) quando informado pela Meta. */
  messagingTier: string | null;
  dailyLimit: number;
  sentToday: number;
  deliveredToday: number;
  readToday: number;
  failedToday: number;
  repliesToday: number;
  deliveryRate: number | null;
  readRate: number | null;
  replyRate: number | null;
  lastError: string | null;
  updatedAt: string;
}


export interface BmPhoneNumber {
  phoneNumberId: string;
  /** E.164 */
  phoneNumber: string;
  verifiedName: string | null;
  quality: QualityRating;
  messagingTier: string | null;
  status: AccountStatus;
}
export interface BmTemplateInfo {
  id: string | null;
  name: string;
  language: string;
  status: string;
  category: string;
  components: unknown;
  reason: string | null;
}

interface Base {
  /** ID unico do evento (para a API deduplicar). */
  eventId: string;
  at: string;
  tenantId: string;
  brandId: string;
}

/** Origem de anuncio (referral da Meta). `ctwaClid` identifica o clique; `sourceId` e o ID do anuncio/post. */
export interface InboundReferral {
  ctwaClid: string | null;
  sourceId: string | null;
  sourceType: string | null;
  headline: string | null;
  campaignId?: string | null;
}

export type GatewayEvent =
  | (Base & {
      type: "message.status";
      requestId: string;
      playerId: string;
      accountId: string | null;
      providerMessageId: string | null;
      status: MessageStatus;
      reason?: BlockReason | string;
      errorCode?: string;
      errorDetail?: string;
      /** Para "deferred": quando sera tentado de novo. */
      retryAt?: string;
      campaignId?: string;
      journeyRunId?: string;
      /** Webhook da Meta (`pricing`): cobranca real da mensagem. Ausente quando o provedor nao informa. */
      pricing?: { billable: boolean; category: string; model?: string | null };
    })
  | (Base & {
      type: "message.inbound";
      accountId: string;
      providerMessageId: string;
      fromPhone: string;
      text: string | null;
      mediaType: "image" | "video" | "audio" | "document" | "sticker" | "location" | "button" | "interactive" | null;
      /** ID da mensagem nossa a que ele respondeu (botao/citacao), se houver. */
      replyToProviderMessageId: string | null;
      /** requestId da mensagem nossa a que ele respondeu, quando o gateway souber. */
      replyToRequestId: string | null;
      isOptOut: boolean;
      isOptIn: boolean;
      /** Anuncio Click-to-WhatsApp / CTA que originou a conversa (webhook `referral`). Sem celular nem texto. */
      referral?: InboundReferral;
    })
  | (Base & { type: "contact.opt_out"; phone: string; accountId: string | null; keyword: string; source: "whatsapp" | "control" })
  | (Base & { type: "contact.opt_in_request"; phone: string; accountId: string; keyword: string })
  | (Base & { type: "account.status"; accountId: string; status: AccountStatus; detail: string | null; quality?: QualityRating; messagingTier?: string | null })
  | (Base & { type: "account.health"; health: AccountHealth })
  | (Base & { type: "account.qr"; accountId: string; qr: string; expiresAt: string })
  | (Base & { type: "brand.marketing_paused"; reason: string; accountId: string | null })
  | (Base & { type: "brand.marketing_resumed"; byUserId: string | null })
  /**
   * W-5: a conversa passou de um numero DESLIGADO/REMOVIDO pelo dono para outro numero conectado da mesma casa (o sticky
   * mudou). A janela de 24h NAO e transferida: resposta de service pelo numero novo so depois que a pessoa escrever para ele.
   * Sem celular: so ids. `playerId` = id interno do jogador (o mesmo do pedido de envio).
   */
  | (Base & {
      type: "conversation.transferred";
      playerId: string;
      requestId: string;
      fromAccountId: string;
      toAccountId: string;
      /** "disabled" = numero desligado pelo dono; "removed" = numero removido. */
      reason: "disabled" | "removed";
    })

  /** Resultado de `bm.sync`: token validado e numeros/modelos da WABA. `ok:false` = token invalido/sem permissao (o erro vem sem segredo). */
  | (Base & {
      type: "bm.synced";
      bmId: string;
      ok: boolean;
      error?: string;
      errorCode?: string;
      name: string | null;
      phoneNumbers: BmPhoneNumber[];
      /** null = nao foi possivel listar os modelos (os numeros continuam validos). */
      templates: BmTemplateInfo[] | null;
    })
  /** Resultado de `bm.template.create`: enviado para aprovacao da Meta (PENDING) ou recusado na hora (ok:false + motivo). */
  | (Base & { type: "bm.template_submitted"; bmId: string; templateId: string; ok: boolean; metaTemplateId?: string; status?: string; error?: string; errorCode?: string })
  /** Webhook `message_template_status_update` (a WABA aponta a BM; o API acha o modelo por nome + idioma). */
  | (Base & { type: "bm.template_status"; wabaId: string; name: string; language: string; metaTemplateId: string | null; status: string; reason: string | null })
  | (Base & {
      type: "templates.synced";
      accountId: string;
      templates: { name: string; language: string; status: string; category: string; components: unknown }[];
    });
