/**
 * Montagem do payload da Conversions API (funcoes puras).
 *
 * user_data (spec fase 3 §7.4):
 *   COM hash SHA-256 (normalizado antes): em, ph, external_id, country, fn, ln
 *   SEM hash (como a Meta exige):          fbp, fbc, client_ip_address, client_user_agent
 * Nenhum outro dado pessoal sai do servidor.
 */
import { normalizePhone, sha256Hex } from "@crm/shared";
import type { CapiSendRequest, CapiUser, EventMap, PixelConfig } from "./contract.js";

export interface MetaUserData {
  em?: string[];
  ph?: string[];
  external_id?: string[];
  country?: string[];
  fn?: string[];
  ln?: string[];
  fbp?: string;
  fbc?: string;
  client_ip_address?: string;
  client_user_agent?: string;
}

export interface MetaServerEvent {
  event_name: string;
  event_time: number;
  event_id: string;
  action_source: "website" | "system_generated";
  event_source_url?: string;
  user_data: MetaUserData;
  custom_data?: { value: number; currency: string };
}

// ------------------------------------------------------------------------------------------ normalizacao

/** E-mail: sem espacos, minusculas. Invalido => null. */
export function normalizeEmail(raw: string | undefined): string | null {
  if (!raw) return null;
  const e = raw.replace(/\s+/g, "").toLowerCase();
  return /^[^@]+@[^@]+\.[^@]+$/.test(e) ? e : null;
}

/** Celular: so digitos com codigo do pais, sem "+". Mesma regra de toda a plataforma: `normalizePhone` do @crm/shared (M-2: DDD 55). */
export function normalizePhoneForMeta(raw: string | undefined, country?: string): string | null {
  const e164 = normalizePhone(raw, country);
  return e164 ? e164.slice(1) : null;
}

/**
 * Nome (M-1/M-3, documentacao da Meta e spec fase 3 §7.4): Unicode NFC, minusculas com regra NEUTRA de idioma
 * (`toLowerCase`, nunca `toLocaleLowerCase`), sem pontuacao, digitos nem espacos, MANTENDO acentos e qualquer alfabeto.
 *   "Valéry" -> "valéry" (vetor da Meta 08e1996b...), "정" -> "정" (vetor 8fa8cd9c...), "ガ" fica "ガ" (dakuten mantido).
 * Marcas combinantes (\p{M}: vogais/tons do tailandes, devanagari...) sao mantidas; so caem pontuacao, simbolos e digitos.
 */
export function normalizeName(raw: string | undefined): string | null {
  if (!raw) return null;
  const n = raw.normalize("NFC").toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}]/gu, "");
  return n || null;
}

export function normalizeCountry(raw: string | undefined): string | null {
  if (!raw) return null;
  const c = raw.trim().toLowerCase();
  return /^[a-z]{2}$/.test(c) ? c : null;
}

export function splitName(user: CapiUser): { fn: string | null; ln: string | null } {
  if (user.firstName || user.lastName) return { fn: normalizeName(user.firstName), ln: normalizeName(user.lastName) };
  const parts = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { fn: null, ln: null };
  return { fn: normalizeName(parts[0]), ln: parts.length > 1 ? normalizeName(parts.at(-1)) : null };
}

/** external_id = SHA-256 de "<brandId>:<player_id da casa>". */
export function externalId(brandId: string, externalPlayerId: string): string {
  return sha256Hex(`${brandId}:${externalPlayerId}`);
}

/** fbc a partir do fbclid: "fb.1.<ms do cadastro>.<fbclid>". */
export function fbcFromFbclid(fbclid: string, atIso: string): string {
  return `fb.1.${Date.parse(atIso)}.${fbclid}`;
}

export function buildUserData(req: Pick<CapiSendRequest, "brandId" | "externalPlayerId" | "event">, user: CapiUser): MetaUserData {
  const u: MetaUserData = {};
  const em = normalizeEmail(user.email);
  if (em) u.em = [sha256Hex(em)];
  const ph = normalizePhoneForMeta(user.phone, user.country);
  if (ph) u.ph = [sha256Hex(ph)];
  u.external_id = [externalId(req.brandId, req.externalPlayerId)];
  const country = normalizeCountry(user.country);
  if (country) u.country = [sha256Hex(country)];
  const { fn, ln } = splitName(user);
  if (fn) u.fn = [sha256Hex(fn)];
  if (ln) u.ln = [sha256Hex(ln)];
  if (user.fbp) u.fbp = user.fbp;
  if (user.fbc) u.fbc = user.fbc;
  else if (user.fbclid) u.fbc = fbcFromFbclid(user.fbclid, user.registeredAt ?? req.event.occurredAt);
  if (user.ip) u.client_ip_address = user.ip;
  if (user.userAgent) u.client_user_agent = user.userAgent;
  return u;
}

// ------------------------------------------------------------------------------------------ mapeamento

/** Nomes dos eventos Meta para o evento do contrato (spec fase 3 §7.3). */
export function mapEventNames(req: Pick<CapiSendRequest, "source" | "event">, map: EventMap): string[] {
  if (req.source === "cadastro") return map.cadastro ? [map.cadastro] : [];
  const out: string[] = [];
  if (map.deposito) out.push(map.deposito);
  const seq = req.event.depositSeq ?? 0;
  if (seq === 1 && map.ftd) out.push(map.ftd);
  if (seq === 2 && map.segundoDeposito) out.push(map.segundoDeposito);
  return out;
}

export class PayloadError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Valor e moeda para a Meta (ISO 4217). Moeda nao ISO (USDT...) exige `metaValue` vindo da API. */
export function purchaseValue(req: Pick<CapiSendRequest, "event">): { value: number; currency: string } {
  const e = req.event;
  const v = e.metaValue ?? (e.amount && e.currency ? { amount: e.amount, currency: e.currency } : undefined);
  if (!v) throw new PayloadError("sem_valor", "deposito sem amount/currency");
  if (!/^[A-Z]{3}$/.test(v.currency)) throw new PayloadError("moeda_nao_iso", `moeda ${v.currency} nao e ISO 4217: a API deve mandar event.metaValue`);
  // So serializacao: a Meta exige numero JSON; nenhuma conta e feita com este valor.
  return { value: Number(v.amount), currency: v.currency };
}

/**
 * Eventos Meta de um pedido. action_source = "website" quando ha user agent e URL (exigidos pela Meta para web);
 * sem isso, "system_generated" (deposito confirmado pelo servidor da casa), para a Meta nao recusar o lote inteiro.
 */
export function buildMetaEvents(req: CapiSendRequest, user: CapiUser, pixel: Pick<PixelConfig, "eventMap" | "websiteUrl">): MetaServerEvent[] {
  const names = mapEventNames(req, pixel.eventMap);
  if (!names.length) return [];
  const user_data = buildUserData(req, user);
  const url = req.event.pageUrl ?? pixel.websiteUrl;
  const web = Boolean(user_data.client_user_agent && url);
  const custom = req.source === "deposito" ? purchaseValue(req) : undefined;
  const event_time = Math.floor(Date.parse(req.event.occurredAt) / 1000);
  return names.map((event_name) => ({
    event_name,
    event_time,
    event_id: req.event.eventId,
    action_source: web ? "website" : "system_generated",
    ...(url ? { event_source_url: url } : {}),
    user_data,
    ...(custom ? { custom_data: custom } : {}),
  }));
}
