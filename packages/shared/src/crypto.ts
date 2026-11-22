/**
 * Criptografia comum da API e dos servicos (gateway de WhatsApp, Meta CAPI). SO NODE: nao exportado em "/browser".
 *
 *   chave derivada = HKDF-SHA256(APP_ENCRYPTION_KEY, salt vazio, info, 32 bytes)   (a chave mestra nunca e usada direto)
 *   formato        = "v1.<iv b64url>.<tag b64url>.<ciphertext b64url>"             (AES-256-GCM, iv de 12 bytes)
 *
 * Infos em uso (nao mude: dados gravados dependem delas):
 *   "crm:enc:v1"        criptografia de dados pessoais e segredos (API, gateway, CAPI)
 *   "crm:hash:v1"       hash deterministico de busca (celular/e-mail) na API
 *   "crm:wa-person:v1"  chave de pessoa no gateway de WhatsApp
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const KEY_INFO = {
  enc: "crm:enc:v1",
  hash: "crm:hash:v1",
  waPerson: "crm:wa-person:v1",
} as const;

export function masterKeyFromBase64(masterB64: string | undefined): Buffer {
  if (!masterB64) throw new Error("APP_ENCRYPTION_KEY nao definida");
  const master = Buffer.from(masterB64, "base64");
  if (master.length < 32) throw new Error("APP_ENCRYPTION_KEY deve ter 32 bytes em base64 (openssl rand -base64 32)");
  return master;
}

export function deriveKey(master: Buffer, info: string): Buffer {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), info, 32));
}

export function encryptV1(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptV1(blob: string, key: Buffer): string {
  const [v, iv, tag, ct, extra] = blob.split(".");
  if (v !== "v1" || !iv || !tag || ct === undefined || extra !== undefined) throw new Error("formato de dado criptografado invalido (esperado v1.iv.tag.ct)");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

/** Hash deterministico (HMAC-SHA256 hex) para buscar/deduplicar sem guardar o valor em claro. */
export function lookupHash(value: string, hashKey: Buffer): string {
  return createHmac("sha256", hashKey).update(value).digest("hex");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Comparacao de textos em tempo constante (tokens). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Atalho: as chaves usadas pelos servicos a partir da chave mestra em base64. */
export function serviceKeys(masterB64: string | undefined): { enc: Buffer; hash: Buffer; waPerson: Buffer } {
  const m = masterKeyFromBase64(masterB64);
  return { enc: deriveKey(m, KEY_INFO.enc), hash: deriveKey(m, KEY_INFO.hash), waPerson: deriveKey(m, KEY_INFO.waPerson) };
}
