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
  login(email: string, password: string): Promise<SessionUser>;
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
  dashboard(params: { brandId?: string; from?: string; to?: string }): Promise<DashboardSummary>;
  // usuarios
  listUsers(): Promise<UserItem[]>;
  createUser(input: { name: string; email: string; role: Role; brandIds: string[] | "all" }): Promise<CreatedUser>;
  updateUser(id: string, patch: Partial<Pick<UserItem, "name" | "role" | "brandIds">>): Promise<UserItem>;
  // tempo real
  subscribe(handler: (msg: WsServerMessage) => void): () => void;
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
  waAccountAction(id: string, action: "connect" | "logout"): Promise<WaAccount>;
  /** QR atual (so settings.manage; expira em ~60 s; nunca gravado). image = data:image/png;base64,... */
  waQr(id: string): Promise<{ image: string | null; expiresAt: string | null }>;
  listTemplates(brandId?: string): Promise<MessageTemplate[]>;
  saveTemplate(t: Omit<MessageTemplate, "id" | "updatedAt" | "status"> & { id?: string }): Promise<MessageTemplate>;
  listBonuses(brandId?: string): Promise<Bonus[]>;
  saveBonus(b: Omit<Bonus, "id" | "stats"> & { id?: string }): Promise<Bonus>;
  listJourneys(brandId?: string): Promise<Journey[]>;
  journeyLibrary(): Promise<JourneyTemplate[]>;
  saveJourney(j: Pick<Journey, "brandId" | "name" | "trigger" | "steps"> & { id?: string; libraryKey?: string | null }): Promise<Journey>;
  setJourneyStatus(id: string, status: Journey["status"]): Promise<Journey>;
  automationState(brandId?: string): Promise<AutomationState[]>;
  setPauseAll(brandId: string, paused: boolean): Promise<AutomationState>;
  listCampaigns(brandId?: string): Promise<Campaign[]>;
  estimateAudience(input: { brandId: string; temperatures: Temperature[]; source?: string | null }): Promise<{ size: number }>;
  createCampaign(input: { brandId: string; name: string; temperatures: Temperature[]; source?: string | null; templateId: string; bonusId: string | null; controlPct: number; scheduledAt: string | null }): Promise<Campaign>;
  listConversations(params: { brandId?: string; team?: TeamKind; mine?: boolean; status?: "open" | "closed" }): Promise<Conversation[]>;
  conversationMessages(id: string): Promise<ConversationMessage[]>;
  playerConversation(playerId: string): Promise<{ conversation: Conversation | null; messages: ConversationMessage[] }>;
  sendMessage(conversationId: string, text: string): Promise<ConversationMessage>;
  assignConversation(conversationId: string, userId: string | null): Promise<Conversation>;
  listTeams(brandId?: string): Promise<Team[]>;
  updateTeam(id: string, patch: Partial<Pick<Team, "routing" | "name">>): Promise<Team>;
  transferPortfolio(input: { fromUserId: string; toUserId: string; team?: TeamKind }): Promise<{ moved: number }>;
}

// ---------------------------------------------------------------------------
// Teste gratis de 7 dias e licenca (endpoints do B1: POST /signup, POST /signup/verify, GET /signup/notice,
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
  updatesUntil: string | null;
  licensee: string | null;
  licenseId: string | null;
  sales: { email?: string; whatsapp?: string; url?: string };
  /** Teste hospedado: quando os dados serao apagados (fim da carencia de somente leitura). */
  purgeAt?: string | null;
  /** Servidor proprio: ID desta instalacao (o dono envia ao fornecedor para receber a licenca). */
  installationId?: string;
  /** Licenca carregada mas invalida (assinatura, outra instalacao...). */
  licenseError?: string | null;
}

// ---------------------------------------------------------------------------
// Fase 2 — WhatsApp, modelos, bonus, reguas, campanhas, conversas, equipes
// (formatos propostos pelo painel; alinhar com docs/CONTRATO-WHATSAPP.md e a API do B1)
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
export const TEMPLATE_LANGS = ["pt-BR", "en", "zh-CN"] as const;
export type TemplateLang = (typeof TEMPLATE_LANGS)[number];
export interface MessageTemplate {
  id: string;
  brandId: string | null; // null = todas as casas
  name: string;
  category: "marketing" | "utility" | "service";
  status: "approved" | "pending" | "rejected" | "local";
  bodies: Partial<Record<TemplateLang, string>>;
  media: { type: "image" | "video" | "document"; url: string } | null;
  buttons: { type: "url" | "quick_reply"; text: string; url?: string }[];
  updatedAt: string;
}
export const TEMPLATE_VARS = ["nome", "bonus", "codigo_bonus", "valor_ultimo_deposito", "dias_sem_depositar", "link", "casa", "atendente"] as const;
export interface Bonus {
  id: string;
  brandId: string;
  name: string;
  type: "deposit" | "cashback" | "free_spins" | "free_bet" | "other";
  value: string; // "100%", "50 rodadas", "R$ 20"
  code: string;
  validUntil: string | null;
  rules: string;
  active: boolean;
  stats: { offered: number; depositedAfter: number; revenueBase: string };
}
export type JourneyTrigger = "temperature_changed" | "registered_no_deposit" | "deposit_pending" | "first_deposit" | "rhythm_overdue" | "birthday" | "withdrawal_paid";
export type JourneyStep =
  | { id: string; kind: "wait"; minutes: number }
  | { id: string; kind: "condition"; check: "deposited" | "clicked" | "replied" | "still_temperature"; value?: string }
  | { id: string; kind: "send"; templateId: string; bonusId?: string | null }
  | { id: string; kind: "task"; text: string }
  | { id: string; kind: "assign"; team: TeamKind }
  | { id: string; kind: "tag"; tag: string };
export interface Journey {
  id: string;
  brandId: string;
  name: string;
  status: "active" | "paused" | "draft";
  trigger: { type: JourneyTrigger; value?: string };
  steps: JourneyStep[];
  version: number;
  versions: { version: number; at: string; by: string }[];
  stats: { entered: number; converted: number; revenueBase: string };
  libraryKey: string | null;
  updatedAt: string;
}
/** Passo sem id (distribui o Omit pela uniao). */
export type JourneyStepDraft = JourneyStep extends infer S ? (S extends { id: string } ? Omit<S, "id"> : never) : never;
export interface JourneyTemplate {
  key: string;
  trigger: Journey["trigger"];
  steps: JourneyStepDraft[];
}
export interface AutomationState {
  brandId: string;
  paused: boolean;
  pausedAt: string | null;
  pausedBy: string | null;
}
export interface Campaign {
  id: string;
  brandId: string;
  name: string;
  status: "draft" | "scheduled" | "running" | "done";
  audience: { temperatures: Temperature[]; source?: string | null; size: number };
  templateId: string;
  bonusId: string | null;
  controlPct: number;
  scheduledAt: string | null;
  createdAt: string;
  report: {
    targeted: number;
    control: number;
    sent: number;
    delivered: number;
    read: number;
    clicked: number;
    deposited: number;
    depositedControlPct: number;
    revenueBase: string;
    bonusCostBase: string;
    upliftPct: number | null;
  } | null;
}
export type TeamKind = "conversion" | "retention";
export interface Conversation {
  id: string;
  brandId: string;
  playerId: string;
  playerName: string | null;
  phoneMasked: string | null;
  temperature: Temperature;
  team: TeamKind;
  assignee: { id: string; name: string } | null;
  accountLabel: string;
  lastMessageAt: string;
  lastText: string;
  unread: number;
  status: "open" | "closed";
  windowOpenUntil: string | null; // janela de atendimento de 24h
}
export interface ConversationMessage {
  id: string;
  direction: "in" | "out";
  text: string;
  at: string;
  status: "queued" | "sent" | "delivered" | "read" | "failed" | null;
  author: string | null;
  auto: boolean;
}
export interface TeamMember {
  id: string;
  name: string;
  languages: string[];
  active: boolean;
  portfolio: number;
  contactedToday: number;
}
export interface Team {
  id: string;
  kind: TeamKind;
  name: string;
  routing: "round_robin" | "by_language" | "by_load";
  members: TeamMember[];
  queue: number;
  convertedToday: number;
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
