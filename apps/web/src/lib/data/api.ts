"use client";
import { io, type Socket } from "socket.io-client";
import type { PlayerFilters, Temperature, WsServerMessage } from "@crm/shared/browser";
import { ApiRequestError, type DataSource } from "./types";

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
  const res = await fetch(BASE + path, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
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

  subscribe(handler) {
    ensureSocket();
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  },
};
