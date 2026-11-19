import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, personKey, signMeta, verifyMetaSignature } from "../crypto.js";
import { KEYS, MASTER, TENANT } from "./helpers.js";

/** Copia fiel do algoritmo da API (apps/api/src/common/crypto.service.ts) para provar a compatibilidade (G-4). */
const apiKey = Buffer.from(hkdfSync("sha256", Buffer.from(MASTER, "base64"), Buffer.alloc(0), "crm:enc:v1", 32));
function apiEncrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", apiKey, iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}
function apiDecrypt(blob: string) {
  const [, iv, tag, ct] = blob.split(".");
  const d = createDecipheriv("aes-256-gcm", apiKey, Buffer.from(iv!, "base64url"));
  d.setAuthTag(Buffer.from(tag!, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct!, "base64url")), d.final()]).toString("utf8");
}

test("G-4: o gateway le o que a API grava e vice-versa (mesma derivacao HKDF e formato)", () => {
  assert.equal(decryptSecret(apiEncrypt("EAAG-token-da-meta"), KEYS.enc), "EAAG-token-da-meta");
  assert.equal(apiDecrypt(encryptSecret("segredo-do-plugin", KEYS.enc)), "segredo-do-plugin");
  assert.ok(!KEYS.enc.equals(Buffer.from(MASTER, "base64")), "a chave mestra nunca e usada diretamente");
  assert.ok(!KEYS.enc.equals(KEYS.person));
});

test("dado adulterado ou em formato antigo e recusado", () => {
  const blob = encryptSecret("x", KEYS.enc);
  const parts = blob.split(".");
  parts[3] = Buffer.from("outro").toString("base64url");
  assert.throws(() => decryptSecret(parts.join("."), KEYS.enc));
  assert.throws(() => decryptSecret("v1:AAAA", KEYS.enc));
});

test("chave de pessoa: estavel, separada por dono, sem o celular em claro", () => {
  const a = personKey(TENANT, "+5511988887777", KEYS.person);
  assert.equal(a, personKey(TENANT, "+5511988887777", KEYS.person));
  assert.notEqual(a, personKey("33333333-3333-4333-8333-333333333333", "+5511988887777", KEYS.person));
  assert.ok(!a.includes("988887777"));
});

test("assinatura da Meta: confere no corpo bruto", () => {
  const raw = Buffer.from('{"object":"whatsapp_business_account"}');
  assert.ok(verifyMetaSignature("app-secret", raw, signMeta("app-secret", raw)));
  assert.ok(!verifyMetaSignature("app-secret", Buffer.from(raw.toString() + " "), signMeta("app-secret", raw)));
  assert.ok(!verifyMetaSignature("", raw, signMeta("", raw)), "sem segredo nunca valida");
  assert.ok(!verifyMetaSignature("app-secret", raw, undefined));
});
