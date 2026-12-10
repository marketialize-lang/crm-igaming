/**
 * Lado API do CONTRATO-WHATSAPP: contas, politica, pausa, producao em wa-send, consumo de wa-events (status sem regressao,
 * recebidas, opt-out persistido no Postgres), caixa de entrada, opt-in so com consentimento, QR so para settings.manage.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";

const keys = generateKeyPairSync("ed25519");
process.env.LICENSE_PUBLIC_KEY = keys.publicKey.export({ type: "spki", format: "pem" }).toString();

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let brand2: { id: string; publicKey: string; secret: string };
let bus: import("../src/whatsapp/wa-bus.service.js").WaBusService;
let events: import("../src/whatsapp/wa-events.service.js").WaEventsService;
let outbound: import("../src/automation/outbound.service.js").OutboundService;
let db: import("../src/db/db.service.js").DbService;

/** Meio-dia em Sao Paulo (fora do silencio 22h-8h). */
const NOON = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), 15, 0, 0));
const ev = (type: string, extra: Record<string, unknown>, b = brand.id) => ({ eventId: randomUUID(), at: new Date().toISOString(), tenantId: ctx.a.tenantId, brandId: b, type, ...extra }) as any;

async function mkPlayer(b: typeof brand, phone: string, consent = true) {
  const ext = uid("wa");
  await sendEvents(ctx.url, b, { event_id: uid(), type: "cadastro", occurred_at: ago(30), player_id: ext, name: "Joana Lima", phone, country: "BR", marketing_consent: { whatsapp: consent } });
  const [p] = await ownerQuery(ctx.a.tenantId, `select * from players where brand_id = $1 and external_id = $2`, [b.id, ext]);
  return p;
}

async function queue(playerId: string, b = brand, over: Record<string, unknown> = {}) {
  const brands = (await api(ctx.url, owner, `/brands`)).body;
  const settings = brands.find((x: any) => x.id === b.id).settings;
  return db.withTenant(ctx.a.tenantId, (tx) => outbound.queueMessage(tx, {
    tenantId: ctx.a.tenantId, brandId: b.id, settings, playerId, body: { "pt-BR": "Oi {nome}, novidade!" }, sourceType: "campaign", deferrable: true, now: NOON, ...over,
  } as any));
}

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands[0]!;
  brand2 = ctx.a.brands[1]!;
  bus = ctx.app.get((await import("../src/whatsapp/wa-bus.service.js")).WaBusService);
  events = ctx.app.get((await import("../src/whatsapp/wa-events.service.js")).WaEventsService);
  outbound = ctx.app.get((await import("../src/automation/outbound.service.js")).OutboundService);
  db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
});
after(async () => ctx?.close());

describe("whatsapp (lado API)", () => {
  let simId: string;

  test("contas: sem licenca so numero simulado; cloud guarda token criptografado; plugin nasce desligado e exige aceite", async () => {
    const sim = await api(ctx.url, owner, `/brands/${brand.id}/wa/accounts`, { method: "POST", body: JSON.stringify({ provider: "simulated", label: "Sim 1", phoneNumber: "+5511900000001" }) });
    assert.equal(sim.status, 201, JSON.stringify(sim.body));
    simId = sim.body.id;
    assert.equal(bus.controls.at(-1)!.type, "account.upsert");
    const cloudBody = { provider: "cloud", label: "Oficial", phoneNumber: "+5511900000002", cloud: { phoneNumberId: "1234567890", wabaId: "9876543210", accessToken: "EAAG-token-secreto-123" } };
    const denied = await api(ctx.url, owner, `/brands/${brand.id}/wa/accounts`, { method: "POST", body: JSON.stringify(cloudBody) });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, "wa_simulated_only");

    // Com licenca: cloud liberado
    const fmt = await import("../src/license/license-format.js");
    const installationId = (await api(ctx.url, owner, `/license/installation`)).body.installationId;
    const lic = fmt.signLicense({ v: 1, licenseId: randomUUID(), customer: { name: "X" }, plan: "unlimited", maxBrands: null, modules: [], issuedAt: new Date().toISOString(), expiresAt: null, installationId }, keys.privateKey);
    assert.equal((await api(ctx.url, owner, `/license`, { method: "POST", body: JSON.stringify({ key: lic }) })).status, 201);
    // Casas criadas sem licenca continuam de demonstracao; uma casa nova (ja licenciada) aceita a Cloud API.
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/wa/accounts`, { method: "POST", body: JSON.stringify(cloudBody) })).status, 403);
    const real = await api(ctx.url, owner, `/brands`, { method: "POST", body: JSON.stringify({ name: "Casa Real", settings: { currency: "BRL", timezone: "America/Sao_Paulo", countries: ["BR"] } }) });
    assert.equal(real.status, 201);
    const cloud = await api(ctx.url, owner, `/brands/${real.body.id}/wa/accounts`, { method: "POST", body: JSON.stringify(cloudBody) });
    assert.equal(cloud.status, 201, JSON.stringify(cloud.body));
    assert.equal(cloud.body.cloud.hasAccessToken, true);
    assert.ok(!JSON.stringify(cloud.body).includes("token-secreto"));
    const up = bus.controls.at(-1) as any;
    const { serviceKeys, decryptV1 } = await import("@crm/shared");
    const k = serviceKeys(process.env.APP_ENCRYPTION_KEY ?? "ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzItYnl0ZXM=");
    assert.equal(decryptV1(up.account.cloud.accessTokenEnc, k.enc), "EAAG-token-secreto-123", "gateway decifra com a mesma derivacao");

    const plug = await api(ctx.url, owner, `/brands/${real.body.id}/wa/accounts`, { method: "POST", body: JSON.stringify({ provider: "plugin:qr", label: "QR", phoneNumber: "+5511900000003", enabled: true }) });
    assert.equal(plug.body.enabled, false);
    assert.equal((await api(ctx.url, owner, `/wa/accounts/${plug.body.id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) })).body.error.code, "risk_acceptance_required");
    const acc = await api(ctx.url, owner, `/wa/accounts/${plug.body.id}/accept-risk`, { method: "POST", body: JSON.stringify({ accept: true, termsVersion: "qr-2026-11" }) });
    assert.equal(acc.status, 200);
    assert.equal((await api(ctx.url, owner, `/wa/accounts/${plug.body.id}`, { method: "PATCH", body: JSON.stringify({ enabled: true }) })).body.enabled, true);
    // Atendente nao mexe em numeros
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/wa/accounts`)).status, 403);
  });

  test("politica: mesmos limites do gateway (campo desconhecido recusado); silencio da API acompanha", async () => {
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/wa/policy`, { method: "PUT", body: JSON.stringify({ quietStartHour: 0 }) })).status, 400);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/wa/policy`, { method: "PUT", body: JSON.stringify({ optOutKeywords: [] }) })).status, 400);
    const r = await api(ctx.url, owner, `/brands/${brand.id}/wa/policy`, { method: "PUT", body: JSON.stringify({ quietStartHour: 23, dailyCapPerPerson: 3 }) });
    assert.equal(r.status, 200);
    const c = bus.controls.at(-1) as any;
    assert.equal(c.type, "brand.policy");
    assert.deepEqual(c.policy, { quietStartHour: 23, quietEndHour: 8, quietHoursAction: "defer", dailyCapPerPerson: 3, extraOptOutKeywords: [], extraOptInKeywords: [], requireAgeVerified: false, pauseMarketingOnRestriction: true });
    const b = (await api(ctx.url, owner, `/brands`)).body.find((x: any) => x.id === brand.id);
    assert.deepEqual(b.settings.automation.quietHours, { start: 23, end: 8 });
  });

  test("producao em wa-send: pedido do contrato com o que e da API; sem opt-in a mensagem nem sai", async () => {
    const p = await mkPlayer(brand, "+5511987650001");
    const q = await queue(p.id);
    assert.equal(q.status, "na_fila");
    const d = await outbound.dispatchDue(ctx.a.tenantId, NOON);
    assert.equal(d.sent, 1);
    const req = bus.sent.find((x) => x.requestId === q.messageId)!;
    assert.equal(req.category, "marketing");
    assert.equal(req.recipient.phone, "+5511987650001");
    assert.equal(req.recipient.timezone, "America/Sao_Paulo");
    assert.equal(req.recipient.optInWhatsapp, true);
    assert.equal(req.recipient.optedOutAt, null);
    assert.equal(req.message.kind, "text");
    assert.match((req.message as any).text, /Oi Joana/);
    const [m] = await ownerQuery(ctx.a.tenantId, `select status from outbound_messages where id = $1`, [q.messageId]);
    assert.equal(m.status, "despachada");

    const noConsent = await mkPlayer(brand, "+5511987650002", false);
    assert.equal((await queue(noConsent.id)).reason, "opt_out");
    const unknown = await mkPlayer(brand, "+5511987650003");
    await ownerQuery(ctx.a.tenantId, `update players set marketing_consent = '{}' where id = $1`, [unknown.id]);
    assert.equal((await queue(unknown.id)).reason, "sem_opt_in");
  });

  test("wa-events: status sem regressao, deduplicado; recebida cria conversa (texto criptografado); resposta so na janela", async () => {
    const p = await mkPlayer(brand, "+5511987650010");
    const q = await queue(p.id);
    await outbound.dispatchDue(ctx.a.tenantId, NOON);
    const sent = ev("message.status", { requestId: q.messageId, playerId: p.id, accountId: simId, providerMessageId: "sim-1", status: "sent" });
    assert.equal(await events.handle(sent), "processed");
    assert.equal(await events.handle(sent), "duplicate");
    await events.handle(ev("message.status", { requestId: q.messageId, playerId: p.id, accountId: simId, providerMessageId: "sim-1", status: "read" }));
    await events.handle(ev("message.status", { requestId: q.messageId, playerId: p.id, accountId: simId, providerMessageId: "sim-1", status: "delivered" }));
    const [m] = await ownerQuery(ctx.a.tenantId, `select status, read_at, delivered_at from outbound_messages where id = $1`, [q.messageId]);
    assert.equal(m.status, "lida");
    assert.ok(m.delivered_at && m.read_at);

    await events.handle(ev("message.inbound", { accountId: simId, providerMessageId: "in-1", fromPhone: "+5511987650010", text: "quero meu bonus", mediaType: null, replyToProviderMessageId: "sim-1", replyToRequestId: q.messageId, isOptOut: false, isOptIn: false }));
    const [raw] = await ownerQuery(ctx.a.tenantId, `select text_enc from inbound_messages where provider_message_id = 'in-1'`);
    assert.ok(!raw.text_enc.includes("bonus"), "texto criptografado no banco");
    const list = await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`);
    const conv = list.body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.unreadCount, 1);
    assert.equal(conv.serviceWindowOpen, true);
    assert.equal(conv.accountId, simId);
    const msgs = await api(ctx.url, agent, `/wa/conversations/${conv.id}/messages`);
    assert.ok(msgs.body.items.some((x: any) => x.direction === "in" && x.text === "quero meu bonus"));
    const [rep] = await ownerQuery(ctx.a.tenantId, `select replied_at from outbound_messages where id = $1`, [q.messageId]);
    assert.ok(rep.replied_at, "resposta liga a campanha");

    const reply = await api(ctx.url, agent, `/wa/conversations/${conv.id}/reply`, { method: "POST", body: JSON.stringify({ text: "Claro! Ja liberamos." }) });
    assert.equal(reply.status, 202);
    const sr = bus.sent.find((x) => x.requestId === reply.body.messageId)!;
    assert.equal(sr.category, "service");
    assert.equal(sr.accountId, simId);
    assert.equal((await api(ctx.url, agent, `/wa/conversations/${conv.id}/read`, { method: "POST" })).status, 200);

    await ownerQuery(ctx.a.tenantId, `update wa_conversations set last_inbound_at = now() - interval '25 hours' where id = $1`, [conv.id]);
    const late = await api(ctx.url, agent, `/wa/conversations/${conv.id}/reply`, { method: "POST", body: JSON.stringify({ text: "oi" }) });
    assert.equal(late.status, 409);
    assert.equal(late.body.error.code, "outside_service_window");
  });

  test("opt-out do WhatsApp gravado no Postgres vale para todas as casas do dono; volta so com consentimento registrado", async () => {
    const phone = "+5511987650020";
    const p1 = await mkPlayer(brand, phone);
    const p2 = await mkPlayer(brand2, phone);
    const waiting = await queue(p2.id, brand2);
    assert.equal(waiting.status, "na_fila");
    await events.handle(ev("contact.opt_out", { phone, accountId: simId, keyword: "SAIR", source: "whatsapp" }));
    const [oo] = await ownerQuery(ctx.a.tenantId, `select opted_out, keyword, source from contact_opt_outs where phone_hash = $1`, [p1.phone_hash]);
    assert.deepEqual(oo, { opted_out: true, keyword: "SAIR", source: "whatsapp" });
    const [w] = await ownerQuery(ctx.a.tenantId, `select status, suppression_reason from outbound_messages where id = $1`, [waiting.messageId]);
    assert.deepEqual(w, { status: "suprimida", suppression_reason: "opt_out" });
    assert.equal((await queue(p2.id, brand2)).reason, "opt_out");
    const [pl] = await ownerQuery(ctx.a.tenantId, `select marketing_consent, opted_out_at from players where id = $1`, [p1.id]);
    assert.equal(pl.marketing_consent.whatsapp, false);
    const d = await api(ctx.url, owner, `/players/${p1.id}`);
    assert.ok(d.body.timeline.some((t: any) => t.kind === "note" && /Pediu para sair/.test(t.text)));

    await events.handle(ev("contact.opt_in_request", { phone, accountId: simId, keyword: "VOLTAR" }));
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/wa/opt-in-requests`)).body.length, 1);
    assert.equal((await queue(p1.id)).reason, "opt_out", "pedido de volta nao reativa sozinho");
    assert.equal((await api(ctx.url, owner, `/players/${p1.id}/opt-in`, { method: "POST", body: JSON.stringify({}) })).status, 400);
    assert.equal((await api(ctx.url, agent, `/players/${p1.id}/opt-in`, { method: "POST", body: JSON.stringify({ evidence: "confirmou por telefone" }) })).status, 403);
    const ok = await api(ctx.url, owner, `/players/${p1.id}/opt-in`, { method: "POST", body: JSON.stringify({ evidence: "respondeu VOLTAR e confirmou por telefone" }) });
    assert.equal(ok.status, 200);
    assert.equal(bus.controls.at(-1)!.type, "contact.optin");
    assert.equal((await queue(p1.id)).status, "na_fila");
    // Opt-out pelo painel tambem avisa o gateway
    assert.equal((await api(ctx.url, agent, `/players/${p1.id}/opt-out`, { method: "POST", body: JSON.stringify({ reason: "pediu por telefone" }) })).status, 200);
    assert.equal(bus.controls.at(-1)!.type, "contact.optout");
  });

  test("Pausar tudo: comando ao gateway; fila nao sai; retomar libera", async () => {
    const p = await mkPlayer(brand, "+5511987650030");
    const r = await api(ctx.url, owner, `/automation/pause-all`, { method: "POST", body: JSON.stringify({ reason: "revisao de campanha" }) });
    assert.equal(r.status, 200);
    assert.ok(r.body.paused.includes(brand.id));
    assert.ok(bus.controls.some((c) => c.type === "brand.pause" && c.brandId === brand.id));
    assert.equal((await queue(p.id)).reason, "casa_pausada");
    await api(ctx.url, owner, `/automation/resume-all`, { method: "POST" });
    assert.ok(bus.controls.some((c) => c.type === "brand.resume" && c.brandId === brand.id));
    assert.equal((await queue(p.id)).status, "na_fila");
  });

  test("conversation.transferred: conversa passa para o numero novo, a janela de 24h NAO vai junto; deduplicado", async () => {
    const p = await mkPlayer(brand, "+5511987650077");
    await events.handle(ev("message.inbound", { accountId: simId, providerMessageId: "tr-in-1", fromPhone: "+5511987650077", text: "oi", mediaType: null, replyToProviderMessageId: null, replyToRequestId: null, isOptOut: false, isOptIn: false }));
    let conv = (await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`)).body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.serviceWindowOpen, true);
    assert.equal(conv.accountId, simId);

    const sim2 = await api(ctx.url, owner, `/brands/${brand.id}/wa/accounts`, { method: "POST", body: JSON.stringify({ provider: "simulated", label: "Sim 2", phoneNumber: "+5511900000009" }) });
    assert.equal(sim2.status, 201, JSON.stringify(sim2.body));
    const tr = ev("conversation.transferred", { playerId: p.id, requestId: randomUUID(), fromAccountId: simId, toAccountId: sim2.body.id, reason: "disabled" });
    assert.equal(await events.handle(tr), "processed");
    assert.equal(await events.handle(tr), "duplicate");
    conv = (await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`)).body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.accountId, sim2.body.id);
    assert.equal(conv.transferredFromAccountId, simId);
    assert.equal(conv.transferReason, "disabled");
    assert.equal(conv.serviceWindowOpen, false, "a janela do numero antigo nao e transferida");
    const blocked = await api(ctx.url, agent, `/wa/conversations/${conv.id}/reply`, { method: "POST", body: JSON.stringify({ text: "oi" }) });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "outside_service_window");
    const d = await api(ctx.url, owner, `/players/${p.id}`);
    assert.ok(d.body.timeline.some((t: any) => t.kind === "note" && /transferida/.test(t.text)));

    // Mensagem atrasada no numero antigo: nao volta a conversa para ele nem abre a janela.
    await events.handle(ev("message.inbound", { accountId: simId, providerMessageId: "tr-in-2", fromPhone: "+5511987650077", text: "?", mediaType: null, replyToProviderMessageId: null, replyToRequestId: null, isOptOut: false, isOptIn: false }));
    conv = (await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`)).body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.accountId, sim2.body.id);
    assert.equal(conv.serviceWindowOpen, false);

    // A pessoa escreve para o numero novo: janela abre e a resposta sai por ele.
    await events.handle(ev("message.inbound", { accountId: sim2.body.id, providerMessageId: "tr-in-3", fromPhone: "+5511987650077", text: "oi de novo", mediaType: null, replyToProviderMessageId: null, replyToRequestId: null, isOptOut: false, isOptIn: false }));
    conv = (await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`)).body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.serviceWindowOpen, true);
    const ok = await api(ctx.url, agent, `/wa/conversations/${conv.id}/reply`, { method: "POST", body: JSON.stringify({ text: "Pode falar!" }) });
    assert.equal(ok.status, 202, JSON.stringify(ok.body));
    assert.equal(bus.sent.find((x) => x.requestId === ok.body.messageId)!.accountId, sim2.body.id);

    // Numero de outra casa no destino: ignorado.
    const other = ev("conversation.transferred", { playerId: p.id, requestId: randomUUID(), fromAccountId: sim2.body.id, toAccountId: randomUUID(), reason: "removed" });
    assert.equal(await events.handle(other), "processed");
    conv = (await api(ctx.url, agent, `/wa/conversations?brandId=${brand.id}`)).body.items.find((c: any) => c.playerId === p.id);
    assert.equal(conv.accountId, sim2.body.id);
  });

  test("conta restrita, pausa pelo gateway, QR so para settings.manage e nunca no Postgres; evento de outro tenant ignorado", async () => {
    await events.handle(ev("account.status", { accountId: simId, status: "restricted", detail: "131048", quality: "RED" }));
    const accs = (await api(ctx.url, owner, `/brands/${brand.id}/wa/accounts`)).body;
    assert.equal(accs.find((a: any) => a.id === simId).status, "restricted");
    await events.handle(ev("brand.marketing_paused", { reason: "numero restringido", accountId: simId }));
    const b = (await api(ctx.url, owner, `/brands`)).body.find((x: any) => x.id === brand.id);
    assert.equal(b.settings.automation.paused, true);
    assert.equal(b.settings.automation.pausedBy, "gateway");

    await events.handle(ev("account.qr", { accountId: simId, qr: "QR-SEGREDO-123", expiresAt: new Date(Date.now() + 60_000).toISOString() }));
    assert.equal((await api(ctx.url, owner, `/wa/accounts/${simId}/qr`)).body.qr.qr, "QR-SEGREDO-123");
    assert.equal((await api(ctx.url, agent, `/wa/accounts/${simId}/qr`)).status, 403);
    const leaked = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from wa_accounts where health::text like '%QR-SEGREDO%' or coalesce(last_error,'') like '%QR-SEGREDO%'`);
    assert.equal(leaked[0].n, 0);

    await events.handle(ev("account.health", { health: { accountId: simId, tenantId: ctx.a.tenantId, brandId: brand.id, provider: "simulated", phoneNumber: "+5511900000001", status: "connected", quality: "GREEN", messagingTier: null, dailyLimit: 250, sentToday: 10, deliveredToday: 9, readToday: 5, failedToday: 1, repliesToday: 2, deliveryRate: 0.9, readRate: 0.5, replyRate: 0.2, lastError: null, updatedAt: new Date().toISOString() } }));
    const h = (await api(ctx.url, owner, `/brands/${brand.id}/wa/health`)).body;
    assert.equal(h[0].sent, 10);

    const foreign = { ...ev("brand.marketing_paused", { reason: "x", accountId: null }), tenantId: ctx.b.tenantId, brandId: brand.id };
    assert.equal(await events.handle(foreign), "ignored");
  });
});
