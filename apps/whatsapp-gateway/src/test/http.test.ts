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
