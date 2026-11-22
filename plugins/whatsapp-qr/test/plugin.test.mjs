import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { accountDir, deleteSession, useEncryptedAuthState } from "../src/auth-state.mjs";
import { createPluginServer, MANIFEST } from "../src/server.mjs";
import { sign, verify } from "../src/signature.mjs";

const SECRET = "x".repeat(40);
const lib = { BufferJSON: { replacer: undefined, reviver: undefined }, initAuthCreds: () => ({ me: null, noiseKey: "abc" }) };

function fakeConnector(sent) {
  return {
    async start(account, emit) {
      emit({ type: "qr", qr: "2@segredo-do-qr", expiresAt: new Date(Date.now() + 60_000).toISOString() });
      return {
        async send(to, payload) {
          sent.push({ to, payload });
          return `wa.${sent.length}`;
        },
        async stop() {},
        async logout() {},
      };
    },
  };
}

async function start(opts = {}) {
  const sent = [];
  const toGateway = [];
  const logs = [];
  const fetchImpl = async (_url, init) => {
    toGateway.push(JSON.parse(init.body));
    return new Response("{}", { status: 200 });
  };
  const server = createPluginServer({ secret: SECRET, gatewayUrl: "http://gw", connector: fakeConnector(sent), fetchImpl, log: (m, x) => logs.push(m + JSON.stringify(x ?? {})), ...opts });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, body) => {
    const raw = body === undefined ? "" : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    return fetch(base + path, { method, headers: { "x-timestamp": String(ts), "x-signature": sign(SECRET, ts, raw) }, body: method === "POST" ? raw : undefined });
  };
  return { server, call, sent, toGateway, logs, base };
}

const RA = { acceptedByUserId: "u1", acceptedAt: "2026-11-18T10:00:00Z", termsVersion: "qr-v1" };

test("assinatura com tempo: recusa sem, errada ou velha", () => {
  const ts = 1_795_000_000;
  assert.ok(verify(SECRET, String(ts), sign(SECRET, ts, "a"), "a", ts));
  assert.ok(!verify(SECRET, String(ts), sign(SECRET, ts, "a"), "b", ts));
  assert.ok(!verify(SECRET, String(ts), sign(SECRET, ts, "a"), "a", ts + 400));
  assert.ok(!verify("", String(ts), sign("", ts, "a"), "a", ts));
});

test("manifesto exige aceite de risco e declara GPL", async () => {
  const s = await start();
  const r = await s.call("GET", "/v1/manifest");
  assert.equal(r.status, 200);
  const m = await r.json();
  assert.equal(m.requiresRiskAcceptance, true);
  assert.equal(m.license, "GPL-3.0-or-later");
  assert.deepEqual(m, MANIFEST);
  const noSig = await fetch(s.base + "/v1/manifest");
  assert.equal(noSig.status, 401);
  await s.server.closeAll();
});

test("sem aceite de risco nao conecta; com aceite conecta e o QR vai so para o gateway", async () => {
  const s = await start();
  const no = await s.call("POST", "/v1/accounts/acc-qr/connect", { account: { id: "acc-qr" } });
  assert.equal(no.status, 403);
  const yes = await s.call("POST", "/v1/accounts/acc-qr/connect", { account: { id: "acc-qr" }, riskAcceptance: RA });
  assert.equal(yes.status, 200);
  const qr = s.toGateway.flatMap((b) => b.events).find((e) => e.type === "qr");
  assert.equal(qr.accountId, "acc-qr");
  assert.ok(!s.logs.join("").includes("segredo-do-qr"));
  await s.server.closeAll();
});

test("envio: valida destinatario, so https em midia, teto diario fixo", async () => {
  const s = await start({ maxPerDay: 2 });
  await s.call("POST", "/v1/accounts/acc-qr/connect", { riskAcceptance: RA });
  assert.equal((await s.call("POST", "/v1/accounts/acc-qr/messages", { to: "123", text: "oi" })).status, 400);
  assert.equal((await s.call("POST", "/v1/accounts/acc-qr/messages", { to: "+5511988887777", media: { type: "image", link: "http://x" } })).status, 400);
  const ok = await s.call("POST", "/v1/accounts/acc-qr/messages", { requestId: "r1", to: "+5511988887777", text: "oi" });
  assert.deepEqual(await ok.json(), { providerMessageId: "wa.1" });
  assert.equal((await s.call("POST", "/v1/accounts/acc-qr/messages", { to: "+5511988887777", text: "2" })).status, 200);
  const capped = await s.call("POST", "/v1/accounts/acc-qr/messages", { to: "+5511988887777", text: "3" });
  assert.equal(capped.status, 429);
  assert.equal(s.sent.length, 2);
  // texto enviado exatamente como recebido (sem variacao para driblar filtro)
  assert.equal(s.sent[0].payload.text, "oi");
  await s.server.closeAll();
});

test("conta desconhecida ou id invalido", async () => {
  const s = await start();
  assert.equal((await s.call("POST", "/v1/accounts/nao-existe/messages", { to: "+5511988887777", text: "oi" })).status, 409);
  assert.equal((await s.call("POST", "/v1/accounts/..%2Fetc/connect", { riskAcceptance: RA })).status, 400);
  await s.server.closeAll();
});

test("sessao criptografada em disco e apagada no logout", async () => {
  const base = await mkdtemp(join(tmpdir(), "waqr-"));
  const key = randomBytes(32);
  const dir = accountDir(base, "acc-1");
  const { state, saveCreds } = await useEncryptedAuthState(dir, key, lib);
  state.creds.me = { id: "5511988887777@s.whatsapp.net" };
  await saveCreds();
  await state.keys.set({ "pre-key": { 1: { private: "chave-secreta" } } });
  const files = await readdir(dir);
  assert.equal(files.length, 2);
  for (const f of files) {
    const raw = await readFile(join(dir, f), "utf8");
    assert.ok(!raw.includes("5511988887777") && !raw.includes("chave-secreta"), "nada em claro no disco");
  }
  const again = await useEncryptedAuthState(dir, key, lib);
  assert.equal(again.state.creds.me.id, "5511988887777@s.whatsapp.net");
  assert.deepEqual((await again.state.keys.get("pre-key", ["1"]))["1"], { private: "chave-secreta" });
  await assert.rejects(useEncryptedAuthState(dir, randomBytes(32), lib), "chave errada nao abre");
  await deleteSession(base, "acc-1");
  await assert.rejects(readdir(dir));
  assert.throws(() => accountDir(base, "../fora"));
});
