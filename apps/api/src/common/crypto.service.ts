import { Injectable } from "@nestjs/common";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { config } from "../config.js";

/**
 * Criptografia de dados pessoais e segredos (AES-256-GCM) + hashes deterministicos para busca.
 * Formato: "v1.<iv b64url>.<tag b64url>.<ciphertext b64url>" (sem contexto) ou "v2...." (V15-19: com AAD = contexto, ex. "tenant:coluna": o texto
 * cifrado copiado para outra coluna/tenant nao decifra). `decrypt` aceita os dois (v1 legado nao tem contexto).
 */
@Injectable()
export class CryptoService {
  private readonly encKey: Buffer;
  private readonly hashKey: Buffer;

  constructor() {
    const master = Buffer.from(config.encryptionKey, "base64");
    if (master.length < 32) throw new Error("APP_ENCRYPTION_KEY deve ter 32 bytes em base64");
    this.encKey = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "crm:enc:v1", 32));
    this.hashKey = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), "crm:hash:v1", 32));
  }

  encrypt(plain: string, aad?: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.encKey, iv);
    if (aad) c.setAAD(Buffer.from(aad, "utf8"));
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return [aad ? "v2" : "v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  }

  decrypt(blob: string, aad?: string): string {
    const [v, iv, tag, ct] = blob.split(".");
    if ((v !== "v1" && v !== "v2") || !iv || !tag || !ct) throw new Error("formato de dado criptografado invalido");
    if (v === "v2" && !aad) throw new Error("dado criptografado exige contexto (AAD)");
    const d = createDecipheriv("aes-256-gcm", this.encKey, Buffer.from(iv, "base64url"));
    if (v === "v2") d.setAAD(Buffer.from(aad!, "utf8"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
  }

  /** Hash deterministico (HMAC) para buscar/deduplicar celular sem guarda-lo em claro. */
  lookupHash(value: string): string {
    return createHmac("sha256", this.hashKey).update(value).digest("hex");
  }

  static sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
  }

  static randomToken(bytes = 32): string {
    return randomBytes(bytes).toString("base64url");
  }
}
