"use client";
import { io, type Socket } from "socket.io-client";
import type { PlayerFilters, SessionUser, Temperature, WsServerMessage } from "@crm/shared/browser";
import { ApiRequestError, PREMIUM_MODULES, type Bonus, type DataSource, type LicenseStatus, type SignupInput } from "./types";

import { BASE, qs, req, reqAlt } from "./http";
import { fase2Api } from "./api-fase2";

/** Contato de vendas exibido no teste (configurado no build do painel). */
const SALES = {
  whatsapp: process.env.NEXT_PUBLIC_SALES_WHATSAPP || undefined,
  email: process.env.NEXT_PUBLIC_SALES_EMAIL || undefined,
  url: process.env.NEXT_PUBLIC_SALES_URL || undefined,
};

const signupBody = (i: SignupInput) => ({
  company: i.company,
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
  // 2FA: sem `totp` a API responde totp_required (o login pede o codigo); codigo errado = invalid_totp.
  login: (email, password, totp) => req("POST", "/auth/login", totp ? { email, password, totp } : { email, password }),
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
    const r = await reqAlt<{ expiresInMinutes?: number }>("POST", ["/trial/signup", "/signup"], signupBody(input));
    return { email: input.email, resendInSec: 60, expiresInMinutes: r?.expiresInMinutes };
  },
  async verifySignup(input, code) {
    const r = await reqAlt<{ apiKey?: { publicKey: string; secret: string; webhookUrl: string }; sampleEvents?: number }>("POST", ["/trial/verify", "/signup/verify"], { email: input.email, code });
    // /trial/verify ja devolve o cookie de sessao; a rota antiga (/signup/verify) nao, entao cai no login normal.
    const user = await req<SessionUser>("GET", "/auth/me").catch(() => req<SessionUser>("POST", "/auth/login", { email: input.email, password: input.password }));
    return { user, apiKey: r?.apiKey, sampleEvents: r?.sampleEvents };
  },
  // Reenviar = pedir o cadastro de novo (a API gera outro codigo e limita a 3 por e-mail/dia).
  resendSignupCode: (input) => apiSource.signup(input),
  license: async () => toLicense(await req<Entitlement>("GET", "/plan/status")),
  async uploadLicense(content) {
    await req("POST", "/license", { key: content.trim() });
    return toLicense(await req<Entitlement>("GET", "/plan/status"));
  },

  // fase 2, 2FA e vendedor (adaptador em api-fase2.ts)
  ...fase2Api,

  subscribe(handler) {
    ensureSocket();
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
};
