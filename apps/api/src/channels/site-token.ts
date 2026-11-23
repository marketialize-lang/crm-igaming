import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";

/**
 * Autenticacao do site da casa (navegador do jogador):
 *  - `X-Brand-Key`: chave PUBLICA da casa (a mesma da ingestao; pode ficar no JavaScript do site);
 *  - `Authorization: Bearer <token>`: token do jogador, ASSINADO PELO SERVIDOR DA CASA com o segredo da chave (nunca vai ao navegador):
 *      payload = base64url(JSON.stringify({ p: <player_id da casa>, e: <expira em, segundos unix> }))
 *      token   = payload + "." + base64url(HMAC_SHA256(segredo, "site-player.v1:" + chavePublica + ":" + payload))
 */
export const PLAYER_TOKEN_MAX_TTL_SECONDS = 7 * 86_400;

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("base64url");
function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function signPlayerToken(secret: string, publicKey: string, externalId: string, expiresAtSeconds: number): string {
  const payload = b64u(JSON.stringify({ p: externalId, e: Math.floor(expiresAtSeconds) }));
  return `${payload}.${mac(secret, `site-player.v1:${publicKey}:${payload}`)}`;
}

export type PlayerTokenCheck = { ok: true; externalId: string } | { ok: false; reason: "missing" | "malformed" | "bad_signature" | "expired" | "ttl_too_long" };

export function verifyPlayerToken(secret: string, publicKey: string, token: string | undefined, nowSeconds = Math.floor(Date.now() / 1000)): PlayerTokenCheck {
  if (!token) return { ok: false, reason: "missing" };
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return { ok: false, reason: "malformed" };
  if (!safeEq(sig, mac(secret, `site-player.v1:${publicKey}:${payload}`))) return { ok: false, reason: "bad_signature" };
  let d: { p?: unknown; e?: unknown };
  try {
    d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (typeof d.p !== "string" || !d.p || d.p.length > 256 || typeof d.e !== "number") return { ok: false, reason: "malformed" };
  if (d.e <= nowSeconds) return { ok: false, reason: "expired" };
  if (d.e - nowSeconds > PLAYER_TOKEN_MAX_TTL_SECONDS + 60) return { ok: false, reason: "ttl_too_long" };
  return { ok: true, externalId: d.p };
}

/** Token de evento/descadastro de UMA mensagem (pixel de abertura, descadastro, eventos do service worker). Sem expiracao: o link vive no e-mail. */
export type EventPurpose = "open" | "unsub" | "evt";
const instanceSecret = () => `crm-channels.v1:${config.sessionSecret}`;

export function signEventToken(purpose: EventPurpose, tenantId: string, messageId: string): string {
  const payload = b64u(`${tenantId}.${messageId}`);
  return `${payload}.${mac(instanceSecret(), `${purpose}:${payload}`).slice(0, 32)}`;
}

export function verifyEventToken(purpose: EventPurpose, token: string): { tenantId: string; messageId: string } | null {
  const [payload, sig, extra] = String(token ?? "").split(".");
  if (!payload || !sig || extra !== undefined || token.length > 200) return null;
  if (!safeEq(sig, mac(instanceSecret(), `${purpose}:${payload}`).slice(0, 32))) return null;
  const [tenantId, messageId] = Buffer.from(payload, "base64url").toString("utf8").split(".");
  const uuid = /^[0-9a-f-]{36}$/i;
  return tenantId && messageId && uuid.test(tenantId) && uuid.test(messageId) ? { tenantId, messageId } : null;
}
