/**
 * Fase 3 §7 — Pixel da Meta, lado API (docs/CONTRATO-META-CAPI.md): configuracao por casa (token criptografado no formato do
 * gateway, so simulado sem licenca, base legal auditada), producao em capi-send (cadastro, FTD, 2o e seguintes; so frescos; dados
 * de supressao), consumo do log (capi-events), teste, reenvio e saude.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";

const keys = generateKeyPairSync("ed25519");
process.env.LICENSE_PUBLIC_KEY = keys.publicKey.export({ type: "spki", format: "pem" }).toString();

let ctx: TestCtx;
let owner: string;
let agent: string;
let demo: { id: string; publicKey: string; secret: string };
let real: { id: string; publicKey: string; secret: string };
let bus: import("../src/meta/capi-bus.service.js").CapiBusService;
let pixel: import("../src/meta/pixel.service.js").PixelService;
let crypto: import("../src/common/crypto.service.js").CryptoService;

const put = (cookie: string, brandId: string, body: unknown) => api(ctx.url, cookie, `/brands/${brandId}/pixel`, { method: "PUT", body: JSON.stringify(body) });
const sentFor = (brandId: string) => bus.sent.filter((r) => r.brandId === brandId && !r.teste);
const logEv = (b: string, over: Record<string, unknown>) => ({
  type: "capi.log", logId: randomUUID(), requestId: "x", tenantId: ctx.a.tenantId, brandId: b, playerId: "p", sourceEventId: "ev", source: "deposito",
  eventName: "Purchase", status: "enviado", attempts: 1, teste: false, at: new Date().toISOString(), ...over,
}) as any;

/** Contrato original do servico (dist do apps/meta-capi), quando compilado: confere o espelho da API. */
async function originalContract(): Promise<any | null> {
  const u = new URL("../../../meta-capi/dist/contract.js", import.meta.url);
  return existsSync(fileURLToPath(u)) ? import(u.href) : null;
}

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  demo = ctx.a.brands[0]!;
  bus = ctx.app.get((await import("../src/meta/capi-bus.service.js")).CapiBusService);
  pixel = ctx.app.get((await import("../src/meta/pixel.service.js")).PixelService);
  crypto = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
});
after(async () => ctx?.close());

describe("Pixel da Meta (lado API)", () => {
  test("configuracao: so simulado sem licenca, base legal auditada, permissao pixel.manage", async () => {
    assert.equal((await api(ctx.url, agent, `/brands/${demo.id}/pixel`)).status, 403);
    const g = (await api(ctx.url, owner, `/brands/${demo.id}/pixel`)).body;
    assert.deepEqual([g.configured, g.provider, g.simulatedOnly], [false, "simulated", true]);
    assert.match(g.aviso, /autorizacao por escrito da Meta/);
    const graph = await put(owner, demo.id, { enabled: true, provider: "graph", pixelId: "123456789012345", accessToken: "EAAG-token-secreto-1234567890", aceiteBaseLegal: true });
    assert.equal(graph.status, 403);
    assert.equal(graph.body.error.code, "pixel_simulated_only");
    const noLegal = await put(owner, demo.id, { enabled: true, pixelId: "123456789012345" });
    assert.equal(noLegal.body.error.code, "base_legal_required");
    assert.equal((await put(owner, demo.id, { enabled: true, pixelId: "12ab" })).status, 400, "pixelId so digitos");
    const ok = await put(owner, demo.id, { enabled: true, pixelId: "123456789012345", aceiteBaseLegal: true, testEventCode: "TEST123", websiteUrl: "https://casa.example/" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.provider, "simulated");
    assert.equal(ok.body.baseLegalAceite.version, "pixel-base-legal-2026-11");
    const ctl = bus.controls.at(-1)!;
    assert.equal(ctl.type, "pixel.upsert");
    assert.equal((ctl as any).pixel.brandId, demo.id);
    assert.equal((ctl as any).pixel.eventMap.ftd, "FTD");
    const aud = await ownerQuery(ctx.a.tenantId, `select action from audit_log where action like 'pixel.%' order by id`);
    assert.deepEqual(aud.map((x) => x.action), ["pixel.config_update", "pixel.base_legal_aceite"]);
    // A politica (a) dispensa o aceite: so envia com consentimento de publicidade
    const a = await put(owner, demo.id, { enabled: true, pixelId: "123456789012345", exigirConsentimentoAds: true, frescorMinutos: 120 });
    assert.equal(a.status, 200);
    assert.equal((bus.controls.at(-1) as any).pixel.exigirConsentimentoAds, true);
  });

  test("com licenca: Conversions API real, token criptografado no formato do gateway e nunca reexibido", async () => {
    const fmt = await import("../src/license/license-format.js");
    const installationId = (await api(ctx.url, owner, `/license/installation`)).body.installationId;
    const lic = fmt.signLicense({ v: 1, licenseId: randomUUID(), customer: { name: "X" }, plan: "unlimited", maxBrands: null, modules: [], issuedAt: new Date().toISOString(), expiresAt: null, installationId }, keys.privateKey);
    assert.equal((await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic }) })).status, 201);
    const b = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name: "Casa Pixel", settings: { currency: "BRL", timezone: "America/Sao_Paulo", countries: ["BR"] } }) });
    assert.equal(b.status, 201);
    const k = await api(ctx.url, owner, `/brands/${b.body.id}/api-keys`, { method: "POST", body: JSON.stringify({ name: "teste" }) });
    assert.equal(k.status, 201, JSON.stringify(k.body));
    real = { id: b.body.id, publicKey: k.body.publicKey, secret: k.body.secret };
    assert.equal((await put(owner, real.id, { enabled: true, provider: "graph", pixelId: "998877665544", aceiteBaseLegal: true })).status, 400, "graph ligado exige token");
    const TOKEN = "EAAG-token-secreto-1234567890";
    const r = await put(owner, real.id, { enabled: true, pixelId: "998877665544", accessToken: TOKEN, aceiteBaseLegal: true, frescorMinutos: 120 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.provider, "graph");
    assert.equal(r.body.hasAccessToken, true);
    assert.ok(!JSON.stringify(r.body).includes(TOKEN));
    assert.ok(!JSON.stringify((await api(ctx.url, owner, `/brands/${real.id}/pixel`)).body).includes(TOKEN));
    const [row] = await ownerQuery(ctx.a.tenantId, `select access_token_enc from meta_pixel_config where brand_id = $1`, [real.id]);
    assert.match(row.access_token_enc, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/);
    // Mesma derivacao do gateway/servico (@crm/shared: HKDF "crm:enc:v1")
    const { decryptV1, deriveKey, masterKeyFromBase64, KEY_INFO } = await import("@crm/shared");
    const key = deriveKey(masterKeyFromBase64(process.env.APP_ENCRYPTION_KEY ?? "ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM="), KEY_INFO.enc);
    assert.equal(decryptV1(row.access_token_enc, key), TOKEN);
    const ctl = bus.controls.at(-1) as any;
    assert.equal(ctl.pixel.accessTokenEnc, row.access_token_enc);
    const orig = await originalContract();
    if (orig) assert.equal(orig.controlCommandSchema.safeParse(ctl).success, true, "comando aceito pelo contrato do servico");
    // Salvar de novo sem token mantem o token
    await put(owner, real.id, { enabled: true, pixelId: "998877665544", frescorMinutos: 120 });
    assert.equal((await ownerQuery(ctx.a.tenantId, `select access_token_enc from meta_pixel_config where brand_id = $1`, [real.id]))[0].access_token_enc, row.access_token_enc);
  });

  test("producao: cadastro + FTD/2o/3o deposito, so eventos frescos, duplicado = 1 envio, PII so criptografada", async () => {
    const ext = uid("px");
    const send = (ev: Record<string, unknown>) => sendEvents(ctx.url, real, ev);
    await send({ event_id: uid(), type: "cadastro", occurred_at: ago(30), player_id: ext, name: "Joao Silva", email: "Joao@Example.com", phone: "+5511987654321", country: "BR",
      ip: "203.0.113.9", user_agent: "Mozilla/5.0", fbp: "fb.1.123.456", fbclid: "abc", birth_year: 1990, extra: { page_url: "https://casa.example/cadastro" } });
    const depIds = [uid("d1"), uid("d2"), uid("d3")];
    for (const [i, id] of depIds.entries()) {
      await send({ event_id: id, type: "deposito", occurred_at: ago(20 - i), player_id: ext, transaction_id: `t-${id}`, amount: "50.00", currency: "BRL" });
    }
    // duplicado (mesmo event_id) e evento atrasado (3h > frescor de 120 min) nao geram envio
    assert.equal((await send({ event_id: depIds[0], type: "deposito", occurred_at: ago(20), player_id: ext, transaction_id: `t-${depIds[0]}`, amount: "50.00", currency: "BRL" })).body.results[0].status, "duplicate");
    await send({ event_id: uid("old"), type: "deposito", occurred_at: ago(180), player_id: ext, transaction_id: uid("told"), amount: "5.00", currency: "BRL" });
    const mine = sentFor(real.id).filter((r) => r.externalPlayerId === ext);
    assert.deepEqual(mine.map((r) => [r.source, r.event.depositSeq ?? null]), [["cadastro", null], ["deposito", 1], ["deposito", 2], ["deposito", 3]]);
    const cad = mine[0]!;
    assert.equal(cad.requestId, `${real.id}:${cad.event.eventId}`);
    assert.equal(cad.event.pageUrl, "https://casa.example/cadastro");
    assert.equal(cad.user, undefined, "sem PII em claro no Redis");
    const u = JSON.parse(crypto.decrypt(cad.userEnc!));
    assert.equal(u.email, "joao@example.com");
    assert.equal(u.phone, "+5511987654321");
    assert.equal(u.ip, "203.0.113.9");
    assert.deepEqual([u.fbp, u.fbclid, u.userAgent, u.country], ["fb.1.123.456", "abc", "Mozilla/5.0", "BR"]);
    assert.deepEqual(cad.flags, { birthYear: 1990, isMinor: false, selfExcluded: false, consentAds: null });
    assert.deepEqual([mine[1]!.event.amount, mine[1]!.event.currency, mine[1]!.event.metaValue], ["50.00", "BRL", undefined]);
    const orig = await originalContract();
    if (orig) for (const r of mine) assert.equal(orig.capiSendRequestSchema.safeParse(r).success, true, `pedido aceito pelo contrato do servico (${r.source})`);
    // O IP fica no jogador so criptografado (e o hash, como antes)
    const [p] = await ownerQuery(ctx.a.tenantId, `select ip, ip_enc from players where brand_id = $1 and external_id = $2`, [real.id, ext]);
    assert.equal(p.ip.length, 32);
    assert.match(p.ip_enc, /^v1\./);
  });

  test("dados de supressao no pedido: menor, autoexcluido, opt-out de publicidade; Pixel desligado nao enfileira", async () => {
    const send = (ev: Record<string, unknown>) => sendEvents(ctx.url, real, { event_id: uid(), occurred_at: ago(5), ...ev });
    const minor = uid("mn");
    await send({ type: "cadastro", player_id: minor, birth_year: new Date().getUTCFullYear() - 16, marketing_consent: { ads: false } });
    const r = sentFor(real.id).find((x) => x.externalPlayerId === minor)!;
    assert.deepEqual([r.flags.isMinor, r.flags.consentAds], [true, false]);
    const ex = uid("ex");
    await send({ type: "cadastro", player_id: ex, occurred_at: ago(10) });
    await send({ type: "autoexclusao", player_id: ex, active: true, occurred_at: ago(8) });
    await send({ type: "deposito", player_id: ex, transaction_id: uid("t"), amount: "10.00", currency: "BRL" });
    const d = sentFor(real.id).filter((x) => x.externalPlayerId === ex).at(-1)!;
    assert.equal(d.flags.selfExcluded, true);
    // Desligado: nada vai para a fila
    await put(owner, real.id, { enabled: false, pixelId: "998877665544" });
    const before = bus.sent.length;
    await send({ type: "cadastro", player_id: uid("off") });
    assert.equal(bus.sent.length, before);
    await put(owner, real.id, { enabled: true, pixelId: "998877665544" });
  });

  test("log (capi-events): upsert por evento Meta, retentando -> final, enviado nao regride, outro tenant ignorado; reenvio so apos erro; saude", async () => {
    const ext = uid("lg");
    const evId = uid("dep");
    await sendEvents(ctx.url, real, { event_id: uid(), type: "cadastro", occurred_at: ago(10), player_id: ext });
    await sendEvents(ctx.url, real, { event_id: evId, type: "deposito", occurred_at: ago(5), player_id: ext, transaction_id: uid("t"), amount: "20.00", currency: "BRL" });
    const req = sentFor(real.id).find((x) => x.event.eventId === evId)!;
    const t0 = Date.now();
    const at = (s: number) => new Date(t0 + s * 1000).toISOString();
    await pixel.handleLog(logEv(real.id, { playerId: req.playerId, sourceEventId: evId, eventName: "Purchase", status: "retentando", attempts: 1, errorCode: "2", at: at(1) }));
    await pixel.handleLog(logEv(real.id, { playerId: req.playerId, sourceEventId: evId, eventName: "Purchase", status: "erro", attempts: 2, errorCode: "100", motivo: "dados invalidos", at: at(2) }));
    await pixel.handleLog(logEv(real.id, { playerId: req.playerId, sourceEventId: evId, eventName: "FTD", status: "enviado", eventsReceived: 2, fbtraceId: "AbC", at: at(2) }));
    await pixel.handleLog(logEv(real.id, { playerId: req.playerId, sourceEventId: evId, eventName: "FTD", status: "retentando", at: at(3) }));
    await pixel.handleLog(logEv(real.id, { sourceEventId: uid("s"), eventName: null, source: "cadastro", status: "suprimido", motivo: "menor_de_idade", at: at(3) }));
    // casa de outro tenant: ignorado (RLS)
    await pixel.handleLog(logEv(ctx.b.brands[0]!.id, { sourceEventId: "intruso", at: at(3) }));
    assert.equal((await ownerQuery(ctx.b.tenantId, `select * from meta_capi_log`)).length, 0);
    const log = (await api(ctx.url, owner, `/brands/${real.id}/pixel/log?limit=50`)).body;
    const mine = log.items.filter((x: any) => x.eventId === evId);
    assert.deepEqual(mine.map((x: any) => [x.eventName, x.status]).sort(), [["FTD", "enviado"], ["Purchase", "erro"]]);
    const purchase = mine.find((x: any) => x.eventName === "Purchase");
    assert.deepEqual([purchase.attempts, purchase.errorCode, purchase.canResend, purchase.externalPlayerId], [2, "100", true, ext]);
    const sup = (await api(ctx.url, owner, `/brands/${real.id}/pixel/log?status=suprimido&motivo=menor_de_idade`)).body.items;
    assert.equal(sup.length, 1);
    assert.equal(sup[0].eventName, null);
    // Reenvio: a linha com erro gera novo pedido com o mesmo event_id; "enviado" nao pode ser reenviado
    const ftd = mine.find((x: any) => x.eventName === "FTD");
    assert.equal((await api(ctx.url, owner, `/brands/${real.id}/pixel/log/${ftd.id}/resend`, { method: "POST" })).body.error.code, "resend_not_allowed");
    // (o FTD ja foi aceito para este event_id: o reenvio do Purchase tambem e recusado)
    assert.equal((await api(ctx.url, owner, `/brands/${real.id}/pixel/log/${purchase.id}/resend`, { method: "POST" })).body.error.code, "resend_not_allowed");
    const ev2 = uid("dep");
    await sendEvents(ctx.url, real, { event_id: ev2, type: "deposito", occurred_at: ago(4), player_id: ext, transaction_id: uid("t"), amount: "20.00", currency: "BRL" });
    await pixel.handleLog(logEv(real.id, { sourceEventId: ev2, eventName: "Purchase", status: "erro", errorCode: "100", at: at(4) }));
    const errRow = (await api(ctx.url, owner, `/brands/${real.id}/pixel/log?status=erro`)).body.items.find((x: any) => x.eventId === ev2);
    const rs = await api(ctx.url, owner, `/brands/${real.id}/pixel/log/${errRow.id}/resend`, { method: "POST" });
    assert.equal(rs.status, 202, JSON.stringify(rs.body));
    const again = bus.sent.find((x) => x.requestId === rs.body.requestId)!;
    assert.deepEqual([again.event.eventId, again.reenvio, again.event.depositSeq], [ev2, true, 2]);
    const h = (await api(ctx.url, owner, `/brands/${real.id}/pixel/health`)).body;
    assert.equal(h.h24.enviado, 1);
    assert.equal(h.h24.erro, 2);
    assert.deepEqual(h.h24.suprimido, { menor_de_idade: 1 });
    assert.equal(h.h24.taxaSucesso, 0.3333);
    assert.equal(h.ultimoErro.errorCode, "100");
  });

  test("evento de teste: sintetico agora, teste=true; exige Pixel ligado", async () => {
    const t = await api(ctx.url, owner, `/brands/${demo.id}/pixel/test`, { method: "POST", body: JSON.stringify({ source: "deposito" }) });
    assert.equal(t.status, 202, JSON.stringify(t.body));
    const r = bus.sent.find((x) => x.requestId === t.body.requestId)!;
    assert.deepEqual([r.teste, r.source, r.event.depositSeq, r.event.currency], [true, "deposito", 1, "BRL"]);
    assert.ok(Math.abs(Date.parse(r.event.occurredAt) - Date.now()) < 60_000);
    const orig = await originalContract();
    if (orig) assert.equal(orig.capiSendRequestSchema.safeParse(r).success, true);
    assert.equal((await api(ctx.url, agent, `/brands/${demo.id}/pixel/test`, { method: "POST", body: "{}" })).status, 403);
    const other = ctx.a.brands[1]!;
    assert.equal((await api(ctx.url, owner, `/brands/${other.id}/pixel/test`, { method: "POST", body: "{}" })).body.error.code, "pixel_not_configured");
  });

  test("espelho do contrato igual ao do servico (aceita e recusa os mesmos pedidos)", async (t) => {
    const orig = await originalContract();
    if (!orig) return t.skip("apps/meta-capi nao compilado");
    const mirror = await import("../src/meta/capi-contract.js");
    const base = { requestId: "r", tenantId: randomUUID(), brandId: randomUUID(), playerId: "p", externalPlayerId: "e", source: "deposito", event: { eventId: "e", occurredAt: new Date().toISOString(), receivedAt: new Date().toISOString(), depositSeq: 1, amount: "1.00", currency: "BRL" }, createdAt: new Date().toISOString() };
    for (const c of [base, { ...base, event: { ...base.event, depositSeq: undefined } }, { ...base, source: "x" }]) {
      assert.equal(mirror.capiSendRequestSchema.safeParse(c).success, orig.capiSendRequestSchema.safeParse(c).success);
    }
    assert.deepEqual(mirror.CAPI_QUEUES, orig.CAPI_QUEUES);
    assert.deepEqual([...mirror.SUPPRESSION_REASONS], [...orig.SUPPRESSION_REASONS]);
  });
});
