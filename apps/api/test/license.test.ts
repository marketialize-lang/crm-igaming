/**
 * Licenca offline (instalacao propria): modo demonstracao sem licenca, instalacao, limites do plano e somente leitura.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setup, login, api, sendEvents, ago, uid, type TestCtx } from "./helpers.js";

const keys = generateKeyPairSync("ed25519");
process.env.LICENSE_PUBLIC_KEY = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
process.env.DEMO_MAX_PLAYERS = "5";

let ctx: TestCtx;
let owner: string;
let agent: string;
let installationId: string;
let fmt: typeof import("../src/license/license-format.js");

function lic(over: Partial<import("../src/license/license-format.js").LicensePayload> = {}) {
  return fmt.signLicense(
    {
      v: 1, licenseId: randomUUID(), customer: { name: "Cliente Teste" }, plan: "single", maxBrands: 1, modules: [],
      issuedAt: new Date().toISOString(), expiresAt: null, installationId, ...over,
    },
    keys.privateKey,
  );
}

before(async () => {
  ctx = await setup();
  fmt = await import("../src/license/license-format.js");
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  installationId = (await api(ctx.url, owner, `/license/installation`)).body.installationId;
});
after(async () => ctx?.close());

describe("licenca offline", () => {
  test("formato: assinatura, adulteracao, instalacao errada e chave errada", () => {
    const pub = fmt.loadPublicKey(process.env.LICENSE_PUBLIC_KEY!);
    const ok = lic();
    assert.equal(fmt.verifyLicense(ok, pub, installationId).ok, true);
    const [p, body, sig] = ok.split(".");
    const forged = JSON.parse(Buffer.from(body!, "base64url").toString());
    forged.maxBrands = 999;
    const tampered = `${p}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`;
    assert.deepEqual(fmt.verifyLicense(tampered, pub, installationId), { ok: false, reason: "bad_signature" });
    assert.deepEqual(fmt.verifyLicense(ok, pub, randomUUID()), { ok: false, reason: "wrong_installation" });
    const other = generateKeyPairSync("ed25519");
    assert.deepEqual(fmt.verifyLicense(ok, other.publicKey, installationId), { ok: false, reason: "bad_signature" });
    assert.deepEqual(fmt.verifyLicense("lixo", pub, installationId), { ok: false, reason: "malformed" });
    assert.throws(() => lic({ plan: "trial", expiresAt: null }));
    const issued = new Date("2026-12-01T12:00:00.000Z");
    const standard = fmt.defaultLicenseTerms("unlimited", issued);
    assert.equal(standard.expiresAt, null);
    assert.equal(standard.maxBrands, null);
    assert.deepEqual(standard.modules, fmt.PREMIUM_MODULES);
    assert.equal(fmt.defaultLicenseTerms("single", issued).maxBrands, 1);
    assert.equal(fmt.defaultLicenseTerms("multi5", issued).maxBrands, 5);
    assert.equal(fmt.defaultLicenseTerms("trial", issued).expiresAt, "2026-12-03T12:00:00.000Z");
    assert.equal(fmt.defaultLicenseTerms("trial", issued).maxBrands, 3);
  });

  test("sem licenca: modo demonstracao (casa demo, limite de jogadores)", async () => {
    const st = await api(ctx.url, owner, `/plan/status`);
    assert.equal(st.status, 200);
    assert.equal(st.body.plan, "demo");
    assert.equal(st.body.licensed, false);
    assert.equal(st.body.demoOnly, true);
    assert.equal(st.body.installationId, installationId);
    const b = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name: "Casa Demo Nova" }) });
    assert.equal(b.status, 201);
    assert.equal(b.body.isDemo, true);
    // Limite de 5 jogadores na casa demo (DEMO_MAX_PLAYERS=5)
    const key = ctx.a.brands[0]!;
    const events = Array.from({ length: 6 }, (_, i) => ({ event_id: uid(), type: "cadastro", occurred_at: ago(10 - i), player_id: uid("demo"), name: `J${i}` }));
    const r = await sendEvents(ctx.url, key, { events });
    assert.equal(r.status, 202);
    const statuses = r.body.results.map((x: any) => x.status);
    assert.equal(statuses.filter((s: string) => s === "accepted").length, 5);
    assert.match(r.body.results[5].reason, /^demo_limit/);
    // Jogador ja existente continua recebendo eventos
    const again = await sendEvents(ctx.url, key, { event_id: uid(), type: "login", occurred_at: ago(1), player_id: events[0]!.player_id });
    assert.equal(again.body.results[0].status, "accepted");
  });

  test("instalar licenca: so o dono; recusa de outra instalacao e adulterada", async () => {
    assert.equal((await api(ctx.url, agent, `/license`, { method: "POST", body: JSON.stringify({ key: lic() }) })).status, 403);
    const wrong = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ installationId: randomUUID() }) }) });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, "license_wrong_installation");
    const bad = lic().slice(0, -4) + "AAAA";
    const r = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: bad }) });
    assert.equal(r.status, 400);
  });

  test("licenca de 1 casa: casa nova real conta no limite; a segunda e bloqueada", async () => {
    const r = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ plan: "single", maxBrands: 1 }) }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.plan, "single");
    assert.equal(r.body.licensed, true);
    assert.equal(r.body.demoOnly, false);
    const b1 = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name: "Casa Real 1" }) });
    assert.equal(b1.status, 201);
    assert.equal(b1.body.isDemo, false);
    const b2 = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name: "Casa Real 2" }) });
    assert.equal(b2.status, 403);
    assert.equal(b2.body.error.code, "plan_brand_limit");
    const clone = await api(ctx.url, owner, `/brands/${b1.body.id}/clone`, { method: "POST", body: JSON.stringify({ name: "Clone" }) });
    assert.equal(clone.status, 403);
    const st = await api(ctx.url, owner, `/plan/status`);
    assert.equal(st.body.brandsUsed, 1);
    assert.equal(st.body.maxBrands, 1);
    // Modulo premium nao incluido
    const { LicenseService } = await import("../src/license/license.service.js");
    const svc = ctx.app.get(LicenseService);
    await assert.rejects(svc.assertModule(ctx.a.tenantId, "money_layer"), (e: any) => e.getResponse().error.code === "module_not_licensed");
  });

  test("licenca vitalicia padrao: sem validade, casas ilimitadas e todos os modulos", async () => {
    const defaults = fmt.defaultLicenseTerms("unlimited");
    const r = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ plan: "unlimited", ...defaults }) }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.expiresAt, null);
    assert.equal(r.body.maxBrands, null);
    assert.deepEqual(r.body.modules, fmt.PREMIUM_MODULES);
    for (const name of ["Casa Ilimitada A", "Casa Ilimitada B"]) {
      const b = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name }) });
      assert.equal(b.status, 201, JSON.stringify(b.body));
      assert.equal(b.body.isDemo, false);
    }
    const st = await api(ctx.url, owner, `/plan/status`);
    assert.equal(st.body.expiresAt, null);
    assert.equal(st.body.maxBrands, null);
    assert.deepEqual(st.body.modules, fmt.PREMIUM_MODULES);
  });

  test("licenca de teste (2 dias) mostra dias restantes; modulos liberados", async () => {
    const exp = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const r = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ plan: "trial", maxBrands: 3, expiresAt: exp, modules: ["money_layer", "ai_assist"] }) }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.plan, "trial");
    assert.equal(r.body.daysLeft, 2);
    assert.equal(r.body.readOnly, false);
    const { LicenseService } = await import("../src/license/license.service.js");
    await ctx.app.get(LicenseService).assertModule(ctx.a.tenantId, "money_layer");
  });

  test("licenca vencida: somente leitura + exportacao; ingestao parada; licenca nova reativa", async () => {
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const r = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ plan: "trial", maxBrands: 3, expiresAt: past }) }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.readOnly, true);
    const brandId = ctx.a.brands[0]!.id;
    const patch = await api(ctx.url, owner, `/brands/${brandId}`, { method: "PATCH", body: JSON.stringify({ name: "Nao pode" }) });
    assert.equal(patch.status, 403);
    assert.equal(patch.body.error.code, "plan_read_only");
    assert.equal((await api(ctx.url, owner, `/board?brandId=${brandId}`)).status, 200);
    assert.equal((await api(ctx.url, owner, `/exports/players.csv?brandId=${brandId}`)).status, 200);
    const ev = await sendEvents(ctx.url, ctx.a.brands[0]!, { event_id: uid(), type: "login", occurred_at: ago(1), player_id: uid("u") });
    assert.equal(ev.status, 403);
    // Trocar senha e instalar licenca nova continuam liberados
    const renew = await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic({ plan: "unlimited", maxBrands: null }) }) });
    assert.equal(renew.status, 201);
    assert.equal(renew.body.readOnly, false);
    assert.equal((await api(ctx.url, owner, `/brands/${brandId}`, { method: "PATCH", body: JSON.stringify({ name: "Pode de novo" }) })).status, 200);
  });
});
