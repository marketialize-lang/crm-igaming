import { test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { decryptV1, deriveKey, encryptV1, KEY_INFO, lookupHash, masterKeyFromBase64, safeEqual, serviceKeys } from "./crypto.js";
import { brandPolicyPatchSchema, effectiveOptOutKeywords, brandPolicySchema, sendRequestSchema, WA_QUEUES, MANDATORY_OPT_OUT_KEYWORDS, accountConfigSchema } from "./whatsapp.js";

const MASTER = Buffer.alloc(32, 9).toString("base64");

test("crypto: ida e volta, formato v1.iv.tag.ct e chave derivada (nunca a mestra)", () => {
  const k = serviceKeys(MASTER);
  const blob = encryptV1("token-da-meta", k.enc);
  assert.match(blob, /^v1\.[\w-]+\.[\w-]+\.[\w-]*$/);
  assert.equal(decryptV1(blob, k.enc), "token-da-meta");
  assert.ok(!k.enc.equals(Buffer.from(MASTER, "base64")));
  assert.ok(!k.enc.equals(k.hash) && !k.enc.equals(k.waPerson));
  assert.throws(() => decryptV1(blob, k.hash), "chave errada");
  assert.throws(() => decryptV1(blob + ".x", k.enc));
  assert.throws(() => decryptV1("v1:abc", k.enc));
  assert.throws(() => masterKeyFromBase64(Buffer.alloc(16).toString("base64")));
});

test("crypto: compativel com o que a API grava hoje (HKDF crm:enc:v1)", () => {
  const apiKey = Buffer.from(hkdfSync("sha256", Buffer.from(MASTER, "base64"), Buffer.alloc(0), "crm:enc:v1", 32));
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", apiKey, iv);
  const ct = Buffer.concat([c.update("segredo", "utf8"), c.final()]);
  const blob = ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  assert.equal(decryptV1(blob, deriveKey(masterKeyFromBase64(MASTER), KEY_INFO.enc)), "segredo");
});

test("crypto: hash de busca deterministico e comparacao segura", () => {
  const k = serviceKeys(MASTER);
  assert.equal(lookupHash("+5511988887777", k.hash), lookupHash("+5511988887777", k.hash));
  assert.notEqual(lookupHash("+5511988887777", k.hash), lookupHash("+5511988887778", k.hash));
  assert.ok(safeEqual("abc", "abc") && !safeEqual("abc", "abd") && !safeEqual("abc", "ab"));
});

test("whatsapp: contrato no shared com as regras do A1", () => {
  assert.equal(WA_QUEUES.send, "wa-send");
  assert.equal(brandPolicyPatchSchema.safeParse({ quietStartHour: 8, quietEndHour: 8 }).success, false);
  assert.equal(brandPolicyPatchSchema.safeParse({ optOutKeywords: [] }).success, false);
  const eff = effectiveOptOutKeywords(brandPolicySchema.parse({ extraOptOutKeywords: ["CHEGA"] }));
  for (const k of MANDATORY_OPT_OUT_KEYWORDS) assert.ok(eff.includes(k));
  assert.equal(accountConfigSchema.safeParse({ id: "a", tenantId: "11111111-1111-4111-8111-111111111111", brandId: "22222222-2222-4222-8222-222222222222", provider: "plugin:qr", label: "x", phoneNumber: "+5511900000001", dailyLimit: 5000 }).success, false);
  const req = sendRequestSchema.safeParse({
    requestId: "r1", tenantId: "11111111-1111-4111-8111-111111111111", brandId: "22222222-2222-4222-8222-222222222222", playerId: "p1",
    category: "marketing", recipient: { phone: "+5511988887777", timezone: "America/Sao_Paulo", optInWhatsapp: true },
    message: { kind: "text", text: "oi" }, createdAt: "2026-11-18T15:00:00Z",
  });
  assert.ok(req.success);
  assert.equal(req.success && req.data.recipient.optedOutAt, null);
});
