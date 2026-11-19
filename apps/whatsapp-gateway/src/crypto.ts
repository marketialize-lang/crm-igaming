/**
 * Criptografia de segredos — MESMO formato e MESMA derivacao de chave da API (apps/api/src/common/crypto.service.ts):
 *   chave de criptografia = HKDF-SHA256(APP_ENCRYPTION_KEY, salt vazio, info "crm:enc:v1", 32 bytes)
 *   formato               = "v1.<iv b64url>.<tag b64url>.<ciphertext b64url>"  (AES-256-GCM, iv de 12 bytes)
 * A chave mestra NUNCA e usada diretamente (G-4). A chave de pessoa usa outra derivacao ("crm:wa-person:v1").
 * Pedido ao diretor: mover encrypt/decrypt/deriveKeys para @crm/shared e usar o mesmo helper nos dois servicos.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export interface GatewayKeys {
  enc: Buffer;
  person: Buffer;
}

export function deriveKeys(masterB64: string | undefined): GatewayKeys {
  if (!masterB64) throw new Error("APP_ENCRYPTION_KEY nao definida");
  const master = Buffer.from(masterB64, "base64");
  if (master.length < 32) throw new Error("APP_ENCRYPTION_KEY deve ter 32 bytes em base64 (openssl rand -base64 32)");
  return {
    enc: Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "crm:enc:v1", 32)),
    person: Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "crm:wa-person:v1", 32)),
  };
}

export function encryptSecret(plain: string, encKey: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encKey, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptSecret(blob: string, encKey: Buffer): string {
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("formato de dado criptografado invalido (esperado v1.iv.tag.ct)");
  const d = createDecipheriv("aes-256-gcm", encKey, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

/** Chave estavel e anonima de uma pessoa dentro do dono (nunca guardamos o celular em claro no Redis). */
export function personKey(tenantId: string, phoneE164: string, personSecret: Buffer): string {
  return createHmac("sha256", personSecret).update(`${tenantId}|${phoneE164}`).digest("base64url").slice(0, 32);
}

/** Comparacao em tempo constante de textos (tokens de verificacao). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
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
