/**
 * Criptografia do gateway: usa o helper comum de @crm/shared (mesma derivacao HKDF e formato "v1.iv.tag.ct" da API).
 * A chave mestra nunca e usada diretamente (G-4).
 */
import { createHmac } from "node:crypto";
import { decryptV1, deriveKey, encryptV1, KEY_INFO, masterKeyFromBase64, safeEqual } from "@crm/shared";

export { safeEqual };

export interface GatewayKeys {
  enc: Buffer;
  person: Buffer;
}

export function deriveKeys(masterB64: string | undefined): GatewayKeys {
  const master = masterKeyFromBase64(masterB64);
  return { enc: deriveKey(master, KEY_INFO.enc), person: deriveKey(master, KEY_INFO.waPerson) };
}

export const encryptSecret = encryptV1;
export const decryptSecret = decryptV1;

/** Chave estavel e anonima de uma pessoa dentro do dono (nunca guardamos o celular em claro no Redis). */
export function personKey(tenantId: string, phoneE164: string, personSecret: Buffer): string {
  return createHmac("sha256", personSecret).update(`${tenantId}|${phoneE164}`).digest("base64url").slice(0, 32);
}

/** Assinatura dos webhooks da Meta: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app_secret, corpo bruto). */
export function verifyMetaSignature(appSecret: string, rawBody: Buffer | string, header: string | undefined): boolean {
  if (!appSecret || !header || !header.startsWith("sha256=")) return false;
  return safeEqual("sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex"), header);
}

/** Usado so em testes/scripts: assina como a Meta assinaria. */
export function signMeta(appSecret: string, rawBody: Buffer | string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}
