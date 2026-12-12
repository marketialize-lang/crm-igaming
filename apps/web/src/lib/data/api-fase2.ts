"use client";
/**
 * Adaptador da API real (apps/api/README.md) para as telas da Fase 2, 2FA e Central do Proprietário.
 * A API usa nomes em portugues e recursos por casa; aqui tudo vira os formatos do painel (types.ts).
 */
import type { Brand, Temperature } from "@crm/shared/browser";
import { appendQuery, qs, req } from "./http";
import {
  ApiRequestError,
  type AutomationState,
  type Bonus,
  type Campaign,
  type Conversation,
  type ConversationMessage,
  type DataSource,
  type Journey,
  type JourneyDefinition,
  type JourneyTemplate,
  type LangText,
  type MessageTemplate,
  type ProductOwnerOverview,
  type ProductOwnerSaleAction,
  type ProductOwnerTrial,
  type ProductOwnerTrialInput,
  type Team,
  type TeamKind,
  type UserLite,
  type WaAccount,
} from "./types";
import { CampaignPreviewPending, type CampaignReachPreview } from "./channels";

type F2 = Pick<
  DataSource,
  | "listWaAccounts" | "createWaAccount" | "updateWaAccount" | "waAccountAction" | "waQr"
  | "listTemplates" | "saveTemplate" | "listBonuses" | "saveBonus"
  | "listJourneys" | "journeyLibrary" | "saveJourney" | "setJourneyStatus" | "automationState" | "setPauseAll"
  | "listCampaigns" | "estimateAudience" | "createCampaign"
  | "listConversations" | "conversationMessages" | "playerConversation" | "sendMessage" | "assignConversation" | "markConversationRead"
  | "listTeams" | "updateTeam" | "transferPortfolio" | "createTeam" | "setTeamMembers" | "listAgents"
  | "twoFactorSetup" | "twoFactorEnable" | "twoFactorDisable"
  | "productOwnerAccess" | "productOwnerOverview" | "productOwnerTrials" | "productOwnerCreateTrial" | "productOwnerResendTrial"
  | "productOwnerExtendTrial" | "acceptProductOwnerTrialInvite" | "productOwnerCreateSale" | "productOwnerTransition"
>;

const brands = () => req<Brand[]>("GET", "/brands");
const brandIds = async (brandId?: string) => (brandId ? [brandId] : (await brands()).map((b) => b.id));
const perBrand = async <T>(brandId: string | undefined, f: (id: string) => Promise<T[]>) => (await Promise.all((await brandIds(brandId)).map(f))).flat();
const HOUR = 3_600_000;

// ---------------------------------------------------------------- usuarios (nomes para atendente / pausado por)
let usersCache: { at: number; list: UserLite[] } | null = null;
async function agents(): Promise<UserLite[]> {
  if (usersCache && Date.now() - usersCache.at < 60_000) return usersCache.list;
  let list: UserLite[] = [];
  try {
    list = (await req<{ id: string; name: string; timezone?: string | null; active?: boolean }[]>("GET", "/users")).filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name, timezone: u.timezone }));
  } catch (e) {
    // sem users.manage: usa os membros das equipes + o proprio usuario
    if (!(e instanceof ApiRequestError && e.status === 403)) throw e;
    const me = await req<{ id: string; name: string }>("GET", "/auth/me");
    const teams = await req<ApiTeam[]>("GET", "/teams").catch(() => [] as ApiTeam[]);
    const m = new Map<string, string>([[me.id, me.name]]);
    teams.forEach((t) => t.members.forEach((x) => m.set(x.userId, x.name)));
    list = [...m.entries()].map(([id, name]) => ({ id, name }));
  }
  usersCache = { at: Date.now(), list };
  return list;
}
const nameOf = (list: UserLite[], id: string | null | undefined) => (id ? (list.find((u) => u.id === id)?.name ?? null) : null);

// ---------------------------------------------------------------- WhatsApp
interface ApiAccount {
  id: string; brandId: string; provider: string; label: string; phoneNumber: string; enabled: boolean; dailyLimit: number; agentIds: string[];
  status: string; quality: string | null; messagingTier: string | null; lastError: string | null;
  health: { sentToday?: number; deliveredToday?: number; readToday?: number; repliesToday?: number; failedToday?: number };
  riskAcceptance: { acceptedAt?: string } | null; createdAt: string;
}
const ACCOUNT_STATUS: Record<string, WaAccount["status"]> = { connected: "connected", restricted: "restricted", banned: "restricted", disconnected: "disconnected", logged_out: "disconnected", error: "disconnected" };
const QUALITY: Record<string, "green" | "yellow" | "red"> = { green: "green", high: "green", yellow: "yellow", medium: "yellow", red: "red", low: "red" };
function toAccount(a: ApiAccount): WaAccount {
  const h = a.health ?? {};
  const sent = h.sentToday ?? 0;
  const rate = (n: number | undefined) => (sent && n !== undefined ? n / sent : null);
  return {
    id: a.id, brandId: a.brandId, provider: a.provider as WaAccount["provider"], label: a.label, phoneNumber: a.phoneNumber, enabled: a.enabled, dailyLimit: a.dailyLimit, agentIds: a.agentIds ?? [],
    status: ACCOUNT_STATUS[a.status] ?? "pending",
    health: { sentToday: sent, deliveredRate: rate(h.deliveredToday), readRate: rate(h.readToday), replyRate: rate(h.repliesToday), quality: a.quality ? (QUALITY[a.quality.toLowerCase()] ?? null) : null, tier: a.messagingTier,
      // o gateway manda um "detalhe" tambem quando esta tudo bem (ex.: "simulador"); so vira alerta se o numero nao estiver conectado
      lastError: a.status === "connected" ? null : a.lastError },
    riskAcceptedAt: a.riskAcceptance?.acceptedAt ?? (a.riskAcceptance ? a.createdAt : null),
    createdAt: a.createdAt,
  };
}

// ---------------------------------------------------------------- modelos
interface ApiTemplate { id: string; brandId: string; name: string; category: MessageTemplate["category"]; body: LangText; media: { type: "image"; aiMediaId?: string; link?: string } | { type: "video" | "document"; link: string } | null; meta: Record<string, unknown>; active: boolean; updatedAt: string }
const tplMeta = new Map<string, Record<string, unknown>>();
function toTemplate(t: ApiTemplate): MessageTemplate {
  tplMeta.set(t.id, t.meta ?? {});
  let media: MessageTemplate["media"] = null;
  if (t.media?.type === "image") media = t.media.aiMediaId ? { type: "image", aiMediaId: t.media.aiMediaId } : { type: "image", url: t.media.link ?? "" };
  else if (t.media) media = { type: t.media.type, url: t.media.link };
  return { id: t.id, brandId: t.brandId, name: t.name, category: t.category, status: Object.keys(t.meta ?? {}).length ? "approved" : "local", bodies: t.body ?? {}, media, updatedAt: t.updatedAt };
}

// ---------------------------------------------------------------- bonus
const BONUS_TYPE_IN: Record<string, Bonus["type"]> = { deposito: "deposit", cashback: "cashback", free_spins: "free_spins", aposta_gratis: "free_bet", outro: "other", rodadas_gratis: "free_rounds" };
const BONUS_TYPE_OUT: Record<Bonus["type"], string> = { deposit: "deposito", cashback: "cashback", free_spins: "free_spins", free_bet: "aposta_gratis", other: "outro", free_rounds: "rodadas_gratis" };
interface BonusView { id: string; brandId: string; name: string; type: string; value: string; code: string | null; validUntil: string | null; rulesText: string | null; active: boolean; freeRounds?: { gameId: string; rounds: number; valuePerRound: string } | null }
interface BonusReport { bonusId: string; offered: number; depositors: number; depositedBase: string }
async function brandBonuses(brandId: string): Promise<Bonus[]> {
  const [list, report] = await Promise.all([
    req<BonusView[]>("GET", `/brands/${brandId}/bonuses?all=1`),
    req<BonusReport[]>("GET", `/brands/${brandId}/bonuses/report`).catch(() => [] as BonusReport[]),
  ]);
  return list.map((b) => {
    const r = report.find((x) => x.bonusId === b.id);
    return {
      id: b.id, brandId: b.brandId, name: b.name, type: BONUS_TYPE_IN[b.type] ?? "other", value: b.value, code: b.code ?? "", validUntil: b.validUntil, rules: b.rulesText ?? "", active: b.active, freeRounds: b.freeRounds ?? null,
      stats: { offered: r?.offered ?? 0, depositedAfter: r?.depositors ?? 0, revenueBase: r?.depositedBase ?? "0" },
    };
  });
}
const bonusBody = (b: Omit<Bonus, "id" | "stats">) => ({ name: b.name, type: BONUS_TYPE_OUT[b.type], value: b.value, code: b.code || null, validUntil: b.validUntil, rulesText: b.rules || null, active: b.active, ...(b.type === "free_rounds" ? { freeRounds: b.freeRounds ?? null } : {}) });

// ---------------------------------------------------------------- reguas
const J_STATUS: Record<string, Journey["status"]> = { ativa: "active", pausada: "paused", rascunho: "draft", arquivada: "archived" };
interface ApiJourney { id: string; brandId: string; name: string; libraryKey: string | null; status: string; activeVersion: number | null; updatedAt: string; version?: number }
interface ApiJourneyFull extends ApiJourney {
  versions: { version: number; definition: JourneyDefinition; createdBy: string | null; createdAt: string }[];
  stats: { entered: number; running: number; completed: number; depositors7d: number; depositedBase7d: string };
}
async function fullJourney(id: string, users?: UserLite[]): Promise<Journey> {
  const j = await req<ApiJourneyFull>("GET", `/journeys/${id}`);
  const latest = j.versions.reduce((m, v) => Math.max(m, v.version), 0);
  const current = j.activeVersion ?? latest;
  const def = j.versions.find((v) => v.version === latest)?.definition ?? null;
  return {
    id: j.id, brandId: j.brandId, name: j.name, status: J_STATUS[j.status] ?? "draft", definition: def, version: current || latest,
    versions: j.versions.map((v) => ({ version: v.version, at: v.createdAt, by: nameOf(users ?? [], v.createdBy) })).sort((a, b) => a.version - b.version),
    stats: j.stats ? { entered: j.stats.entered, running: j.stats.running, completed: j.stats.completed, converted: j.stats.depositors7d, revenueBase: j.stats.depositedBase7d } : null,
    libraryKey: j.libraryKey, updatedAt: j.updatedAt,
  };
}

// ---------------------------------------------------------------- campanhas
const C_STATUS: Record<string, Campaign["status"]> = { rascunho: "draft", agendada: "scheduled", enviando: "running", pausada: "paused", concluida: "done", cancelada: "cancelled" };
interface ApiCampaign { id: string; brandId: string; name: string; status: string; filters: { temperature?: Temperature[]; source?: string }; message: { templateId?: string | null; bonusId?: string | null }; controlPct: number; scheduledFor: string | null; startedAt: string | null; createdAt: string }
interface ApiReport {
  windowDays: number;
  test: { players: number; depositors: number; depositedBase: string; conversionPct: number | null };
  control: { players: number; depositors: number; conversionPct: number | null };
  upliftPp: number | null; incrementalDepositedBase: string | null;
  messages: { byStatus: Record<string, number>; delivered: number; read: number };
  links: { uniqueClickers: number };
}
async function toCampaign(c: ApiCampaign): Promise<Campaign> {
  const status = C_STATUS[c.status] ?? "draft";
  let report: Campaign["report"] = null;
  if (status === "running" || status === "paused" || status === "done") {
    const r = await req<ApiReport>("GET", `/campaigns/${c.id}/report?days=7`).catch(() => null);
    if (r)
      report = {
        targeted: r.test.players, control: r.control.players,
        // so o que saiu de verdade; suprimidas (regras da casa) e bloqueadas (gateway) nao contam
        sent: ["despachada", "enviada", "entregue", "lida"].reduce((s, k) => s + (r.messages.byStatus[k] ?? 0), 0),
        notSent: ["suprimida", "bloqueada", "expirada", "falhou"].reduce((s, k) => s + (r.messages.byStatus[k] ?? 0), 0),
        delivered: r.messages.delivered, read: r.messages.read, clicked: r.links.uniqueClickers, deposited: r.test.depositors,
        depositedTestPct: r.test.conversionPct, depositedControlPct: r.control.conversionPct, revenueBase: r.test.depositedBase,
        upliftPp: r.upliftPp, incrementalBase: r.incrementalDepositedBase, windowDays: r.windowDays,
      };
  }
  return {
    id: c.id, brandId: c.brandId, name: c.name, status, audience: { temperatures: c.filters?.temperature ?? [], source: c.filters?.source ?? null, size: report ? report.targeted + report.control : null },
    templateId: c.message?.templateId ?? null, bonusId: c.message?.bonusId ?? null, controlPct: c.controlPct, scheduledAt: c.scheduledFor ?? c.startedAt, createdAt: c.createdAt, report,
  };
}

// ---------------------------------------------------------------- conversas
interface ApiConv { id: string; brandId: string; playerId: string | null; playerName: string | null; phoneMasked: string | null; temperature: Temperature | null; assigneeId: string | null; status: string; unreadCount: number; optOutFlag: boolean; lastInboundAt: string | null; lastMessageAt: string | null }
function toConv(c: ApiConv, users: UserLite[]): Conversation {
  const name = nameOf(users, c.assigneeId);
  return {
    id: c.id, brandId: c.brandId, playerId: c.playerId, playerName: c.playerName, phoneMasked: c.phoneMasked, temperature: c.temperature,
    // A API nao separa a conversa por equipe: quem ainda nao depositou (novo) e da conversao; o resto, da manutencao.
    team: !c.temperature || c.temperature === "novo" ? "conversion" : "retention",
    assignee: c.assigneeId ? { id: c.assigneeId, name: name ?? "—" } : null, accountLabel: null,
    lastMessageAt: c.lastMessageAt ?? c.lastInboundAt ?? new Date(0).toISOString(), lastText: null, unread: c.unreadCount, status: c.status === "fechada" ? "closed" : "open",
    windowOpenUntil: c.lastInboundAt ? new Date(Date.parse(c.lastInboundAt) + 24 * HOUR).toISOString() : null, optOut: c.optOutFlag,
  };
}
const OUT_STATUS: Record<string, ConversationMessage["status"]> = { na_fila: "queued", despachada: "sent", enviada: "sent", entregue: "delivered", lida: "read", falhou: "failed", bloqueada: "failed", expirada: "failed", suprimida: "suppressed" };
interface ApiMsg { id: string; direction: "in" | "out"; text: string | null; mediaType?: string | null; isOptOut?: boolean; status?: string; source?: string; sentBy?: string | null; at: string }
const toMsg = (m: ApiMsg, users: UserLite[]): ConversationMessage => ({
  id: m.id, direction: m.direction, text: m.text ?? (m.mediaType ? `[${m.mediaType}]` : ""), at: m.at,
  status: m.direction === "out" ? (OUT_STATUS[m.status ?? ""] ?? null) : null, author: nameOf(users, m.sentBy), auto: m.direction === "out" && m.source !== "manual", optOut: !!m.isOptOut,
});

// ---------------------------------------------------------------- equipes
interface ApiTeam { id: string; name: string; kind: "conversao" | "manutencao" | "outro"; brandIds: string[] | "all"; languages: string[]; active: boolean; members: { userId: string; name: string; active: boolean; lastAssignedAt: string | null }[] }
const KIND_IN: Record<string, TeamKind | undefined> = { conversao: "conversion", manutencao: "retention" };
const KIND_OUT: Record<TeamKind, string> = { conversion: "conversao", retention: "manutencao" };
async function toTeam(t: ApiTeam, brandId?: string): Promise<Team> {
  const portfolio = (userId: string) =>
    req<{ total?: number }>("GET", `/players${qs({ assigneeId: userId, brandId, limit: 1 })}`)
      .then((r) => r.total ?? null)
      .catch(() => null);
  const members = await Promise.all(t.members.map(async (m) => ({ id: m.userId, name: m.name, languages: [], active: m.active, portfolio: await portfolio(m.userId), contactedToday: null, lastAssignedAt: m.lastAssignedAt })));
  return { id: t.id, kind: KIND_IN[t.kind] ?? "retention", name: t.name, routing: "round_robin", languages: t.languages ?? [], members, queue: null, convertedToday: null };
}



export const fase2Api: F2 = {
  // ---------- WhatsApp
  listWaAccounts: (brandId) => perBrand(brandId, async (id) => (await req<ApiAccount[]>("GET", `/brands/${id}/wa/accounts`)).map(toAccount)),
  async createWaAccount(input) {
    const a = await req<ApiAccount>("POST", `/brands/${input.brandId}/wa/accounts`, {
      provider: input.provider, label: input.label, phoneNumber: input.phoneNumber, dailyLimit: input.dailyLimit, agentIds: input.agentIds, cloud: input.cloud,
    });
    if (input.riskAcceptance) await req("POST", `/wa/accounts/${a.id}/accept-risk`, { accept: true, termsVersion: input.riskAcceptance.termsVersion });
    return toAccount(a);
  },
  updateWaAccount: async (id, patch) => toAccount(await req<ApiAccount>("PATCH", `/wa/accounts/${id}`, patch)),
  async waAccountAction(id, action) {
    await req("POST", `/wa/accounts/${id}/${action}`);
  },
  async waQr(id) {
    const r = await req<{ qr: { qr: string; expiresAt: string } | null }>("GET", `/wa/accounts/${id}/qr`);
    return { image: null, text: r.qr?.qr ?? null, expiresAt: r.qr?.expiresAt ?? null };
  },

  // ---------- modelos
  listTemplates: (brandId) => perBrand(brandId, async (id) => (await req<ApiTemplate[]>("GET", `/brands/${id}/templates`)).filter((t) => t.active).map(toTemplate)),
  async saveTemplate(t) {
    const body = { name: t.name, category: t.category, body: t.bodies, media: t.media ? t.media.type === "image" && "aiMediaId" in t.media ? { type: "image" as const, aiMediaId: t.media.aiMediaId } : { type: t.media.type, link: t.media.url } : null };
    if (t.id) return toTemplate(await req<ApiTemplate>("PATCH", `/templates/${t.id}`, { ...body, meta: tplMeta.get(t.id) ?? {}, active: true }));
    // "Todas as casas": a API guarda modelos por casa, entao cria um em cada.
    const ids = t.brandId ? [t.brandId] : await brandIds();
    const out = await Promise.all(ids.map((id) => req<ApiTemplate>("POST", `/brands/${id}/templates`, body)));
    return toTemplate(out[0]!);
  },

  // ---------- bonus
  listBonuses: (brandId) => perBrand(brandId, brandBonuses),
  async saveBonus(b) {
    const v = b.id ? await req<BonusView>("PATCH", `/bonuses/${b.id}`, bonusBody(b)) : await req<BonusView>("POST", `/brands/${b.brandId}/bonuses`, bonusBody(b));
    return (await brandBonuses(v.brandId)).find((x) => x.id === v.id)!;
  },

  // ---------- reguas
  async listJourneys(brandId) {
    const users = await agents().catch(() => []);
    const list = await perBrand(brandId, (id) => req<ApiJourney[]>("GET", `/brands/${id}/journeys`));
    return Promise.all(list.map((j) => fullJourney(j.id, users)));
  },
  journeyLibrary: () => req<JourneyTemplate[]>("GET", "/journeys/library"),
  async saveJourney(j) {
    const r = j.id
      ? await req<ApiJourney>("PUT", `/journeys/${j.id}`, { name: j.name, definition: j.definition })
      : await req<ApiJourney>("POST", `/brands/${j.brandId}/journeys`, { name: j.name, definition: j.definition });
    return fullJourney(r.id, await agents().catch(() => []));
  },
  async setJourneyStatus(id, status) {
    const action = status === "active" ? "activate" : status === "archived" ? "archive" : "pause";
    await req("POST", `/journeys/${id}/${action}`);
    return fullJourney(id, await agents().catch(() => []));
  },
  async automationState(brandId) {
    const [list, users] = await Promise.all([brands(), agents().catch(() => [] as UserLite[])]);
    return list
      .filter((b) => !brandId || b.id === brandId)
      .map((b): AutomationState => {
        const a = (b.settings as unknown as { automation?: { paused?: boolean; pausedAt?: string | null; pausedBy?: string | null } }).automation ?? {};
        return { brandId: b.id, paused: !!a.paused, pausedAt: a.pausedAt ?? null, pausedBy: nameOf(users, a.pausedBy) ?? (a.pausedBy ? a.pausedBy : null) };
      });
  },
  async setPauseAll(brandId, paused) {
    await req("POST", `/brands/${brandId}/automation/${paused ? "pause" : "resume"}`, {});
    return (await fase2Api.automationState(brandId))[0]!;
  },

  // ---------- campanhas
  listCampaigns: async (brandId) => Promise.all((await perBrand(brandId, (id) => req<ApiCampaign[]>("GET", `/brands/${id}/campaigns`))).map(toCampaign)),
  async estimateAudience({ brandId, temperatures, source }) {
    // Mesmo filtro da campanha (colunas + origem), contado pelo Kanban; as regras de envio sao aplicadas depois.
    const b = await req<{ columns: { temperature: Temperature; count: number }[] }>("GET", `/board${qs({ brandId, source, perColumn: 1 })}`);
    return { size: b.columns.filter((c) => !temperatures.length || temperatures.includes(c.temperature)).reduce((s, c) => s + c.count, 0) };
  },
  async createCampaign(input) {
    const tpl = input.aiDraft ? undefined : (await fase2Api.listTemplates(input.brandId)).find((x) => x.id === input.templateId);
    if (!tpl && !input.aiDraft) throw new ApiRequestError(400, "template_not_found", "modelo nao encontrado");
    const variants = input.aiDraft ? Object.entries(input.aiDraft.variants) : [];
    const channel = input.aiDraft ? {
      body: Object.fromEntries(variants.map(([locale, value]) => [locale, value.text])),
      subject: Object.fromEntries(variants.filter(([, value]) => value.subject).map(([locale, value]) => [locale, value.subject])),
      channels: [input.aiDraft.channel], aiDraftId: input.aiDraft.id,
    } : { body: tpl!.bodies, templateId: tpl!.id, ...(input.multi ?? {}) };
    const c = await req<ApiCampaign>("POST", `/brands/${input.brandId}/campaigns`, {
      name: input.name,
      filters: { temperature: input.temperatures, ...(input.source ? { source: input.source } : {}) },
      message: { ...channel, bonusId: input.bonusId, linkUrl: input.linkUrl ?? null, ...(input.aiMediaId ? { aiMediaId: input.aiMediaId } : {}) },
      controlPct: input.controlPct,
      scheduledFor: input.scheduledAt,
      ...(input.smart ? { smart: input.smart } : {}),
    });
    const preview = await req<CampaignReachPreview>("POST", `/campaigns/${c.id}/preview`);
    // SMS pago: combinar a estimativa com a prévia de bloqueios para uma única confirmação.
    let estimate = null;
    if (!input.aiDraft && input.multi?.channels?.includes("sms") && !input.multi.freeOnly) {
      const est = await req<{ sms: import("./channels").SmsEstimate }>("POST", `/campaigns/${c.id}/estimate`);
      estimate = est.sms;
    }
    throw new CampaignPreviewPending(c.id, preview, estimate);
  },

  // ---------- conversas
  async listConversations({ brandId, team, mine, status, from, to }) {
    const users = await agents().catch(() => [] as UserLite[]);
    const me = mine ? await req<{ id: string }>("GET", "/auth/me") : null;
    const r = await req<{ items: ApiConv[] }>("GET", `/wa/conversations${qs({ brandId, status: status === "closed" ? "fechada" : status === "open" ? "aberta" : undefined, assigneeId: me?.id, from, to, limit: 200 })}`);
    return r.items.map((c) => toConv(c, users)).filter((c) => !team || c.team === team);
  },
  async conversationMessages(id) {
    const [r, users] = await Promise.all([req<{ items: ApiMsg[] }>("GET", `/wa/conversations/${id}/messages`), agents().catch(() => [] as UserLite[])]);
    return r.items.map((m) => toMsg(m, users));
  },
  async playerConversation(playerId) {
    const p = await req<{ brandId: string }>("GET", `/players/${playerId}`);
    const users = await agents().catch(() => [] as UserLite[]);
    const r = await req<{ items: ApiConv[] }>("GET", `/wa/conversations${qs({ brandId: p.brandId, limit: 200 })}`);
    const c = r.items.find((x) => x.playerId === playerId);
    if (!c) return { conversation: null, messages: [] };
    const conv = toConv(c, users);
    return { conversation: conv, messages: await fase2Api.conversationMessages(conv.id) };
  },
  async sendMessage(id, text) {
    const r = await req<{ id?: string; status?: string }>("POST", `/wa/conversations/${id}/reply`, { text });
    return { id: r?.id ?? `tmp_${Date.now()}`, direction: "out", text, at: new Date().toISOString(), status: OUT_STATUS[r?.status ?? "na_fila"] ?? "queued", author: null, auto: false };
  },
  async assignConversation(id, userId) {
    await req("PATCH", `/wa/conversations/${id}`, { assigneeId: userId });
    const users = await agents().catch(() => [] as UserLite[]);
    return { id, assignee: userId ? { id: userId, name: nameOf(users, userId) ?? "—" } : null } as Conversation;
  },
  async markConversationRead(id) {
    await req("POST", `/wa/conversations/${id}/read`);
  },

  // ---------- equipes
  async listTeams(brandId) {
    const list = (await req<ApiTeam[]>("GET", "/teams")).filter((t) => t.active !== false && KIND_IN[t.kind] && (!brandId || t.brandIds === "all" || t.brandIds.includes(brandId)));
    return Promise.all(list.map((t) => toTeam(t, brandId)));
  },
  updateTeam: async (id, patch) => toTeam(await req<ApiTeam>("PATCH", `/teams/${id}`, patch.name ? { name: patch.name } : {})),
  createTeam: async (input) => toTeam(await req<ApiTeam>("POST", "/teams", { name: input.name, kind: KIND_OUT[input.kind], languages: input.languages })),
  async setTeamMembers(id, userIds) {
    await req("PUT", `/teams/${id}/members`, { userIds });
    const t = (await req<ApiTeam[]>("GET", "/teams")).find((x) => x.id === id)!;
    return toTeam(t);
  },
  async transferPortfolio({ fromUserId, toUserId }) {
    const r = await req<{ moved: number }>("POST", "/players/transfer", { fromUserId, toUserId });
    return { moved: r.moved };
  },
  listAgents: () => agents(),

  // ---------- 2FA
  twoFactorSetup: () => req("POST", "/auth/2fa/setup"),
  twoFactorEnable: (code) => req("POST", "/auth/2fa/enable", { code }),
  async twoFactorDisable(password, code) {
    await req("POST", "/auth/2fa/disable", { password, code });
  },

    productOwnerAccess: () => req("GET", "/product-owner/access"),
  productOwnerOverview: (period) => req<ProductOwnerOverview>("GET", appendQuery("/product-owner/overview", period)),
  productOwnerTrials: () => req<ProductOwnerTrial[]>("GET", "/product-owner/trials"),
  productOwnerCreateTrial: (input: ProductOwnerTrialInput) => req("POST", "/product-owner/trials", input),
  productOwnerResendTrial: (inviteId) => req("POST", `/product-owner/trials/${inviteId}/resend`),
  productOwnerExtendTrial: (tenantId, days) => req("POST", `/product-owner/trials/${tenantId}/extend`, { days }),
  acceptProductOwnerTrialInvite: (input) => req("POST", "/trial-invites/accept", input),
  productOwnerCreateSale: (input) => req("POST", "/product-owner/sales", input),
  productOwnerTransition: (saleId, action: ProductOwnerSaleAction) => req("PATCH", `/product-owner/sales/${saleId}`, action),
};
