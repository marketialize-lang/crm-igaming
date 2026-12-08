import type { MultiChannelFields } from "./channels";
import type {
  ApiKeyCreated,
  ApiKeySummary,
  BoardResponse,
  Brand,
  BrandSettings,
  DashboardSummary,
  IngestStatus,
  Locale,
  Paginated,
  PlayerCard,
  PlayerDetail,
  PlayerFilters,
  Role,
  SessionUser,
  Temperature,
  WsServerMessage,
} from "@crm/shared/browser";

export interface FieldMappingRule {
  from: string;
  to: string;
  transform?: "cents_to_decimal" | "unix_to_iso" | "lowercase" | "status_map";
  map?: Record<string, string>;
}

export interface ConnectionTestResult {
  ok: boolean;
  mapped: Record<string, unknown>;
  errors: { path: string; message: string }[];
}

export interface IntegrationValidationResult {
  brandId: string;
  windowDays: number;
  score: number;
  timezone: string;
  currency: string;
  totals: { events: number; accepted: number; rejected: number };
  eventTypes: { type: string; count: number; rejected: number }[];
  reports: { reportType: string; arrived: boolean; events: number; limitedFeatures: string[] }[];
  missingRequiredEvents: string[];
  missingRecommendedEvents: string[];
  duplicates: { eventIds: number; transactions: number };
  delayedEvents: number;
  currencyIssues: { mismatched: number; missing: number };
  timezoneIssues: { rejectedTimestamp: number; acceptedWithoutOffset: number };
  requiredFields: { field: string; count: number }[];
}

export type SpreadsheetReport = "players" | "deposits" | "withdrawals" | "bets_ggr" | "bonuses" | "payment_transactions";
export interface SpreadsheetMappingRule { from: string; to: string }
export interface SpreadsheetSuggestion {
  reportType: SpreadsheetReport; headers: string[]; rules: SpreadsheetMappingRule[];
  preview: Record<string, unknown>[]; rowCount: number; aiUsed: boolean; mappingReused: boolean; fields: string[];
}
export interface SpreadsheetImportResult {
  reportType: SpreadsheetReport; rowCount: number; accepted: number; duplicate: number; rejected: number;
  rejectedRows: { row: number; status: string; reason: string | null }[];
  duplicateRows: { row: number; status: string; reason: string | null }[];
}
export interface PixelSetupState {
  configured: boolean; publicKey: string | null; origins: string[]; recordingUntil: string | null; snippet: string | null;
  funnel: { views: number; signups: number; logins: number; unconfirmed_deposits: number; confirmed_deposits: number };
  recordingHints: { event_id: string; page_path: string; selector_hint: { tag: string; marker: string | null; fieldNames: string[] } | null; occurred_at: string }[];
}
export interface SpreadsheetUrlSchedule { id: string; reportType: SpreadsheetReport; filename: string; intervalSeconds: number; active: boolean; nextRunAt: string; lastRunAt: string | null; lastStatus: "ok" | "failed" | null; lastError: string | null; lastResult: { accepted: number; duplicate: number; rejected: number; rejectedRows: { row: number; reason: string }[] } }

export interface EventLogItem {
  id: string;
  eventId: string;
  type: string;
  status: IngestStatus | "processed" | "failed";
  reason?: string | null;
  receivedAt: string;
  occurredAt: string;
  playerId: string;
}

export interface UserItem {
  id: string;
  name: string;
  email: string;
  role: Role;
  brandIds: string[] | "all";
  createdAt: string;
  lastLoginAt: string | null;
}

export interface CreatedUser extends UserItem {
  tempPassword: string;
}

/** Interface unica de dados do painel. Implementacoes: API real (api.ts) e mock (mock.ts). */
export interface DataSource {
  readonly mode: "api" | "mock";
  // autenticacao
  login(email: string, password: string, totp?: string): Promise<SessionUser>;
  logout(): Promise<void>;
  me(): Promise<SessionUser>;
  updateMe(patch: { locale?: Locale; name?: string }): Promise<SessionUser>;
  // casas
  listBrands(): Promise<Brand[]>;
  createBrand(input: { name: string; settings?: Partial<BrandSettings> }): Promise<Brand>;
  updateBrand(id: string, input: { name?: string; settings?: Partial<BrandSettings> }): Promise<Brand>;
  cloneBrand(id: string, name: string): Promise<Brand>;
  // integracao
  listApiKeys(brandId: string): Promise<ApiKeySummary[]>;
  createApiKey(brandId: string, input: { name: string; allowedIps?: string[] }): Promise<ApiKeyCreated>;
  revokeApiKey(brandId: string, keyId: string): Promise<void>;
  getFieldMapping(brandId: string): Promise<{ rules: FieldMappingRule[] }>;
  putFieldMapping(brandId: string, rules: FieldMappingRule[]): Promise<{ rules: FieldMappingRule[] }>;
  connectionTest(brandId: string, sample: unknown): Promise<ConnectionTestResult>;
  validateIntegration(brandId: string): Promise<IntegrationValidationResult>;
  getSpreadsheetMappings(brandId: string): Promise<{ mappings: { reportType: SpreadsheetReport; rules: SpreadsheetMappingRule[] }[] }>;
  suggestSpreadsheetMapping(brandId: string, input: { reportType: SpreadsheetReport; filename: string; contentBase64: string; language: Locale; agentId?: string }): Promise<SpreadsheetSuggestion>;
  saveSpreadsheetMapping(brandId: string, input: { reportType: SpreadsheetReport; rules: SpreadsheetMappingRule[]; sourceHeaders: string[] }): Promise<{ saved: boolean }>;
  importSpreadsheet(brandId: string, input: { reportType: SpreadsheetReport; filename: string; contentBase64: string; rules?: SpreadsheetMappingRule[]; confirm: true }): Promise<SpreadsheetImportResult>;
  getSpreadsheetSchedules(brandId: string): Promise<{ schedules: SpreadsheetUrlSchedule[] }>;
  createSpreadsheetSchedule(brandId: string, input: { reportType: SpreadsheetReport; filename: string; url: string; rules: SpreadsheetMappingRule[]; intervalSeconds: number }): Promise<SpreadsheetUrlSchedule>;
  deleteSpreadsheetSchedule(brandId: string, scheduleId: string): Promise<void>;
  getPixelSetup(brandId: string): Promise<PixelSetupState>;
  configurePixel(brandId: string, input: { origins: string[]; recordingMinutes?: number }): Promise<{ configured: boolean; publicKey: string; origins: string[]; recordingUntil: string | null; snippet: string }>;
  listEvents(brandId: string, params: { status?: string; type?: string; cursor?: string | null }): Promise<Paginated<EventLogItem>>;
  reprocessEvent(brandId: string, eventId: string): Promise<void>;
  // kanban e jogadores
  getBoard(filters: PlayerFilters, perColumn?: number): Promise<BoardResponse>;
  getColumn(temperature: Temperature, filters: PlayerFilters, cursor: string | null): Promise<Paginated<PlayerCard>>;
  listPlayers(filters: PlayerFilters, cursor: string | null, limit?: number): Promise<Paginated<PlayerCard>>;
  getPlayer(id: string): Promise<PlayerDetail>;
  revealPhone(id: string): Promise<{ phone: string }>;
  patchPlayer(id: string, patch: { tags?: string[]; assigneeId?: string | null }): Promise<PlayerDetail>;
  addNote(id: string, text: string): Promise<void>;
  movePlayer(id: string, temperature: Temperature, lock: boolean): Promise<PlayerCard>;
  exportPlayers(filters: PlayerFilters): Promise<void>;
  // dashboard
  dashboard(params: { brandId?: string; from?: string; to?: string; timezone?: string }): Promise<DashboardSummary>;
  // usuarios
  listUsers(): Promise<UserItem[]>;
  createUser(input: { name: string; email: string; role: Role; brandIds: string[] | "all" }): Promise<CreatedUser>;
  updateUser(id: string, patch: Partial<Pick<UserItem, "name" | "role" | "brandIds">>): Promise<UserItem>;
  // tempo real
  subscribe(handler: (msg: WsServerMessage) => void): () => void;
  subscribeRealtimeStatus?(handler: (status: "connecting" | "connected" | "reconnecting" | "disconnected") => void): () => void;
  // senha
  changePassword(currentPassword: string, newPassword: string): Promise<void>;
  // teste gratis e licenca
  signup(input: SignupInput): Promise<SignupStarted>;
  verifySignup(input: SignupInput, code: string): Promise<SignupVerified>;
  resendSignupCode(input: SignupInput): Promise<SignupStarted>;
  license(): Promise<LicenseStatus>;
  uploadLicense(content: string): Promise<LicenseStatus>;
  // fase 2
  listWaAccounts(brandId?: string): Promise<WaAccount[]>;
  createWaAccount(input: WaAccountInput): Promise<WaAccount>;
  updateWaAccount(id: string, patch: Partial<Pick<WaAccount, "label" | "enabled" | "dailyLimit" | "agentIds">>): Promise<WaAccount>;
  /** Plugin QR: gerar novo QR / desconectar e apagar a sessao (comandos account.connect / account.logout). */
  waAccountAction(id: string, action: "connect" | "logout"): Promise<void>;
  /** QR atual (so settings.manage; expira em ~60 s; nunca gravado). text = conteudo do QR (o painel desenha); image = pronto (mock). */
  waQr(id: string): Promise<WaQr>;
  listTemplates(brandId?: string): Promise<MessageTemplate[]>;
  saveTemplate(t: Omit<MessageTemplate, "id" | "updatedAt" | "status"> & { id?: string }): Promise<MessageTemplate>;
  listBonuses(brandId?: string): Promise<Bonus[]>;
  saveBonus(b: Omit<Bonus, "id" | "stats"> & { id?: string }): Promise<Bonus>;
  listJourneys(brandId?: string): Promise<Journey[]>;
  journeyLibrary(): Promise<JourneyTemplate[]>;
  saveJourney(j: { id?: string; brandId: string; name: string; definition: JourneyDefinition; libraryKey?: string | null }): Promise<Journey>;
  setJourneyStatus(id: string, status: Journey["status"]): Promise<Journey>;
  automationState(brandId?: string): Promise<AutomationState[]>;
  setPauseAll(brandId: string, paused: boolean): Promise<AutomationState>;
  listCampaigns(brandId?: string): Promise<Campaign[]>;
  estimateAudience(input: { brandId: string; temperatures: Temperature[]; source?: string | null }): Promise<{ size: number }>;
  createCampaign(input: CampaignInput): Promise<Campaign>;
  listConversations(params: { brandId?: string; team?: TeamKind; mine?: boolean; status?: "open" | "closed"; from?: string; to?: string }): Promise<Conversation[]>;
  conversationMessages(id: string): Promise<ConversationMessage[]>;
  playerConversation(playerId: string): Promise<{ conversation: Conversation | null; messages: ConversationMessage[] }>;
  sendMessage(conversationId: string, text: string): Promise<ConversationMessage>;
  assignConversation(conversationId: string, userId: string | null): Promise<Conversation>;
  listTeams(brandId?: string): Promise<Team[]>;
  updateTeam(id: string, patch: Partial<Pick<Team, "routing" | "name">>): Promise<Team>;
  transferPortfolio(input: { fromUserId: string; toUserId: string; team?: TeamKind }): Promise<{ moved: number }>;
  createTeam(input: { name: string; kind: TeamKind; languages: string[] }): Promise<Team>;
  setTeamMembers(id: string, userIds: string[]): Promise<Team>;
  listAgents(): Promise<UserLite[]>;
  markConversationRead(id: string): Promise<void>;
  // seguranca (2FA TOTP)
  twoFactorSetup(): Promise<TwoFactorSetup>;
  twoFactorEnable(code: string): Promise<{ recoveryCodes: string[] }>;
  twoFactorDisable(password: string, code: string): Promise<void>;
  // vendedor: testes gratis da instancia hospedada
  vendorTrials(): Promise<VendorTrial[]>;
  vendorExtendTrial(tenantId: string, days: number): Promise<{ trialEndsAt: string }>;
  vendorPurgeTrial(tenantId: string): Promise<void>;
  vendorLeadsCsv(): Promise<void>;
  productOwnerAccess(): Promise<{ enabled: true; scope: "product_owner" }>;
  productOwnerOverview(period: { from: string; to: string; timezone: string }): Promise<ProductOwnerOverview>;
  productOwnerCreateSale(input: { companyName: string; customerName: string; country: string; trialSignupId?: string | null }): Promise<{ id: string }>;
  productOwnerTransition(saleId: string, action: ProductOwnerSaleAction): Promise<{ ok: true }>;
}

export interface ProductOwnerSale {
  id: string; trialSignupId: string | null; companyName: string; customerName: string; country: string;
  currency: string | null; amount: string | null; paymentStatus: "pending" | "confirmed";
  paymentConfirmedAt: string | null; licenseStatus: "pending" | "issued" | "delivered" | "installed";
  licenseIssuedAt: string | null; licenseDeliveredAt: string | null; installationConfirmedAt: string | null; createdAt: string;
}
export type ProductOwnerSaleAction =
  | { action: "confirm_payment"; amount: number; currency: string; reference: string }
  | { action: "issue_license" } | { action: "deliver_license" } | { action: "confirm_installation" };
export interface ProductOwnerOverview {
  refreshedAt: string;
  selectedPeriod: { from: string; to: string; timezone: string };
  sources: { trials: string | null; sales: string; revenue: string };
  metrics: { leadsCreated: number | null; trialsStarted: number | null; activeTrials: number | null; salesConfirmed: number; licensesDelivered: number; conversion30d: number | null; conversionCohortSize: number; conversionCount: number };
  revenueByCurrency: { currency: string; amount: string; count: number }[];
  countries: { country: string; trials: number; sales: number; delivered: number }[];
  daily: { date: string; country: string | null; trials: number; sales: number; licenses: number }[];
  recentActivity: { id: string; kind: string; country: string | null; at: string | Date | null; company: string | null }[];
  trialOptions: { id: string; company: string | null; country: string | null; verifiedAt: string | Date }[];
  sales: ProductOwnerSale[]; trialSignupAvailable: boolean; trialManagementAvailable: boolean;
}

// ---------------------------------------------------------------------------
// Teste gratis e licenca (endpoints do B1: POST /signup, POST /signup/verify, GET /signup/notice,
// GET /plan/status, POST /license { key }). O adaptador em api.ts converte para os formatos abaixo.
// ---------------------------------------------------------------------------
export interface SignupInput {
  company: string;
  name: string;
  email: string;
  password: string;
  country: string; // ISO-3166 alfa-2
  currency: string;
  timezone: string;
  locale: Locale;
  dataMode: "sample" | "connect"; // "dados de exemplo" ou "conectar minha casa"
  acceptTerms: boolean;
  /** Ciente de que, no teste hospedado, os dados ficam no servidor do fornecedor (exigido pela API). */
  acknowledgeHostedData: boolean;
}
export interface SignupVerified {
  user: SessionUser;
  /** "Conectar minha casa": chave criada no cadastro (segredo mostrado uma unica vez). */
  apiKey?: { publicKey: string; secret: string; webhookUrl: string };
  sampleEvents?: number;
}
export interface SignupStarted {
  email: string;
  /** Segundos ate poder reenviar o codigo. */
  resendInSec: number;
  /** So no modo demonstracao: o codigo aparece na tela (nunca em producao). */
  devCode?: string;
  /** Validade do codigo em minutos. */
  expiresInMinutes?: number;
}
export interface LicenseModule {
  key: string;
  active: boolean;
}
/** Modulos premium (mesma lista da API: license-format.ts PREMIUM_MODULES). O nucleo (Kanban, WhatsApp, reguas, campanhas) vem sempre. */
export const PREMIUM_MODULES = ["influencers_advanced", "money_layer", "team_commission", "ai_assist", "quality", "cross_brand"] as const;
export interface LicenseStatus {
  /** demo = instalacao sem licenca (so casas de demonstracao). */
  plan: "trial" | "licensed" | "expired" | "demo";
  trialEndsAt: string | null;
  daysLeft: number | null;
  readOnly: boolean;
  brandsUsed: number;
  brandsLimit: number | null; // null = ilimitado
  modules: LicenseModule[];
  validUntil: string | null; // null = vitalicia
  licensee: string | null;
  licenseId: string | null;
  sales: { email?: string; whatsapp?: string; url?: string };
  /** Teste hospedado: quando os dados serao apagados (fim da carencia de somente leitura). */
  purgeAt?: string | null;
  /** Servidor proprio: ID desta instalacao (o dono envia ao fornecedor para receber a licenca). */
  installationId?: string;
  /** Licenca carregada mas invalida (assinatura, outra instalacao...). */
  licenseError?: string | null;
  /** Instancia de teste hospedada do vendedor (so nela existe o painel "Testes gratis"). */
  hosted?: boolean;
  /** Versao do sistema instalada neste servidor (para atualizar com infra/update.sh). */
  version?: string;
}

// ---------------------------------------------------------------------------
// Fase 2 — WhatsApp, modelos, bonus, reguas, campanhas, conversas, equipes
// Formatos do painel; o adaptador em api.ts converte de/para a API (apps/api/README.md).
// Reguas usam a MESMA definicao da API (journey-def.ts): gatilho + passos em portugues.
// ---------------------------------------------------------------------------
export type WaProvider = "cloud" | "simulated" | `plugin:${string}`;
export interface WaAccount {
  id: string;
  brandId: string;
  provider: WaProvider;
  label: string;
  phoneNumber: string;
  enabled: boolean;
  dailyLimit: number;
  agentIds: string[];
  status: "connected" | "pending" | "disconnected" | "restricted";
  health: { sentToday: number; deliveredRate: number | null; readRate: number | null; replyRate: number | null; quality: "green" | "yellow" | "red" | null; tier: string | null; lastError: string | null };
  riskAcceptedAt: string | null;
  createdAt: string;
}
export interface WaQr {
  image: string | null;
  text?: string | null;
  expiresAt: string | null;
}
export interface WaAccountInput {
  brandId: string;
  provider: WaProvider;
  label: string;
  phoneNumber: string;
  dailyLimit: number;
  agentIds?: string[];
  cloud?: { phoneNumberId: string; wabaId: string; accessToken: string };
  riskAcceptance?: { termsVersion: string };
}
export const TEMPLATE_LANGS = ["pt-BR", "en", "zh-CN", "es"] as const;
export type TemplateLang = (typeof TEMPLATE_LANGS)[number];
export type LangText = Partial<Record<TemplateLang, string>>;
export interface MessageTemplate {
  id: string;
  brandId: string | null; // null = todas as casas (so no mock; na API cada modelo e de uma casa)
  name: string;
  category: "marketing" | "utility" | "service";
  /** approved = ligado a um modelo aprovado da Meta; local = texto interno (simulado/QR e atendimento). */
  status: "approved" | "pending" | "rejected" | "local";
  bodies: LangText;
  media: { type: "image"; aiMediaId: string } | { type: "image"; url: string } | { type: "video" | "document"; url: string } | null;
  updatedAt: string;
}
export const TEMPLATE_VARS = ["nome", "bonus", "codigo_bonus", "valor_ultimo_deposito", "dias_sem_depositar", "link", "casa", "atendente"] as const;
export interface Bonus {
  id: string;
  brandId: string;
  name: string;
  type: "deposit" | "cashback" | "free_spins" | "free_bet" | "other" | "free_rounds";
  /** Tipo free_rounds (rodadas gratis em jogo de cost_games). */
  freeRounds?: { gameId: string; rounds: number; valuePerRound: string } | null;
  amount?: string | null;
  amountCurrency?: string | null;
  value: string; // "100%", "50 rodadas", "R$ 20"
  code: string;
  validUntil: string | null;
  rules: string;
  active: boolean;
  stats: { offered: number; depositedAfter: number; revenueBase: string };
}

// ---------- reguas (definicao igual a da API) ----------
export const JOURNEY_TRIGGERS = ["cadastro", "primeiro_deposito", "deposito", "deposito_iniciado", "temperatura", "saque_pago", "ritmo_atrasado"] as const;
export type JourneyTriggerType = (typeof JOURNEY_TRIGGERS)[number];
export type JourneyCondition =
  | { type: "sem_deposito_desde_entrada" }
  | { type: "deposito_pendente" }
  | { type: "temperatura_em"; values: Temperature[] }
  | { type: "depositos_no_maximo"; n: number }
  | { type: "sem_contato_ha_horas"; hours: number }
  | { type: "lucro_real_30d"; min?: string; max?: string };
export type JourneyStep =
  | { type: "esperar"; minutes: number }
  | { type: "condicao"; check: JourneyCondition }
  | { type: "mensagem"; body: LangText; templateId?: string | null; bonusId?: string | null; linkUrl?: string | null; informational?: boolean } & MultiChannelFields
  | { type: "tarefa"; title: string; dueMinutes?: number }
  | { type: "atribuir"; mode: "roleta" | "usuario"; userId?: string; queue?: "conversao" | "manutencao" }
  | { type: "tag"; add?: string[]; remove?: string[] };
export interface JourneyDefinition {
  trigger: { type: JourneyTriggerType; to?: Temperature[] };
  steps: JourneyStep[];
  /** Disparo inteligente: prioriza janelas gratis / so envia marketing com retorno esperado. */
  smart?: { prioritizeFreeWindows?: boolean; onlyExpectedReturn?: { enabled: boolean; factor?: number } };
}
export interface Journey {
  id: string;
  brandId: string;
  name: string;
  status: "active" | "paused" | "draft" | "archived";
  definition: JourneyDefinition | null;
  version: number;
  versions: { version: number; at: string; by: string | null }[];
  stats: { entered: number; running: number; completed: number; converted: number; revenueBase: string } | null;
  libraryKey: string | null;
  updatedAt: string;
}
export interface JourneyTemplate {
  key: string;
  name: Record<string, string>;
  description: Record<string, string>;
  definition: JourneyDefinition;
}
export interface AutomationState {
  brandId: string;
  paused: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
}

// ---------- campanhas ----------
export interface Campaign {
  id: string;
  brandId: string;
  name: string;
  status: "draft" | "scheduled" | "running" | "paused" | "done" | "cancelled";
  audience: { temperatures: Temperature[]; source?: string | null; size: number | null };
  templateId: string | null;
  bonusId: string | null;
  controlPct: number;
  scheduledAt: string | null;
  createdAt: string;
  report: {
    /** Grupo de teste (intencao de tratar) e grupo de controle. */
    targeted: number;
    control: number;
    sent: number;
    /** Nao enviadas por regra: suprimidas (opt-out, autoexclusao, limite...) + bloqueadas pelo gateway. */
    notSent?: number;
    delivered: number;
    read: number;
    clicked: number;
    deposited: number;
    depositedTestPct: number | null;
    depositedControlPct: number | null;
    revenueBase: string;
    /** Diferenca de conversao teste - controle, em pontos percentuais. */
    upliftPp: number | null;
    /** Dinheiro a mais por causa da campanha (por jogador teste - controle x tamanho do teste). */
    incrementalBase: string | null;
    windowDays: number;
  } | null;
}
export interface CampaignInput {
  brandId: string;
  name: string;
  temperatures: Temperature[];
  source?: string | null;
  templateId: string;
  aiDraft?: { id: string; channel: "email" | "webpush" | "popup" | "whatsapp"; variants: Record<string, { subject?: string; text: string }> };
  aiMediaId?: string;
  bonusId: string | null;
  linkUrl?: string | null;
  controlPct: number;
  scheduledAt: string | null;
  smart?: { prioritizeFreeWindows?: boolean; onlyExpectedReturn?: { enabled: boolean; factor?: number } };
  /** Multicanal (canais em ordem, so gratis, assunto, modelo de e-mail) e texto dos canais gratis. */
  multi?: MultiChannelFields & { channelBody?: LangText };
}

// ---------- conversas e equipes ----------
export type TeamKind = "conversion" | "retention";
export interface Conversation {
  id: string;
  brandId: string;
  playerId: string | null;
  playerName: string | null;
  phoneMasked: string | null;
  temperature: Temperature | null;
  team: TeamKind;
  assignee: { id: string; name: string } | null;
  accountLabel: string | null;
  lastMessageAt: string;
  lastText: string | null;
  unread: number;
  status: "open" | "closed";
  /** Janela de atendimento de 24h (desde a ultima mensagem do jogador). */
  windowOpenUntil: string | null;
  optOut: boolean;
}
export interface ConversationMessage {
  id: string;
  direction: "in" | "out";
  text: string;
  at: string;
  status: "queued" | "sent" | "delivered" | "read" | "failed" | "suppressed" | null;
  author: string | null;
  auto: boolean;
  optOut?: boolean;
}
export interface TeamMember {
  id: string;
  name: string;
  languages: string[];
  active: boolean;
  /** Jogadores na carteira (null = nao informado). */
  portfolio: number | null;
  contactedToday: number | null;
  lastAssignedAt?: string | null;
}
export interface Team {
  id: string;
  kind: TeamKind;
  name: string;
  /** A API distribui pela roleta (quem recebeu ha mais tempo), filtrando pelos idiomas/paises da equipe. */
  routing: "round_robin" | "by_language" | "by_load";
  languages: string[];
  members: TeamMember[];
  queue: number | null;
  convertedToday: number | null;
}
export interface UserLite {
  id: string;
  name: string;
  timezone?: string | null;
}

// ---------- seguranca (2FA) e vendedor ----------
export interface TwoFactorSetup {
  secret: string;
  otpauthUrl: string;
}
export interface VendorTrial {
  tenantId: string;
  company: string;
  contactName: string | null;
  email: string | null;
  country: string | null;
  locale: string | null;
  starter: "sample" | "connect" | null;
  createdAt: string;
  trialEndsAt: string;
  purgeAfter: string;
  status: "active" | "expired";
  daysLeft: number;
  extendedDays: number;
  realBrandConnected: boolean;
  players: number;
}

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}
