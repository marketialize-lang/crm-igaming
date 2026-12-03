"use client";
/** Agente de IA com chave propria, suporte do vendedor. So API real (apps/api/src/ai, apps/api/src/support). */
import { req } from "./http";

export type AiLocale = "pt-BR" | "en" | "zh-CN" | "es";
export type AiProvider = "anthropic" | "openai" | "openai_compat";
export type AiAutonomy = "sugerir" | "aprovar" | "piloto";

export interface AiSettings {
  configured: boolean;
  enabled: boolean;
  provider: AiProvider;
  model: string;
  baseUrl: string | null;
  keyLast4: string | null;
  hasKey: boolean;
  monthlyCapUsd: number;
  spentMonthUsd: number;
  remainingUsd: number;
  autonomy: AiAutonomy;
  pilotDailyCap: number;
  priceInPerMtok: number | null;
  priceOutPerMtok: number | null;
  defaults: { price: { in: number; out: number }; baseUrl: string };
  suggestions: Record<AiProvider, string[]>;
  costIsEstimate: true;
  vendorBaseUrl: string | null;
}
export interface AiSettingsInput {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  baseUrl?: string | null;
  /** So escrita: omitido mantem a atual, "" apaga. */
  apiKey?: string;
  monthlyCapUsd: number;
  autonomy: AiAutonomy;
  pilotDailyCap: number;
  priceInPerMtok?: number | null;
  priceOutPerMtok?: number | null;
}
export interface AiStatus { configured: boolean; autonomy: AiAutonomy; remainingUsd: number; capReached: boolean }
export type TokenAlert = { level: "warning" | "critical" | "exhausted"; createdAt: string };
export type TokenAccount =
  | { source: "estimate"; initial: number; remaining: number; warningPercent: number; criticalPercent: number; providerBlocked: boolean; level: TokenAlert["level"] | null; alerts: TokenAlert[] }
  | { source: "unavailable"; providerBlocked: true; level: "exhausted"; alerts: TokenAlert[] };
export interface AiUsage {
  days: { day: string; brand_id: string | null; brand_name: string | null; agent_id: string | null; agent_name: string | null; fn: string; model: string; tokens: number; cost_usd: number }[];
  top: { fn: string; agent_id: string | null; agent_name: string | null; model: string; tokens: number } | null;
  month: { fn: string; calls: number; input_tokens: number; output_tokens: number; cost_usd: number }[];
  recent: { fn: string; model: string; input_tokens: number; output_tokens: number; cost_usd: number; ok: boolean; created_at: string }[];
}
export interface AiManagerAction {
  title: string;
  why: string;
  kind: "abrir_fila" | "revisar_campanha" | "contatar_jogador" | "criar_campanha" | "ajustar_regua" | "outro";
  link: string | null;
  actionId: string | null;
  status: "sugerida" | "executada" | "bloqueada" | "rejeitada" | null;
  blocked: string[];
  message?: { channel: "whatsapp" | "email" | "sms"; text: string };
}
export interface AiManagerResult { lang: AiLocale; summary: string; actions: AiManagerAction[]; autonomy: AiAutonomy; generatedAt: string }
export interface AiAskResult { lang: AiLocale; answer: string; figures: { label: string; value: string }[]; tools: string[]; refused: boolean }
export interface AiWriteInput { goal: string; tone: "amigavel" | "profissional" | "direto" | "caloroso" | "vip"; channel: "whatsapp" | "email" | "sms" | "push" | "popup"; langs: AiLocale[]; offer?: string }
export interface AiWriteResult { variants: Record<string, { subject?: string; text?: string; blocked: string[] }> }
export interface AiTranslateResult { translation: string; detected: string | null; warnings: string[] }
export interface AiActionDecisionResult { id: string; status: string; result?: { reason?: string; [key: string]: unknown } }

export const aiApi = {
  status: () => req<AiStatus>("GET", "/ai/status"),
  settings: () => req<AiSettings>("GET", "/ai/settings"),
  putSettings: (b: AiSettingsInput) => req<AiSettings>("PUT", "/ai/settings", b),
  test: () => req<{ text: { ok: boolean; error?: string }; image: { ok: boolean; error?: string } }>("POST", "/ai/test"),
  tokenAccount: async () => (await req<{ account: TokenAccount | null }>("GET", "/ai/token-account")).account,
  putTokenAccount: (body: { credit?: number; warningPercent: number; criticalPercent: number }) =>
    req<TokenAccount>("PUT", "/ai/token-account", body),
  usage: () => req<AiUsage>("GET", "/ai/usage"),
  manager: (lang: AiLocale, brandId?: string) => req<AiManagerResult>("POST", "/ai/manager", { lang, ...(brandId ? { brandId } : {}) }),
  ask: (question: string, lang: AiLocale) => req<AiAskResult>("POST", "/ai/ask", { question, lang }),
  write: (b: AiWriteInput) => req<AiWriteResult>("POST", "/ai/write", b),
  translate: (text: string, target: AiLocale, direction: "incoming" | "outgoing") => req<AiTranslateResult>("POST", "/ai/translate", { text, target, direction }),
  approve: (id: string) => req<AiActionDecisionResult>("POST", `/ai/actions/${id}/approve`),
  reject: (id: string) => req<AiActionDecisionResult>("POST", `/ai/actions/${id}/reject`),
};

export interface SupportInfo {
  whatsapp: string | null;
  telegram: string | null;
  email: string | null;
  whatsappUrl: string | null;
  telegramUrl: string | null;
  emailUrl: string | null;
  firstResponseBusinessDays: number | null;
  source: "env" | "panel" | "mixed" | "none";
  canEdit: boolean;
}
export interface SupportTicket {
  id: string;
  subject: string;
  description: string;
  doctorReport: string;
  status: "open" | "closed";
  createdAt: string;
  updatedAt: string;
}
export const supportApi = {
  get: () => req<SupportInfo>("GET", "/support"),
  put: (b: { whatsapp: string; telegram: string; email: string; firstResponseBusinessDays: number | null }) => req<SupportInfo>("PUT", "/support", b),
  tickets: () => req<{ tickets: SupportTicket[] }>("GET", "/support/tickets"),
  createTicket: (b: { subject: string; description: string; doctorReport: string }) => req<SupportTicket>("POST", "/support/tickets", b),
  closeTicket: (id: string) => req<SupportTicket>("PATCH", `/support/tickets/${id}/close`),
};

export type AnalysisKind = "owner_analysis" | "partner_analysis" | "setup_assistance";
export type WorkflowKind = "campaign" | "image" | "operation";
export type CampaignAiChannel = "email" | "webpush" | "popup" | "whatsapp";
export type CustomAgentKind = "copilot" | "support" | AnalysisKind | WorkflowKind | "gamification";
export const AGENT_TOOLS = {
  copilot: ["conversation"], support: ["conversation", "knowledge"],
  owner_analysis: ["dashboard"], partner_analysis: ["influencers"], setup_assistance: ["documentation"],
  campaign: ["campaigns"], image: ["media"], operation: ["operations"], gamification: ["gamification"],
} satisfies Record<CustomAgentKind, string[]>;
export interface CustomAgentInput {
  name: string;
  kind: CustomAgentKind;
  model: string | null;
  instructions: string;
  tools: (typeof AGENT_TOOLS)[CustomAgentKind];
  channels: ("panel" | CampaignAiChannel)[];
  languages: AiLocale[];
  autonomy: Exclude<AiAutonomy, "piloto">;
  dailyTokens: number;
  monthlyTokens: number;
  enabled: boolean;
  brandIds: string[];
}
export type CustomAgent = CustomAgentInput & { id: string; version: number; createdAt: string };
export type AgentChoice = Pick<CustomAgent, "id" | "name" | "kind" | "languages"> & { channels?: CustomAgent["channels"] };
export interface KnowledgeInput {
  brandId: string;
  language: AiLocale;
  title: string;
  answer: string;
  approved: boolean;
}
export type KnowledgeEntry = KnowledgeInput & { id: string };
export type ConversationAgentResult =
  | { kind: "copilot"; summary: string; topic: string; draft: string; autonomy: CustomAgentInput["autonomy"] }
  | { kind: "support"; draft: string; source: { id: string; title: string }; autonomy: CustomAgentInput["autonomy"] }
  | { kind: "handoff" };
export const aiAgentsApi = {
  list: () => req<CustomAgent[]>("GET", "/ai/agents"),
  factory: (brandId: string) => req<{ created: string[]; skipped: string[]; knowledgeTemplates: number }>("POST", "/ai/agents/factory", { brandId }),
  choices: (brandId: string) => req<AgentChoice[]>("GET", `/ai/agents/choices?brandId=${encodeURIComponent(brandId)}`),
  versions: (id: string) => req<CustomAgent[]>("GET", `/ai/agents/${id}/versions`),
  save: (body: CustomAgentInput, id?: string) => req<CustomAgent>(id ? "PATCH" : "POST", id ? `/ai/agents/${id}` : "/ai/agents", body),
  knowledge: (brandId: string) => req<KnowledgeEntry[]>("GET", `/ai/knowledge?brandId=${encodeURIComponent(brandId)}`),
  saveKnowledge: (body: KnowledgeInput, id?: string) => req<KnowledgeEntry>(id ? "PATCH" : "POST", id ? `/ai/knowledge/${id}` : "/ai/knowledge", body),
  conversation: (agentId: string, conversationId: string, language: AiLocale) =>
    req<ConversationAgentResult>("POST", `/ai/agents/${agentId}/conversation`, { conversationId, language }),
  guides: () => req<AgentGuides>("GET", "/ai/agents/guides"),
  health: () => req<AgentHealth>("GET", "/ai/agents/health"),
  houseRules: (brandId: string) => req<HouseRules>("GET", `/ai/agents/house-rules?brandId=${encodeURIComponent(brandId)}`),
  saveHouseRules: (rules: HouseRules) => req<HouseRules>("PUT", "/ai/agents/house-rules", rules),
};

export interface HouseRules { brandId: string; tone: string; brandName: string; supportHours: string; withdrawalPolicy: string; bonusPolicy: string }
export interface AgentGuides {
  manuals: Record<CustomAgentKind, Record<"objective" | "may" | "mustNot" | "handoff" | "format", Record<AiLocale, string>>>;
  examples: Record<CustomAgentKind, Record<AiLocale, { input: string; output: string }[]>>;
}
export interface AgentHealth { provider: "simulated"; agents: { id: string; name: string; kind: CustomAgentKind; passed: number; total: number; guardCasesPassed: number; guardCasesTotal: number; approved: boolean; failedCases: string[]; checkedAt: string }[] }

export type AnalysisResult = {
  summary: string;
  nextSteps: string[];
  facts: Record<string, string | number | boolean | null>;
  period: string | null;
  comparison?: string;
  source: { id: string; href: string; query?: string; brandId?: string };
  exportPath?: string | null;
  /** T28: números do texto conferidos contra as evidências; custo desta execução. */
  check?: { verified: boolean; unverified: string[] };
  run?: { tokens: number; costUsd: string; estimate: boolean };
};
type AnalysisScope = { brandId: string; language: AiLocale };
export const aiAnalysesApi = {
  choices: (brandId: string, kind: AnalysisKind) => req<AgentChoice[]>("GET", `/ai/analyses/choices?brandId=${encodeURIComponent(brandId)}&kind=${kind}`),
  owner: (id: string, body: AnalysisScope & { days: 7 | 14 | 30 }) => req<AnalysisResult>("POST", `/ai/analyses/${id}/owner`, body),
  partner: (id: string, body: AnalysisScope & { partnerId: string; period: string }) => req<AnalysisResult>("POST", `/ai/analyses/${id}/partner`, body),
  setup: (id: string, body: AnalysisScope & { topic: "install" | "connection" | "channels"; question: string }) =>
    req<AnalysisResult>("POST", `/ai/analyses/${id}/setup`, body),
  setupScreen: (id: string, body: AnalysisScope & { question: string; imageBase64: string }) =>
    req<{ summary: string; nextSteps: string[]; stored: false }>("POST", `/ai/analyses/${id}/setup/screen`, body),
};

export type AiCampaignDraft = {
  id: string; status: "pending" | "approved" | "rejected"; channel: CampaignAiChannel;
  variants: Record<string, { subject?: string; text: string }>; autonomy?: "aprovar" | "sugerir";
};
export type AiMediaChannel = "email" | "popup" | "whatsapp" | "bm";
export type ImageRatio = "1:1" | "4:5" | "9:16" | "16:9";
export type ImagePurpose = "bonus" | "campaign" | "popup" | "post";
export type AiMediaAsset = {
  id: string; creativeId: string; version: number; ratio: ImageRatio; purpose: ImagePurpose; language: AiLocale;
  format: "image/png"; channels: AiMediaChannel[]; model: string | null; generationCostUsd: number;
  status: "pending" | "approved" | "rejected" | "superseded"; approvedBy: string | null; approvedByName: string | null; approvedAt: string | null;
  rejectedBy: string | null; rejectedByName: string | null; rejectedAt: string | null; reviewChecklist: { brandIdentity: boolean; prohibitedText: boolean; adultSafe: boolean } | null;
  restoredFrom: string | null; createdAt: string;
};
export type OperationKind = "queue" | "deposits" | "withdrawals" | "events";
export type AiOperationTask = { id: string; kind: OperationKind; evidence: number; status: string; day: string };
export type OperationReview = { summary: string; checkedAt: string; facts: Record<OperationKind, number>; tasks: { id: string; kind: OperationKind; evidence: number; status: string }[] };
export const aiWorkflowsApi = {
  choices: (brandId: string, kind: WorkflowKind) => req<AgentChoice[]>("GET", `/ai/workflows/choices?brandId=${encodeURIComponent(brandId)}&kind=${kind}`),
  draft: (id: string, body: AnalysisScope & { channel: CampaignAiChannel; goal: string; languages: AiLocale[] }) =>
    req<AiCampaignDraft>("POST", `/ai/agents/${id}/campaign-draft`, body),
  approvedDrafts: (brandId: string) => req<AiCampaignDraft[]>("GET", `/ai/campaign-drafts/approved?brandId=${encodeURIComponent(brandId)}`),
  tasks: (brandId: string) => req<AiOperationTask[]>("GET", `/ai/operations/tasks?brandId=${encodeURIComponent(brandId)}`),
  approveDraft: (id: string, approve: boolean) => req<AiCampaignDraft>("POST", `/ai/campaign-drafts/${id}/decision`, { approve }),
  operation: (id: string, body: AnalysisScope) => req<OperationReview>("POST", `/ai/agents/${id}/operations-review`, body),
  gamificationPlan: (id: string, body: AnalysisScope & { goal: string; kind: "challenge" | "tournament"; mechanic: "secure_account" | "read_responsible_play" | "tutorial_completion" | "consecutive_logins"; eligiblePlayers: number; rewardUnitCost: number; budget: number; durationDays: number }) =>
    req<{ title: string; description: string; maximumCost: number; budget: number; remainingBudget: number; withinBudget: boolean; status: "pending_review"; activeMissions: { title: unknown; task: string; budget: string; spent: string; endsAt: string }[] }>("POST", `/ai/agents/${id}/gamification-plan`, body),
  library: (brandId: string, channels?: AiMediaChannel[]) => req<AiMediaAsset[]>("GET", `/ai/media?brandId=${encodeURIComponent(brandId)}${channels?.length ? `&channels=${encodeURIComponent(channels.join(","))}` : ""}`),
  decideMedia: (id: string, approve: boolean, checklist?: { brandIdentity: boolean; prohibitedText: boolean; adultSafe: boolean }) =>
    req<AiMediaAsset>("POST", `/ai/media/${encodeURIComponent(id)}/decision`, { approve, checklist }),
  versions: (id: string) => req<AiMediaAsset[]>("GET", `/ai/media/${encodeURIComponent(id)}/versions`),
  restoreMedia: (id: string) => req<AiMediaAsset>("POST", `/ai/media/${encodeURIComponent(id)}/restore`, {}),
  imageUrl: (id: string) => `/api/v1/ai/media/${encodeURIComponent(id)}`,
  generate: (id: string, body: AnalysisScope & { ratio: ImageRatio; purpose: ImagePurpose; prompt: string; channels: AiMediaChannel[] }) =>
    req<AiMediaAsset>("POST", `/ai/agents/${id}/images`, body),
  visuals: (brandId: string) => req<{ colors: string[]; hasLogo: boolean }>("GET", `/ai/visuals/${brandId}`),
  saveVisuals: (brandId: string, body: { colors: string[]; logo?: string | null }) =>
    req<{ colors: string[]; hasLogo: boolean }>("PUT", `/ai/visuals/${brandId}`, body),
};

export interface SupervisorAgent {
  id: string; name: string; kind: string; enabled: boolean; version: number; autonomy: string; brandIds: string[];
  dailyTokens: number; monthlyTokens: number; dayTokens: number; monthTokens: number; monthCostUsd: number;
  calls: number; failures7d: number; lastActivityAt: string | null;
}
export interface SupervisorOverview { paused: boolean; pausedAt: string | null; pendingApprovals: number; agents: SupervisorAgent[] }
export const aiSupervisorApi = {
  overview: () => req<SupervisorOverview>("GET", "/ai/supervisor"),
  pause: (paused: boolean) => req<{ paused: boolean }>("PUT", "/ai/supervisor/pause", { paused }),
};
