/**
 * Criptografia de segredos compartilhada com a API (tokens da Meta, segredo de plugins).
 * Formato: "v1:" + base64( iv[12] | tag[16] | ciphertext ), AES-256-GCM, chave = base64 de APP_ENCRYPTION_KEY (32 bytes).
 * A API deve usar exatamente este formato ao gravar/enviar as contas (ver docs/CONTRATO-WHATSAPP.md).
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function loadKey(b64: string | undefined): Buffer {
  if (!b64) throw new Error("APP_ENCRYPTION_KEY nao definida");
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("APP_ENCRYPTION_KEY deve ter 32 bytes em base64 (openssl rand -base64 32)");
  return key;
}

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function decryptSecret(enc: string, key: Buffer): string {
  if (!enc.startsWith("v1:")) throw new Error("segredo em formato desconhecido (esperado v1:)");
  const raw = Buffer.from(enc.slice(3), "base64");
  if (raw.length < 29) throw new Error("segredo corrompido");
  const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
}

/** Chave estavel e anonima de uma pessoa dentro do dono (nunca guardamos o celular em claro no Redis). */
export function personKey(tenantId: string, phoneE164: string, pepper: Buffer): string {
  return createHmac("sha256", pepper).update(`${tenantId}|${phoneE164}`).digest("base64url").slice(0, 32);
}

/** Pimenta derivada da chave mestra (para nao reutilizar a chave de criptografia diretamente no HMAC). */
export function derivePepper(key: Buffer): Buffer {
  return createHash("sha256").update(Buffer.concat([key, Buffer.from("wa-person-key")])).digest();
}

/** Assinatura dos webhooks da Meta: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app_secret, corpo bruto). */
export function verifyMetaSignature(appSecret: string, rawBody: Buffer | string, header: string | undefined): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from("sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
