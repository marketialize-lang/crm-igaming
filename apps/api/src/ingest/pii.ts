import { crmEventSchema, maskPhone, normalizePhone } from "@crm/shared";
import type { CryptoService } from "../common/crypto.service.js";

/**
 * Protecao de dados pessoais nos eventos brutos (A1 / A-2 e B-1).
 * Antes de gravar em events_raw:
 *  - phone  -> phone_enc (AES-256-GCM) + phone_masked
 *  - email  -> email_enc + email_masked
 *  - ip     -> ip_hash (HMAC) + ip_enc (para a Conversions API) ; device_id -> device_hash (HMAC) ; document_hash -> document_hmac (HMAC)
 *  - campos fora do contrato ("extra") e o payload original do mapeamento -> criptografados em bloco
 * O log de eventos devolve so a versao redigida; o payload completo exige permissao + auditoria.
 */
export const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/** JSON.parse sem chaves perigosas (defesa contra poluicao de prototipo). */
export function safeJsonParse(raw: string): unknown {
  return JSON.parse(raw, (k, v) => (FORBIDDEN_KEYS.has(k) ? undefined : v));
}

const ENVELOPE = ["event_id", "type", "occurred_at", "player_id", "schema_version"];
/** Campos aceitos fora do contrato v1, mas que o CRM usa (pedido ao shared). */
const EXTRA_KNOWN = ["birth_date"];

function knownKeys(type: unknown): Set<string> {
  if (typeof type !== "string") return new Set([...ENVELOPE, ...EXTRA_KNOWN]);
  const schema = crmEventSchema as any;
  // Zod 3 exposes `optionsMap`; Zod 4 exposes the union alternatives as `options`.
  // Keep contract fields recognizable so PII fields are encrypted individually and
  // preserved for downstream processing instead of being buried in `_extra_enc`.
  const option = schema.optionsMap?.get(type) ?? schema.options?.find((candidate: any) =>
    (candidate.shape?.type?.value ?? candidate._zod?.def?.shape?.type?.value) === type,
  );
  const shape = option?.shape ? Object.keys(option.shape) : [];
  return new Set([...ENVELOPE, ...shape, ...EXTRA_KNOWN]);
}

export function maskEmail(e: string): string {
  const [u, d] = e.split("@");
  if (!u || !d) return "•••";
  return `${u[0]}•••@${d}`;
}

export function protectPayload(
  crypto: CryptoService,
  ev: Record<string, unknown>,
  opts: { original?: Record<string, unknown> | null; country?: string | null } = {},
): Record<string, unknown> {
  const known = knownKeys(ev.type);
  const out: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ev)) {
    if (FORBIDDEN_KEYS.has(k) || k === "_original") continue;
    if (k === "extra" || !known.has(k)) {
      extra[k] = v;
      continue;
    }
    switch (k) {
      case "phone": {
        if (typeof v === "string" && v) {
          out.phone_enc = crypto.encrypt(v);
          const e164 = normalizePhone(v, (ev.country as string) ?? opts.country ?? null);
          out.phone_masked = e164 ? maskPhone(e164) : "••••";
        }
        break;
      }
      case "email":
        if (typeof v === "string" && v) {
          out.email_enc = crypto.encrypt(v);
          out.email_masked = maskEmail(v);
        }
        break;
      case "ip":
        if (typeof v === "string" && v) {
          out.ip_hash = crypto.lookupHash("ip:" + v).slice(0, 32);
          out.ip_enc = crypto.encrypt(v); // client_ip_address da Conversions API (Fase 3)
        }
        break;
      case "device_id":
        if (typeof v === "string" && v) out.device_hash = crypto.lookupHash("dev:" + v).slice(0, 32);
        break;
      case "document_hash":
        if (typeof v === "string" && v) out.document_hmac = crypto.lookupHash("doc:" + v).slice(0, 32);
        break;
      default:
        out[k] = v;
    }
  }
  if (Object.keys(extra).length) out._extra_enc = crypto.encrypt(JSON.stringify(extra));
  if (opts.original) out._original_enc = crypto.encrypt(JSON.stringify(opts.original));
  return out;
}

/** Versao para o log de eventos: sem nenhum campo criptografado. */
export function redactForLog(p: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!p || typeof p !== "object") return p;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (k.endsWith("_enc")) continue;
    // eventos antigos (antes da protecao) — nunca devolver em claro
    if (k === "phone" && typeof v === "string") out.phone_masked = maskPhone(v) ?? "••••";
    else if (k === "email" && typeof v === "string") out.email_masked = maskEmail(v);
    else if (k === "ip" || k === "device_id" || k === "_original") continue;
    else out[k] = v;
  }
  if (p._extra_enc) out._extra = "(criptografado)";
  if (p._original_enc) out._original = "(criptografado)";
  return out;
}

/** Payload completo descriptografado (so com permissao + auditoria). */
export function revealPayload(crypto: CryptoService, p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === "phone_enc" && typeof v === "string") out.phone = crypto.decrypt(v);
    else if (k === "email_enc" && typeof v === "string") out.email = crypto.decrypt(v);
    else if (k === "ip_enc" && typeof v === "string") out.ip = crypto.decrypt(v);
    else if (k === "_extra_enc" && typeof v === "string") Object.assign(out, { extra_fields: JSON.parse(crypto.decrypt(v)) });
    else if (k === "_original_enc" && typeof v === "string") out._original = JSON.parse(crypto.decrypt(v));
    else out[k] = v;
  }
  return out;
}

/** Le o celular/e-mail do payload (novo formato criptografado ou antigo em claro). */
export function payloadPhone(crypto: CryptoService, ev: Record<string, any>): string | null {
  if (typeof ev.phone_enc === "string") return crypto.decrypt(ev.phone_enc);
  return typeof ev.phone === "string" ? ev.phone : null;
}
export function payloadEmail(crypto: CryptoService, ev: Record<string, any>): string | null {
  if (typeof ev.email_enc === "string") return crypto.decrypt(ev.email_enc);
  return typeof ev.email === "string" ? ev.email : null;
}
export function payloadIpHash(crypto: CryptoService, ev: Record<string, any>): string | null {
  if (typeof ev.ip_hash === "string") return ev.ip_hash;
  return typeof ev.ip === "string" ? crypto.lookupHash("ip:" + ev.ip).slice(0, 32) : null;
}
export function payloadDeviceHash(crypto: CryptoService, ev: Record<string, any>): string | null {
  if (typeof ev.device_hash === "string") return ev.device_hash;
  return typeof ev.device_id === "string" ? crypto.lookupHash("dev:" + ev.device_id).slice(0, 32) : null;
}
export function payloadDocumentHmac(crypto: CryptoService, ev: Record<string, any>): string | null {
  if (typeof ev.document_hmac === "string") return ev.document_hmac;
  return typeof ev.document_hash === "string" ? crypto.lookupHash("doc:" + ev.document_hash).slice(0, 32) : null;
}
