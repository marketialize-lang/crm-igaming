/**
 * Tipos compartilhados entre API (apps/api) e painel (apps/web).
 * Endpoints descritos em docs/CONTRATOS-INTERNOS.md.
 * Dinheiro trafega como string decimal + moeda; `amountBase` = convertido para a moeda base do dono.
 */
import type { Temperature, TemperatureRules } from "./temperature.js";

export const LOCALES = ["pt-BR", "en", "zh-CN", "es"] as const;
export type Locale = (typeof LOCALES)[number];

export const ROLES = ["owner", "admin", "manager", "agent", "influencer_manager", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** Permissoes granulares (papel -> permissoes no backend). */
export const PERMISSIONS = [
  "players.read",
  "players.read_full_phone",
  "players.write",
  "players.export",
  "brands.manage",
  "apikeys.manage",
  "users.manage",
  "settings.manage",
  "dashboard.read",
  "audit.read",
  "teams.manage",
  "rg.release",
  "queue.read",
  // Fase 3 — influenciadores e Pixel da Meta
  "influencers.read",
  "influencers.manage",
  "influencers.approve",
  "influencers.pay",
  "pixel.manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface Money {
  amount: string;
  currency: string;
}

export interface SessionUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: Role;
  permissions: Permission[];
  locale: Locale;
  brandIds: string[] | "all";
  timezone?: string;
  /** Moeda base do dono (painel consolidado). */
  baseCurrency: string;
  twoFactorEnabled?: boolean;
  /** Politica do dono exige 2FA e este dono/admin ainda nao ligou: so /auth/me|password|logout|2fa/setup|2fa/enable (403 2fa_setup_required). */
  twoFactorSetupRequired?: boolean;
}

export interface BrandSettings {
  currency: string;
  timezone: string; // IANA, ex.: "America/Sao_Paulo", "Asia/Manila"
  defaultLocale: Locale;
  countries: string[]; // informativo (A1): o operador pode marcar paises da licenca
  /** País principal da operação, usado para agrupar métricas; nunca é inferido dos jogadores. */
  operationCountry?: string | null;
  licenseInfo?: string;
  temperatureRules: TemperatureRules;
  whiteLabel: { displayName: string; logoUrl?: string; primaryColor: string; accentColor: string };
  chineseMetricsMode: boolean; // termos do setor, 万, vermelho = alta
  /** Limiares do selo de valor (total depositado em moeda base). Padrao: 100 / 1000 / 10000. */
  valueTiers?: { prata: number; ouro: number; diamante: number };
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  settings: BrandSettings;
}

export interface ApiKeySummary {
  id: string;
  brandId: string;
  name: string;
  publicKey: string; // brk_live_xxx (vai no cabecalho X-Brand-Key)
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  allowedIps: string[];
}

export interface ConnectionTestItemResult {
  ok: boolean;
  /** Payload after field mapping. For malformed non-object samples, this can be any JSON value. */
  mapped: unknown;
  type?: string;
  reason?: string;
  details?: unknown;
  historical?: boolean;
  fresh?: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  rulesApplied: number;
  /** One result per input event, up to the API batch limit. Empty input has no results and is never successful. */
  results: ConnectionTestItemResult[];
}
/** Retornado UMA unica vez na criacao. O segredo nunca mais e mostrado. */
export interface ApiKeyCreated extends ApiKeySummary {
  secret: string;
  webhookUrl: string;
}

export interface PlayerCard {
  id: string; // id interno
  brandId: string;
  externalId: string; // player_id da casa
  name: string | null;
  phoneMasked: string | null; // ex.: +55 11 9****-8888
  temperature: Temperature;
  temperatureSince: string; // ISO — "tempo na coluna"
  locked: boolean; // movido manualmente e travado
  depositCount: number;
  totalDeposited: Money; // moeda da casa
  totalDepositedBase: string; // moeda base do dono
  lastDepositAt: string | null;
  firstDepositAt: string | null;
  registeredAt: string | null;
  timeToFirstDepositSec: number | null;
  daysSinceLastDeposit: number | null;
  avgIntervalDays: number | null; // ritmo pessoal
  overdueDays: number | null; // quanto passou do ritmo pessoal (>0 = atrasado)
  riskScore: number; // 0-100 (motor de risco unico)
  revenueAtRiskBase: string; // estimativa em moeda base
  valueTier: "bronze" | "prata" | "ouro" | "diamante" | null;
  source: { type: "influencer" | "ad" | "organic" | "unknown"; label: string | null; influencerId: string | null };
  assignee: { id: string; name: string } | null;
  tags: string[];
  incomplete: boolean; // chegou deposito antes do cadastro
  selfExcluded: boolean;
}

export interface BoardColumn {
  temperature: Temperature;
  count: number;
  deltaVsYesterday: number; // variacao de quantidade
  sumDepositedBase: string; // soma em dinheiro (moeda base)
  revenueAtRiskBase: string;
  cards: PlayerCard[];
  nextCursor: string | null;
}

export interface BoardResponse {
  baseCurrency: string;
  generatedAt: string;
  columns: BoardColumn[];
}

export interface PlayerFilters {
  brandId?: string; // omitido = todas as casas permitidas
  temperature?: Temperature[];
  source?: "influencer" | "ad" | "organic" | "unknown";
  influencerId?: string;
  /** Sub-ID do link do influenciador (`ref_sub`). */
  refSub?: string;
  assigneeId?: string;
  country?: string;
  q?: string; // busca por nome, id externo ou final do celular
  minDeposited?: string;
  registeredFrom?: string;
  registeredTo?: string;
  tags?: string[];
}

export type TimelineItem =
  | { kind: "event"; at: string; type: string; summary: string; amount?: Money }
  | { kind: "temperature"; at: string; from: Temperature | null; to: Temperature; manual: boolean }
  | { kind: "note"; at: string; author: string; text: string; noteKind?: "note" | "contact" | "care" | "system" };

export interface PlayerDetail extends PlayerCard {
  email: string | null;
  country: string | null;
  language: string | null;
  totalWithdrawn: Money;
  chargebacks?: Money;
  netDepositedBase?: string;
  kycStatus?: "pendente" | "aprovado" | "rejeitado" | null;
  avgDeposit: Money | null;
  deposits7d: number;
  deposits30d: number;
  pendingDeposits: number;
  utm: Record<string, string>;
  marketingConsent: { whatsapp?: boolean; email?: boolean; sms?: boolean; ads?: boolean };
  timeline: TimelineItem[];
  temperatureHistory: { at: string; temperature: Temperature }[];
  /** Motor 1 (so com permissao profit.read): lucro real do jogador na moeda base. */
  profit?: { currency: string | null; net30d: string; ggr30d: string; royalty30d: string; netTotal: string; days: number };
}

export interface DashboardSummary {
  baseCurrency: string;
  period: { from: string; to: string };
  selectedPeriod: {
    from: string;
    to: string;
    timezone: string;
    deposits: string;
    depositCount: number;
    depositors: number;
    withdrawals: string | null;
    chargebacks: string | null;
    netDeposits: string | null;
    registrations: number;
    firstDeposits: number;
    pendingDeposits: number;
    pendingValue: string;
    avgTimeToFirstDepositSec: number | null;
    secondDeposit: { rate: number | null; withinWindowRate: number | null; eligible: number; returnedCount: number; awaitingCount: number; alert: boolean };
  };
  depositsToday: { value: string; deltaPct: number | null };
  ftdToday: { value: number; deltaPct: number | null };
  registrationsToday: { value: number; deltaPct: number | null };
  netDepositsToday: { value: string; deltaPct: number | null }; // depositos - saques
  pendingDepositsToday: { count: number; valueBase: string };
  revenueAtRiskBase: string;
  depositsByDay: { date: string; valueBase: string; count: number }[];
  temperatureDistribution: { temperature: Temperature; count: number }[];
  funnel: { registered: number; ftd: number; second: number; thirdPlus: number };
  avgTimeToFirstDepositSec: number | null;
  secondDeposit: { rate: number | null; withinWindowRate: number | null; awaitingCount: number; alert: boolean };
  topSources: { label: string; type: "influencer" | "ad" | "organic" | "unknown"; ftd: number; depositedBase: string }[];
  byBrand: { brandId: string; name: string; depositsTodayBase: string; ftdToday: number; depositsPeriodBase: string; ftdPeriod: number }[];
}

/** Mensagens do WebSocket /ws (servidor -> painel). */
export type WsServerMessage =
  | { type: "player.updated"; card: PlayerCard; from: Temperature | null; to: Temperature; depositConfirmed?: boolean; eventType?: string }
  | { type: "player.created"; card: PlayerCard }
  | { type: "metrics.updated"; brandId: string }
  | { type: "deposit.confirmed"; brandId: string; occurredAt: string; amountBase: string | null }
  | { type: "event.ingested"; brandId: string; eventType: string; status: "accepted" | "duplicate" | "rejected" }
  | { type: "audit.alert"; action: string; by: string; at: string }
  | { type: "wa.inbound"; brandId: string; conversationId: string; playerId: string | null; at: string }
  | { type: "wa.message_status"; brandId: string; messageId: string; status: "queued" | "sent" | "delivered" | "read" | "failed"; at: string }
  | { type: "wa.opt_out"; brandId: string; playerId: string | null; at: string }
  | { type: "wa.opt_in_request"; brandId: string; playerId: string | null; at: string }
  | { type: "wa.account"; brandId: string; accountId: string; status: string; at: string }
  | { type: "wa.qr"; brandId: string; accountId: string; qr: string; expiresAt: string }
  | { type: "automation.paused"; brandId: string; by: string; at: string }
  | { type: "automation.resumed"; brandId: string; by: string; at: string };

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}
