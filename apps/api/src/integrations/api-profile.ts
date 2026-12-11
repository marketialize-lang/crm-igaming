import { createHash } from "node:crypto";
import { z } from "zod";
import { EVENT_TYPES } from "@crm/shared";
import { applyMapping, isSafePath, mappingRulesSchema, type MappingRule } from "../ingest/mapping.js";

const path = z.string().max(200).refine((s) => !s || isSafePath(s));
export const apiRouteSchema = z.object({
  name: z.string().trim().min(1).max(80),
  path: z.string().min(1).max(1000).refine((s) => s.startsWith("/") && !s.startsWith("//") && !/[\\#{}?]/.test(s)),
  type: z.enum(EVENT_TYPES), rowsPath: path.default(""),
  rules: mappingRulesSchema.default([]), constants: z.record(z.string(), z.union([z.string().max(200), z.boolean(), z.number()])).default({}),
  sinceParam: z.string().regex(/^[\w.-]{1,80}$/).optional(), untilParam: z.string().regex(/^[\w.-]{1,80}$/).optional(),
  dateFormat: z.enum(["iso", "unix_seconds", "unix_milliseconds"]).default("iso"),
  pageParam: z.string().regex(/^[\w.-]{1,80}$/).optional(), pageSizeParam: z.string().regex(/^[\w.-]{1,80}$/).optional(),
  pageMode: z.enum(["number", "offset", "cursor"]).default("number"), cursorPath: path.optional(),
  pageSize: z.number().int().min(1).max(500).default(100),
}).strict().refine((r) => r.pageMode !== "cursor" || !!r.pageParam && !!r.cursorPath, { message: "cursor_pagination_requires_param_and_path" });
export const apiProfileSchema = z.object({
  version: z.literal(1), name: z.string().trim().min(1).max(100),
  baseUrl: z.string().url().max(1000).refine((s) => { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && ["", "443", "8443"].includes(u.port); }),
  auth: z.enum(["bearer", "header", "none"]).default("bearer"),
  authHeader: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,79}$/).refine((s) => !/^(host|cookie|content-length|connection|transfer-encoding|proxy-.*|accept|content-type)$/i.test(s)).default("X-API-Key"),
  routes: z.array(apiRouteSchema).min(1).max(23),
}).strict();
export type ApiProfile = z.infer<typeof apiProfileSchema>;
export type ApiRoute = z.infer<typeof apiRouteSchema>;
export const isoDate = z.string().datetime({ offset: true });
export const connectionSchema = z.object({ profile: apiProfileSchema, credential: z.string().max(4000).refine((s) => !/[\r\n]/.test(s)).optional(),
  followLive: z.boolean().default(true), enableAutomations: z.boolean().default(false),
  startAt: isoDate, endAt: isoDate.nullable().default(null), intervalSeconds: z.number().int().min(60).max(3600).default(60),
}).strict().refine((b) => !b.endAt || Date.parse(b.endAt) > Date.parse(b.startAt), { message: "invalid_period" });
export type ConnectionInput = z.infer<typeof connectionSchema>;
export function readPath(value: unknown, key: string): unknown {
  if (!key) return value;
  if (!isSafePath(key)) return undefined;
  return key.split(".").reduce<unknown>((v, k) => v !== null && typeof v === "object" && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined, value);
}
export function rowArray(body: unknown, rowsPath: string): Record<string, unknown>[] {
  let value = readPath(body, rowsPath);
  if (!rowsPath && !Array.isArray(value)) {
    value = ["data", "results", "items", "events", "data.items", "data.data"].map((key) => readPath(body, key)).find(Array.isArray);
  }
  if (!Array.isArray(value) || value.length > 500 || value.some((v) => !v || typeof v !== "object" || Array.isArray(v))) throw new Error("invalid_rows");
  return value;
}
export function leafPaths(value: Record<string, unknown>, prefix = "", depth = 0): string[] {
  if (depth > 5) return [];
  return Object.entries(value).flatMap(([key, v]) => {
    const p = prefix ? `${prefix}.${key}` : key;
    if (!isSafePath(p)) return [];
    return v && typeof v === "object" && !Array.isArray(v) ? leafPaths(v as Record<string, unknown>, p, depth + 1) : [p];
  }).slice(0, 150);
}
const aliases: Record<string, string[]> = {
  player_id: ["player_id", "user_id", "uid", "player.id", "user.id", "jogador_id"],
  occurred_at: ["occurred_at", "updated_at", "created_at", "date", "timestamp", "data"],
  name: ["name", "nome"], phone: ["phone", "mobile", "telefone"], email: ["email"],
  amount: ["amount", "valor", "value"], currency: ["currency", "moeda"],
  transaction_id: ["transaction_id", "payment_id", "id"], bet_id: ["bet_id", "id"], bonus_grant_id: ["bonus_grant_id", "id"],
  stake: ["stake"], payout: ["payout"], category: ["category"], active: ["active"], date: ["date"], bets_count: ["bets_count"],
  country: ["country"], ref_id: ["ref_id"], method: ["method"], gateway: ["gateway"], ticket_id: ["ticket_id", "id"],
};
export function suggestRules(fields: string[], type: string): MappingRule[] {
  const wanted = { ...aliases };
  if (type === "cadastro" || type === "atualizacao_jogador") wanted.player_id = [...wanted.player_id!, "id"];
  return Object.entries(wanted).flatMap(([to, names]) => {
    if (to === "date" && type !== "resumo_apostas") return [];
    if (to === "transaction_id" && !/deposito|saque|chargeback/.test(type) || to === "bet_id" && type !== "aposta" || to === "bonus_grant_id" && !type.startsWith("bonus_") || to === "ticket_id" && !type.startsWith("ticket_")) return [];
    const from = names.find((n) => fields.includes(n));
    return from ? [{ from, to, ...(["player_id", "transaction_id", "bet_id", "bonus_grant_id", "amount", "stake", "payout"].includes(to) ? { transform: "to_string" as const } : {}) }] : [];
  });
}
function canonical(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return JSON.stringify(value) ?? "null";
}
export function mapApiRow(row: Record<string, unknown>, route: ApiRoute): Record<string, unknown> {
  const mapped = applyMapping(row, route.rules);
  // Project only selected fields: provider payloads may contain unrelated credentials or PII.
  const event: Record<string, unknown> = { ...route.constants, type: route.type };
  for (const rule of route.rules) { const v = readPath(mapped, rule.to); if (v !== undefined && !rule.to.includes(".")) event[rule.to] = v; }
  if (!event.event_id) event.event_id = `api-${createHash("sha256").update(canonical(event)).digest("hex")}`;
  return event;
}
export function routeUrl(profile: ApiProfile, route: ApiRoute, start: string, end: string, page: number, cursor?: string): URL {
  const base = new URL(profile.baseUrl.endsWith("/") ? profile.baseUrl : profile.baseUrl + "/");
  const url = new URL(base.pathname.replace(/\/$/, "") + route.path, base.origin);
  if (url.origin !== base.origin || url.username || url.password) throw new Error("invalid_origin");
  const dateValue = (s: string) => route.dateFormat === "unix_seconds" ? String(Math.floor(Date.parse(s) / 1000)) : route.dateFormat === "unix_milliseconds" ? String(Date.parse(s)) : s;
  if (route.sinceParam) url.searchParams.set(route.sinceParam, dateValue(start));
  if (route.untilParam) url.searchParams.set(route.untilParam, dateValue(end));
  if (route.pageParam && route.pageMode === "number") url.searchParams.set(route.pageParam, String(page));
  if (route.pageParam && route.pageMode === "offset") url.searchParams.set(route.pageParam, String((page - 1) * route.pageSize));
  if (route.pageParam && route.pageMode === "cursor" && cursor) url.searchParams.set(route.pageParam, cursor);
  if (route.pageSizeParam) url.searchParams.set(route.pageSizeParam, String(route.pageSize));
  return url;
}
/** Reads the uploaded description locally. Never resolves $ref URLs or executes operations. */
export function importApiProfile(input: unknown): ApiProfile {
  const ready = apiProfileSchema.safeParse(input);
  if (ready.success) return ready.data;
  const doc = input as any;
  if (!doc || typeof doc !== "object" || !doc.openapi || !doc.paths) throw new Error("invalid_profile");
  const baseUrl = doc.servers?.[0]?.url;
  const routes = Object.entries(doc.paths).flatMap(([path, entry]: [string, any]) => {
    if (!entry?.get || path.includes("{")) return [];
    const text = `${path} ${entry.get.operationId ?? ""}`.toLowerCase();
    const type = /withdraw|saque/.test(text) ? "saque_solicitado" : /deposit|deposito/.test(text) ? "deposito" : /player|user|jogador/.test(text) ? "cadastro" : /bet|aposta/.test(text) ? "aposta" : null;
    return type ? [{ name: entry.get.summary?.slice(0, 80) || path.slice(0, 80), path, type, rules: [] }] : [];
  }).slice(0, 23);
  return apiProfileSchema.parse({ version: 1, name: String(doc.info?.title ?? "API").slice(0, 100), baseUrl, routes });
}
