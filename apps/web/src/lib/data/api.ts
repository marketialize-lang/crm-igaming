"use client";
import { io, type Socket } from "socket.io-client";
import type { PlayerFilters, SessionUser, Temperature, WsServerMessage } from "@crm/shared/browser";
import { ApiRequestError, PREMIUM_MODULES, type Bonus, type DataSource, type LicenseStatus, type SignupInput } from "./types";

const BASE = "/api/v1";

function qs(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) {
      if (v.length) sp.set(k, v.join(","));
    } else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const mutation = method !== "GET" && method !== "HEAD";
  const headers: Record<string, string> = { accept: "application/json" };
  // Protecao CSRF (A1 W-2): toda mutacao vai como JSON + cabecalho proprio que um formulario de outro site nao consegue enviar.
  if (mutation) {
    headers["content-type"] = "application/json";
    headers["x-crm-request"] = "1";
  }
  const res = await fetch(BASE + path, {
    method,
    credentials: "same-origin",
    headers,
    body: mutation ? JSON.stringify(body ?? {}) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiRequestError(res.status, err.code ?? "http_" + res.status, err.message ?? res.statusText, err.details);
  }
  return data as T;
}


/** Contato de vendas exibido no teste (configurado no build do painel). */
const SALES = {
  whatsapp: process.env.NEXT_PUBLIC_SALES_WHATSAPP || undefined,
  email: process.env.NEXT_PUBLIC_SALES_EMAIL || undefined,
  url: process.env.NEXT_PUBLIC_SALES_URL || undefined,
};

/** Tenta o caminho atual da API e, se ainda nao existir (404), o caminho alternativo combinado com o B1. */
async function reqAlt<T>(method: string, paths: string[], body?: unknown): Promise<T> {
  let last: unknown;
  for (const p of paths) {
    try {
      return await req<T>(method, p, body);
    } catch (e) {
      last = e;
      if (!(e instanceof ApiRequestError && e.status === 404)) throw e;
    }
  }
  throw last;
}

const signupBody = (i: SignupInput) => ({
  companyName: i.company,
  name: i.name,
  email: i.email,
  password: i.password,
  country: i.country === "OTHER" ? "US" : i.country,
  currency: i.currency,
  timezone: i.timezone,
  locale: i.locale,
  starter: i.dataMode,
  acceptTerms: i.acceptTerms,
  acknowledgeHostedData: i.acknowledgeHostedData,
});

/** Formato devolvido por GET /plan/status (Entitlement do B1). */
interface Entitlement {
  mode: "self_hosted" | "hosted_trial";
  plan: "trial" | "single" | "multi5" | "unlimited" | "demo";
  licensed: boolean;
  demoOnly: boolean;
  readOnly: boolean;
  expiresAt: string | null;
  daysLeft: number | null;
  purgeAt: string | null;
  maxBrands: number | null;
  modules: string[];
  customer: string | null;
  licenseId: string | null;
  licenseError: string | null;
  brandsUsed: number;
  installationId?: string;
}
function toLicense(e: Entitlement): LicenseStatus {
  const plan: LicenseStatus["plan"] = e.readOnly ? "expired" : e.plan === "trial" ? "trial" : e.plan === "demo" ? "demo" : "licensed";
  return {
    plan,
    trialEndsAt: e.plan === "trial" ? e.expiresAt : null,
    daysLeft: e.daysLeft,
    readOnly: e.readOnly,
    brandsUsed: e.brandsUsed,
    brandsLimit: e.maxBrands,
    modules: PREMIUM_MODULES.map((key) => ({ key, active: e.plan === "trial" || e.modules.includes(key) })),
    validUntil: e.expiresAt,
    updatesUntil: null,
    licensee: e.customer,
    licenseId: e.licenseId,
    sales: SALES,
    purgeAt: e.purgeAt,
    installationId: e.installationId,
    licenseError: e.licenseError,
  };
}

/** Catalogo de bonus: a API usa nomes de tipo em portugues e "rulesText"; o relatorio vem a parte. */
const BONUS_TYPE_IN: Record<string, Bonus["type"]> = { deposito: "deposit", cashback: "cashback", free_spins: "free_spins", aposta_gratis: "free_bet", outro: "other" };
const BONUS_TYPE_OUT: Record<Bonus["type"], string> = { deposit: "deposito", cashback: "cashback", free_spins: "free_spins", free_bet: "aposta_gratis", other: "outro" };
interface BonusView { id: string; brandId: string; name: string; type: string; value: string; code: string | null; validUntil: string | null; rulesText: string | null; active: boolean }
interface BonusReport { bonusId: string; offered: number; depositors: number; depositedBase: string }
async function brandBonuses(brandId: string): Promise<Bonus[]> {
  const [list, report] = await Promise.all([
    req<BonusView[]>("GET", `/brands/${brandId}/bonuses?all=1`),
    req<BonusReport[]>("GET", `/brands/${brandId}/bonuses/report`).catch(() => [] as BonusReport[]),
  ]);
  return list.map((b) => {
    const r = report.find((x) => x.bonusId === b.id);
    return {
      id: b.id, brandId: b.brandId, name: b.name, type: BONUS_TYPE_IN[b.type] ?? "other", value: b.value, code: b.code ?? "", validUntil: b.validUntil, rules: b.rulesText ?? "", active: b.active,
      stats: { offered: r?.offered ?? 0, depositedAfter: r?.depositors ?? 0, revenueBase: r?.depositedBase ?? "0" },
    };
  });
}
const bonusBody = (b: Omit<Bonus, "id" | "stats">) => ({ name: b.name, type: BONUS_TYPE_OUT[b.type], value: b.value, code: b.code || null, validUntil: b.validUntil, rulesText: b.rules || null, active: b.active });

let socket: Socket | null = null;
const handlers = new Set<(m: WsServerMessage) => void>();

function ensureSocket() {
  if (socket) return;
  // Comeca por polling (passa por qualquer proxy, inclusive os rewrites do Next) e sobe para WebSocket
  // quando o proxy permite (Caddy/Cloudflare em producao). NEXT_PUBLIC_WS_POLLING_ONLY=1 desliga a subida
  // em ambientes sem proxy de WebSocket (ex.: `next start` local), evitando erro no console.
  const pollingOnly = process.env.NEXT_PUBLIC_WS_POLLING_ONLY === "1";
  socket = io({ path: "/ws", withCredentials: true, transports: pollingOnly ? ["polling"] : ["polling", "websocket"] });
  socket.on("crm", (msg: WsServerMessage) => handlers.forEach((h) => h(msg)));
}

export const apiSource: DataSource = {
  mode: "api",
  login: (email, password) => req("POST", "/auth/login", { email, password }),
  logout: () => req("POST", "/auth/logout"),
  me: () => req("GET", "/auth/me"),
  updateMe: (patch) => req("PATCH", "/auth/me", patch),

  listBrands: () => req("GET", "/brands"),
  createBrand: (input) => req("POST", "/brands", input),
  updateBrand: (id, input) => req("PATCH", `/brands/${id}`, input),
  cloneBrand: (id, name) => req("POST", `/brands/${id}/clone`, { name }),

  listApiKeys: (brandId) => req("GET", `/brands/${brandId}/api-keys`),
  createApiKey: (brandId, input) => req("POST", `/brands/${brandId}/api-keys`, input),
  revokeApiKey: (brandId, keyId) => req("DELETE", `/brands/${brandId}/api-keys/${keyId}`),
  getFieldMapping: (brandId) => req("GET", `/brands/${brandId}/field-mapping`),
  putFieldMapping: (brandId, rules) => req("PUT", `/brands/${brandId}/field-mapping`, { rules }),
  connectionTest: (brandId, sample) => req("POST", `/brands/${brandId}/connection-test`, { sample }),
  listEvents: (brandId, p) => req("GET", `/brands/${brandId}/events${qs(p)}`),
  reprocessEvent: (brandId, eventId) => req("POST", `/brands/${brandId}/events/${eventId}/reprocess`),

  getBoard: (f, perColumn = 50) => req("GET", `/board${qs({ ...f, perColumn })}`),
  getColumn: (t: Temperature, f: PlayerFilters, cursor) => req("GET", `/board/column/${t}${qs({ ...f, cursor })}`),
  listPlayers: (f, cursor, limit = 50) => req("GET", `/players${qs({ ...f, cursor, limit })}`),
  getPlayer: (id) => req("GET", `/players/${id}`),
  revealPhone: (id) => req("GET", `/players/${id}/phone`),
  patchPlayer: (id, patch) => req("PATCH", `/players/${id}`, patch),
  addNote: (id, text) => req("POST", `/players/${id}/notes`, { text }),
  movePlayer: (id, temperature, lock) => req("POST", `/players/${id}/move`, { temperature, lock }),
  async exportPlayers(f) {
    // O navegador baixa o CSV direto (cookie de sessao vai junto).
    const a = document.createElement("a");
    a.href = `${BASE}/exports/players.csv${qs(f as Record<string, unknown>)}`;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  dashboard: (p) => req("GET", `/dashboard/summary${qs(p)}`),

  listUsers: () => req("GET", "/users"),
  createUser: (input) => req("POST", "/users", input),
  updateUser: (id, patch) => req("PATCH", `/users/${id}`, patch),

  changePassword: (currentPassword, newPassword) => req("POST", "/auth/password", { currentPassword, newPassword }),

  // teste gratis e licenca
  async signup(input) {
    const r = await reqAlt<{ expiresInMinutes?: number }>("POST", ["/signup", "/trial/signup"], signupBody(input));
    return { email: input.email, resendInSec: 60, expiresInMinutes: r?.expiresInMinutes };
  },
  async verifySignup(input, code) {
    const r = await reqAlt<{ apiKey?: { publicKey: string; secret: string; webhookUrl: string }; sampleEvents?: number }>("POST", ["/signup/verify", "/trial/verify"], { email: input.email, code });
    // A verificacao cria a empresa; a sessao vem do login normal (cookie httpOnly definido pela API).
    const user = await req<SessionUser>("POST", "/auth/login", { email: input.email, password: input.password });
    return { user, apiKey: r?.apiKey, sampleEvents: r?.sampleEvents };
  },
  // Reenviar = pedir o cadastro de novo (a API gera outro codigo e limita a 3 por e-mail/dia).
  resendSignupCode: (input) => apiSource.signup(input),
  license: async () => toLicense(await reqAlt<Entitlement>("GET", ["/plan/status", "/trial/status"])),
  async uploadLicense(content) {
    await req("POST", "/license", { key: content.trim() });
    return toLicense(await req<Entitlement>("GET", "/plan/status"));
  },

  // fase 2
  listWaAccounts: (brandId) => req("GET", `/whatsapp/accounts${qs({ brandId })}`),
  createWaAccount: (input) => req("POST", "/whatsapp/accounts", input),
  updateWaAccount: (id, patch) => req("PATCH", `/whatsapp/accounts/${id}`, patch),
  waAccountAction: (id, action) => req("POST", `/whatsapp/accounts/${id}/${action}`),
  waQr: (id) => req("GET", `/whatsapp/accounts/${id}/qr`),
  listTemplates: (brandId) => req("GET", `/templates${qs({ brandId })}`),
  saveTemplate: (t) => (t.id ? req("PUT", `/templates/${t.id}`, t) : req("POST", "/templates", t)),
  async listBonuses(brandId) {
    const ids = brandId ? [brandId] : (await req<{ id: string }[]>("GET", "/brands")).map((b) => b.id);
    return (await Promise.all(ids.map(brandBonuses))).flat();
  },
  async saveBonus(b) {
    const v = b.id ? await req<BonusView>("PATCH", `/bonuses/${b.id}`, bonusBody(b)) : await req<BonusView>("POST", `/brands/${b.brandId}/bonuses`, bonusBody(b));
    return (await brandBonuses(v.brandId)).find((x) => x.id === v.id)!;
  },
  listJourneys: (brandId) => req("GET", `/journeys${qs({ brandId })}`),
  journeyLibrary: () => req("GET", "/journeys/library"),
  saveJourney: (j) => (j.id ? req("PUT", `/journeys/${j.id}`, j) : req("POST", "/journeys", j)),
  setJourneyStatus: (id, status) => req("POST", `/journeys/${id}/status`, { status }),
  automationState: (brandId) => req("GET", `/automation/state${qs({ brandId })}`),
  setPauseAll: (brandId, paused) => req("POST", `/automation/pause`, { brandId, paused }),
  listCampaigns: (brandId) => req("GET", `/campaigns${qs({ brandId })}`),
  estimateAudience: (input) => req("POST", "/campaigns/estimate", input),
  createCampaign: (input) => req("POST", "/campaigns", input),
  listConversations: (p) => req("GET", `/conversations${qs(p)}`),
  conversationMessages: (id) => req("GET", `/conversations/${id}/messages`),
  playerConversation: (playerId) => req("GET", `/players/${playerId}/conversation`),
  sendMessage: (id, text) => req("POST", `/conversations/${id}/messages`, { text }),
  assignConversation: (id, userId) => req("POST", `/conversations/${id}/assign`, { userId }),
  listTeams: (brandId) => req("GET", `/teams${qs({ brandId })}`),
  updateTeam: (id, patch) => req("PATCH", `/teams/${id}`, patch),
  transferPortfolio: (input) => req("POST", "/teams/transfer", input),

  subscribe(handler) {
    ensureSocket();
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
};
