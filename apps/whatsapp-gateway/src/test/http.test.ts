import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { signPayload } from "@crm/shared";
import { signMeta } from "../crypto.js";
import { startHttp, type HttpDeps } from "../http.js";
import { PluginProvider } from "../providers/plugin.js";
import type { ProviderEvent } from "../providers/types.js";
import { account } from "./helpers.js";

const cloudAcc = account({ id: "acc-cloud", provider: "cloud", phoneNumber: "+5511900000009", cloud: { phoneNumberId: "1111111111", wabaId: "2222222222", accessTokenEnc: "v1.a.b.c", apiVersion: "v23.0" }, simulated: undefined });
const qrAcc = account({ id: "acc-qr", provider: "plugin:qr", simulated: undefined });
const PLUGIN_SECRET = "s".repeat(40);

async function server(over: Partial<HttpDeps> = {}) {
  const got: ProviderEvent[] = [];
  const plugin = new PluginProvider({ name: "qr", baseUrl: "http://plugin.invalid", secret: PLUGIN_SECRET }, { emit: () => {}, decrypt: (s) => s, log: () => {} });
  const logs: string[] = [];
  const deps: HttpDeps = {
    metaAppSecret: "app-secret",
    metaVerifyToken: "verify-me",
    internalToken: "i".repeat(40),
    listAccounts: async () => [cloudAcc, qrAcc],
    decrypt: (s) => s,
    plugins: new Map([["qr", plugin]]),
    onProviderEvents: async (e) => void got.push(...e),
    healthAll: async () => [],
    log: (m, x) => void logs.push(m + JSON.stringify(x ?? {})),
    ...over,
  };
  const s = await startHttp(deps, 0, "127.0.0.1");
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return { base, got, logs, close: () => new Promise((r) => s.close(r)) };
}

const metaBody = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "2222222222",
      changes: [
        {
          field: "messages",
          value: {
            metadata: { phone_number_id: "1111111111" },
            messages: [{ id: "wamid.IN1", from: "5511988887777", timestamp: "1795000000", type: "text", text: { body: "SAIR" } }],
            statuses: [{ id: "wamid.OUT1", status: "delivered", timestamp: "1795000001" }],
          },
        },
      ],
    },
  ],
});

test("verificacao do webhook: so devolve o challenge com o token certo", async () => {
  const s = await server();
  const ok = await fetch(`${s.base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "12345");
  const bad = await fetch(`${s.base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=12345`);
  assert.equal(bad.status, 403);
  await s.close();
});

test("webhook da Meta: assinatura no corpo bruto, eventos convertidos, nada de dado pessoal no log", async () => {
  const s = await server();
  const post = (body: string, sig?: string) => fetch(`${s.base}/webhooks/meta`, { method: "POST", headers: { "content-type": "application/json", ...(sig ? { "x-hub-signature-256": sig } : {}) }, body });
  assert.equal((await post(metaBody)).status, 401);
  assert.equal((await post(metaBody, signMeta("outro", metaBody))).status, 401);
  assert.equal((await post(metaBody + " ", signMeta("app-secret", metaBody))).status, 401);
  const ok = await post(metaBody, signMeta("app-secret", metaBody));
  assert.equal(ok.status, 200);
  assert.deepEqual(s.got.map((e) => e.type).sort(), ["inbound", "status"]);
  assert.ok(!s.logs.join("").includes("988887777") && !s.logs.join("").includes("SAIR"));
  await s.close();
});

test("webhook da Meta falha fechado sem segredo configurado", async () => {
  const s = await server({ metaAppSecret: undefined });
  const r = await fetch(`${s.base}/webhooks/meta`, { method: "POST", headers: { "x-hub-signature-256": signMeta("", metaBody) }, body: metaBody });
  assert.equal(r.status, 503);
  assert.equal(s.got.length, 0);
  await s.close();
});

test("corpo grande demais e recusado", async () => {
  const s = await server();
  const big = "x".repeat(1024 * 1024 + 10);
  const r = await fetch(`${s.base}/webhooks/meta`, { method: "POST", headers: { "x-hub-signature-256": signMeta("app-secret", big) }, body: big });
  assert.equal(r.status, 413);
  await s.close();
});

test("eventos de plugin: HMAC com timestamp; so contas do proprio plugin", async () => {
  const s = await server();
  const body = JSON.stringify({ events: [
    { type: "qr", accountId: "acc-qr", qr: "2@abc", expiresAt: new Date(Date.now() + 60_000).toISOString() },
    { type: "qr", accountId: "acc-cloud", qr: "2@intruso", expiresAt: new Date().toISOString() },
  ] });
  const ts = Math.floor(Date.now() / 1000);
  const bad = await fetch(`${s.base}/plugins/qr/events`, { method: "POST", headers: { "x-timestamp": String(ts), "x-signature": signPayload("errado".repeat(8), ts, body) }, body });
  assert.equal(bad.status, 401);
  const old = await fetch(`${s.base}/plugins/qr/events`, { method: "POST", headers: { "x-timestamp": String(ts - 3600), "x-signature": signPayload(PLUGIN_SECRET, ts - 3600, body) }, body });
  assert.equal(old.status, 401);
  const ok = await fetch(`${s.base}/plugins/qr/events`, { method: "POST", headers: { "x-timestamp": String(ts), "x-signature": signPayload(PLUGIN_SECRET, ts, body) }, body });
  assert.equal(ok.status, 200);
  assert.deepEqual(s.got.map((e) => e.accountId), ["acc-qr"]);
  assert.ok(!s.logs.join("").includes("2@abc"), "QR nunca vai para o log");
  await s.close();
});

test("/internal/health exige token", async () => {
  const s = await server();
  assert.equal((await fetch(`${s.base}/internal/health`)).status, 401);
  assert.equal((await fetch(`${s.base}/internal/health`, { headers: { authorization: `Bearer ${"i".repeat(40)}` } })).status, 200);
  await s.close();
});

// ---------------------------------------------------------------------------- W-1 (A2): dois donos, dois apps da Meta
const T1 = "11111111-1111-4111-8111-000000000001";
const T2 = "11111111-1111-4111-8111-000000000002";
const B1 = "22222222-2222-4222-8222-000000000001";
const B2 = "22222222-2222-4222-8222-000000000002";
const t1Global = account({ id: "t1-global", tenantId: T1, brandId: B1, provider: "cloud", phoneNumber: "+5511900000101", cloud: { phoneNumberId: "1000000001", wabaId: "5000000001", accessTokenEnc: "v1.a.b.c", apiVersion: "v23.0" }, simulated: undefined });
const t1Own = account({ id: "t1-own", tenantId: T1, brandId: B1, provider: "cloud", phoneNumber: "+5511900000102", cloud: { phoneNumberId: "1000000002", wabaId: "5000000002", accessTokenEnc: "v1.a.b.c", apiVersion: "v23.0", appSecretEnc: "segredo-app-T1" }, simulated: undefined });
const t2Own = account({ id: "t2-own", tenantId: T2, brandId: B2, provider: "cloud", phoneNumber: "+5511900000201", cloud: { phoneNumberId: "2000000001", wabaId: "6000000001", accessTokenEnc: "v1.a.b.c", apiVersion: "v23.0", appSecretEnc: "segredo-app-T2" }, simulated: undefined });

const msgBody = (phoneNumberId: string, text = "SAIR") => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "x", changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneNumberId }, messages: [{ id: `wamid.${phoneNumberId}.${text}`, from: "5511988887777", timestamp: "1795000000", type: "text", text: { body: text } }] } }] }] });
const wabaBody = (waba: string) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: waba, changes: [{ field: "account_update", value: { event: "ACCOUNT_RESTRICTION" } }] }] });
const qualityBody = (display: string) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "x", changes: [{ field: "phone_number_quality_update", value: { display_phone_number: display, event: "DOWNGRADE" } }] }] });

test("W-1: segredo do app do dono T2 nao autoriza eventos das contas do dono T1 (mensagem, WABA, qualidade)", async () => {
  const s = await server({ metaAppSecret: "app-secret", listAccounts: async () => [t1Global, t1Own, t2Own] });
  const post = (body: string, secret: string) => fetch(`${s.base}/webhooks/meta`, { method: "POST", headers: { "x-hub-signature-256": signMeta(secret, body) }, body }).then((r) => r.status);
  // W9a: "SAIR" para o numero do T1 (app proprio e app global), assinado pelo app do T2
  assert.equal(await post(msgBody("1000000002"), "segredo-app-T2"), 401);
  assert.equal(await post(msgBody("1000000001"), "segredo-app-T2"), 401);
  // W9c: restricao forjada da WABA do T1 e queda de qualidade forjada
  assert.equal(await post(wabaBody("5000000002"), "segredo-app-T2"), 401);
  assert.equal(await post(wabaBody("5000000001"), "segredo-app-T2"), 401);
  assert.equal(await post(qualityBody("5511900000102"), "segredo-app-T2"), 401);
  // corpo misto (uma entrada do T2 + uma do T1) assinado pelo T2: recusa tudo
  const mixed = JSON.parse(msgBody("2000000001"));
  mixed.entry.push(JSON.parse(msgBody("1000000002", "oi")).entry[0]);
  assert.equal(await post(JSON.stringify(mixed), "segredo-app-T2"), 401);
  // o segredo global nao vale para conta com app proprio
  assert.equal(await post(msgBody("1000000002"), "app-secret"), 401);
  assert.equal(s.got.length, 0, "nenhum evento chegou ao gateway");
  assert.ok(s.logs.some((l) => l.includes("outro app")));
  assert.ok(!s.logs.join("").includes("988887777"));
  await s.close();
});

test("W-1: cada app continua recebendo os eventos das proprias contas", async () => {
  const s = await server({ metaAppSecret: "app-secret", listAccounts: async () => [t1Global, t1Own, t2Own] });
  const post = (body: string, secret: string) => fetch(`${s.base}/webhooks/meta`, { method: "POST", headers: { "x-hub-signature-256": signMeta(secret, body) }, body }).then((r) => r.status);
  assert.equal(await post(msgBody("2000000001"), "segredo-app-T2"), 200);
  assert.equal(await post(msgBody("1000000002"), "segredo-app-T1"), 200);
  assert.equal(await post(msgBody("1000000001"), "app-secret"), 200);
  assert.equal(await post(wabaBody("6000000001"), "segredo-app-T2"), 200);
  // numero que nao e de nenhuma conta: ignorado sem erro (a WABA pode ter numeros fora do CRM)
  assert.equal(await post(msgBody("9999999999"), "segredo-app-T2"), 200);
  assert.deepEqual(s.got.map((e) => e.accountId), ["t2-own", "t1-own", "t1-global", "t2-own"]);
  await s.close();
});
