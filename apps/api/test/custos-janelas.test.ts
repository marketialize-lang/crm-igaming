/**
 * Custos e janelas gratis: janelas de 24h/72h por conversa (origem de anuncio), motor de custo por mensagem (esperado x real, marketing
 * nunca vira utilidade), modo "somente janelas gratis" (fila aguardando janela, franquia por numero, robo), disparo inteligente
 * (retorno esperado) com relatorio por campanha e carteira de creditos (modo revenda).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { classifyMessageCost, clipToFreeWindow, expectedReturnOk, resalePrice, type CostContext } from "@crm/shared";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";
import { configureClockForTests } from "../src/common/clock.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let vendor: string; // dono do tenant B = vendedor da instancia (WALLET_VENDOR_TENANT_ID)
let brand: { id: string; publicKey: string; secret: string };
let bus: import("../src/whatsapp/wa-bus.service.js").WaBusService;
let events: import("../src/whatsapp/wa-events.service.js").WaEventsService;
let outbound: import("../src/automation/outbound.service.js").OutboundService;
let windows: import("../src/whatsapp/free-windows.service.js").FreeWindowsService;
let dbs: import("../src/db/db.service.js").DbService;

const NOON = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), 15, 0, 0));
const at = (minutes = 0) => new Date(NOON.getTime() + minutes * 60_000);
const realClock = { speed: 1, originMs: Date.now() };
const q = (sqlText: string, params: unknown[] = []) => ownerQuery(ctx.a.tenantId, sqlText, params);
const ev = (type: string, extra: Record<string, unknown>) => ({ eventId: randomUUID(), at: NOON.toISOString(), tenantId: ctx.a.tenantId, brandId: brand.id, type, ...extra }) as any;
const waitFor = async (fn: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 15)); }
  return false;
};

let seq = 0;
async function mkPlayer(country: "BR" | "AR" = "BR", consent = true) {
  const ext = uid("cj");
  const n = String(20_000_000 + ++seq * 7919).slice(-8);
  const phone = country === "BR" ? `+55119${n}` : `+54911${n}`;
  await sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: ago(30), player_id: ext, name: "Joana Lima", phone, country, marketing_consent: { whatsapp: consent } });
  const [p] = await q(`select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return { ...p, phone } as any;
}

let bmId: string, accA: string, accB: string, tplId: string;

/** Enfileira e despacha (no relogio congelado) uma mensagem de modelo da BM para o jogador. */
async function send(player: any, over: { category?: "marketing" | "utility" | "service"; source?: "journey" | "campaign"; bonus?: boolean; bmTemplate?: boolean; text?: boolean } = {}) {
  const category = over.category ?? "marketing";
  const settings = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
  const r = await dbs.withTenant(ctx.a.tenantId, (tx) => outbound.queueMessage(tx, {
    tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId: player.id, body: { "pt-BR": "Oi {nome}, temos uma novidade esperando por voce na casa." },
    sourceType: over.source ?? "journey", category, deferrable: true, now: NOON,
    ...(category !== "service" && over.bmTemplate !== false ? { bmTemplateId: tplId } : {}),
  }));
  assert.equal(r.status, "na_fila", `suprimida: ${r.reason}`);
  const out = await outbound.dispatchDue(ctx.a.tenantId, NOON);
  return { id: r.messageId, out };
}
const cost = async (id: string) => (await q(`select * from wa_message_costs where message_id = $1`, [id]))[0];
const msgStatus = async (id: string) => (await q(`select status, suppression_reason from outbound_messages where id = $1`, [id]))[0];
const inbound = (player: any, o: Record<string, unknown> = {}) =>
  events.handle(ev("message.inbound", { accountId: accA, providerMessageId: `wamid.${uid("in")}`, fromPhone: player.phone, text: "oi", mediaType: null, replyToProviderMessageId: null, replyToRequestId: null, isOptOut: false, isOptIn: false, ...o }));
const status = (id: string, player: any, st: string, extra: Record<string, unknown> = {}) =>
  events.handle(ev("message.status", { requestId: id, playerId: player.id, accountId: accA, providerMessageId: `wamid.${id}`, status: st, ...extra }));

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  process.env.WALLET_VENDOR_TENANT_ID = ctx.b.tenantId;
  const vo = ctx.b.users.find((u) => u.role === "owner")!;
  vendor = await login(ctx.url, vo.email, vo.password);
  brand = ctx.a.brands[0]!;
  bus = ctx.app.get((await import("../src/whatsapp/wa-bus.service.js")).WaBusService);
  events = ctx.app.get((await import("../src/whatsapp/wa-events.service.js")).WaEventsService);
  outbound = ctx.app.get((await import("../src/automation/outbound.service.js")).OutboundService);
  windows = ctx.app.get((await import("../src/whatsapp/free-windows.service.js")).FreeWindowsService);
  dbs = ctx.app.get((await import("../src/db/db.service.js")).DbService);
  configureClockForTests({ speed: 1e-9, originMs: NOON.getTime() });

  // BM simulada com 2 numeros saudaveis, modelo de marketing aprovado e tabela de precos (USD).
  const r = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "BM Custos", wabaId: "5550001112", simulated: true }) });
  bmId = r.body.id;
  await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Custos", templates: [], phoneNumbers: [
    { phoneNumberId: "880000000001", phoneNumber: "+5511900000901", verifiedName: "A", quality: "GREEN", messagingTier: "TIER_1K", status: "connected" },
    { phoneNumberId: "880000000002", phoneNumber: "+5511900000902", verifiedName: "B", quality: "GREEN", messagingTier: "TIER_1K", status: "connected" },
  ] }));
  [accA, accB] = (await q(`select id from wa_accounts where bm_id = $1 order by bm_phone_id`, [bmId])).map((x) => x.id);
  const t = await api(ctx.url, owner, `/wa/bms/${bmId}/templates`, { method: "POST", body: JSON.stringify({ name: "novidade_custos", language: "pt_BR", category: "MARKETING", body: "Oi {nome}, temos uma novidade esperando por voce na casa." }) });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  tplId = t.body.id;
  await events.handle(ev("bm.template_status", { wabaId: "5550001112", name: "novidade_custos", language: "pt_BR", metaTemplateId: "1", status: "APPROVED", reason: null }));
  assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/pricing`, { method: "PUT", body: JSON.stringify({ currency: "USD", rates: { marketing: { "*": 0.05, BR: 0.0625 }, utility: { "*": 0.01, BR: 0.0125 } } }) })).status, 200);
});
after(async () => {
  configureClockForTests(realClock);
  await ctx?.close();
});

describe("regras puras de custo (shared)", () => {
  const base: CostContext = { category: "marketing", isTemplate: true, now: NOON, serviceWindowExpiresAt: null, fepExpiresAt: null, fepReferralAt: null, fepOpenedAt: null, serviceFreeUsedThisMonth: 0 };
  const h = (n: number) => new Date(NOON.getTime() + n * 3_600_000);
  test("marketing sempre cobrado; nunca vira utilidade (nem dentro da janela de atendimento, nem por categoria do CRM)", () => {
    assert.equal(classifyMessageCost(base).klass, "marketing");
    assert.equal(classifyMessageCost({ ...base, serviceWindowExpiresAt: h(5) }).klass, "marketing");
    assert.equal(classifyMessageCost({ ...base, category: "utility", templateCategory: "MARKETING", serviceWindowExpiresAt: h(5) }).klass, "marketing");
    assert.equal(classifyMessageCost({ ...base, category: "marketing", templateCategory: "UTILITY" }).chargeCategory, "marketing");
  });
  test("janela de 72h: tudo gratis (inclusive marketing); resposta em ate 24h ao anuncio abre; passou de 24h nao abre", () => {
    assert.equal(classifyMessageCost({ ...base, fepExpiresAt: h(30) }).klass, "free_fep");
    const pend = classifyMessageCost({ ...base, fepReferralAt: h(-3) });
    assert.deepEqual([pend.klass, pend.opensFep], ["free_fep", true]);
    assert.equal(classifyMessageCost({ ...base, fepReferralAt: h(-25) }).klass, "marketing");
    assert.equal(classifyMessageCost({ ...base, fepReferralAt: h(-10), fepOpenedAt: h(-9), fepExpiresAt: h(-1) }).klass, "marketing", "janela ja usada e vencida");
  });
  test("atendimento: 1.000 gratis por numero/mes, depois tarifa de utilidade; utilidade na janela e cobrada desde 1/10/2026 (configuravel)", () => {
    const svc = { ...base, category: "service" as const, isTemplate: false, serviceWindowExpiresAt: h(10) };
    assert.equal(classifyMessageCost({ ...svc, serviceFreeUsedThisMonth: 999 }).klass, "free_service");
    const over = classifyMessageCost({ ...svc, serviceFreeUsedThisMonth: 1000 });
    assert.deepEqual([over.klass, over.chargeCategory, over.free], ["utility", "utility", false]);
    const util = { ...base, category: "utility" as const, serviceWindowExpiresAt: h(10) };
    assert.equal(classifyMessageCost(util).klass, "utility");
    assert.equal(classifyMessageCost({ ...util, utilityInWindowChargedFrom: new Date(NOON.getTime() + 86_400_000) }).klass, "free_utility_window");
  });
  test("janela gratis: clip da espera, retorno esperado e preco de revenda", () => {
    const c = { fepExpiresAt: h(10), fepReferralAt: null, fepOpenedAt: null, now: NOON };
    assert.equal(clipToFreeWindow(h(48), c).getTime(), h(10).getTime() - 15 * 60_000);
    assert.equal(clipToFreeWindow(h(2), c).getTime(), h(2).getTime());
    assert.equal(clipToFreeWindow(h(48), { ...c, fepExpiresAt: null }).getTime(), h(48).getTime());
    assert.equal(expectedReturnOk({ expectedValueUsd: 1, costUsd: 0.1, factor: 10 }), false);
    assert.equal(expectedReturnOk({ expectedValueUsd: 1.01, costUsd: 0.1, factor: 10 }), true);
    assert.equal(resalePrice({ multiplier: 0.5 }, { free: false, category: "marketing", country: "BR", metaCostUsd: 0.1 }), 0.05);
    assert.equal(resalePrice({ multiplier: 2, fixed: { marketing: { "*": 0.3, BR: 0.2 } } }, { free: false, category: "marketing", country: "BR", metaCostUsd: 0.1 }), 0.2);
    assert.equal(resalePrice({ multiplier: 2 }, { free: true, category: "marketing", country: "BR", metaCostUsd: 0.1 }), 0);
    assert.equal(resalePrice({ multiplier: 2 }, { free: false, category: "marketing", country: "BR", metaCostUsd: null }), null);
  });
});

describe("janelas e motor de custo", () => {
  test("anuncio CTWA: guarda origem (ctwa_clid, anuncio) e a resposta em ate 24h abre a janela de 72h; tudo dentro dela e gratis", async () => {
    const p = await mkPlayer();
    await inbound(p, { at: at(-60).toISOString(), referral: { ctwaClid: "AfCLID1", sourceId: "120001", sourceType: "ad", headline: "Bonus", campaignId: "23850" } });
    const [conv] = await q(`select * from wa_conversations where brand_id = $1 and player_id = $2`, [brand.id, p.id]);
    assert.deepEqual([conv.ctwa_clid, conv.ad_id, conv.ad_campaign_id, conv.ad_source_type], ["AfCLID1", "120001", "23850", "ad"]);
    assert.ok(conv.fep_referral_at && !conv.fep_expires_at, "ainda sem resposta: janela nao abriu");
    const [pl] = await q(`select ctwa_clid, ad_id from players where id = $1`, [p.id]);
    assert.deepEqual([pl.ctwa_clid, pl.ad_id], ["AfCLID1", "120001"], "origem do jogador");
    let w = (await api(ctx.url, owner, `/players/${p.id}/wa/windows`)).body;
    assert.deepEqual([w.service.open, w.freeEntryPoint.open, w.origin.adId], [true, false, "120001"]);

    const m1 = await send(p);
    const c1 = await cost(m1.id);
    assert.deepEqual([c1.cost_class, c1.reason, Number(c1.expected_cost), Number(c1.list_price)], ["free_fep", "resposta_abre_janela_72h", 0, 0.0625], "marketing de modelo, mas gratis: abre a janela");
    await status(m1.id, p, "sent", { pricing: { billable: false, category: "referral_conversion" } });
    const [conv2] = await q(`select fep_opened_at, fep_expires_at from wa_conversations where id = $1`, [conv.id]);
    assert.equal(new Date(conv2.fep_expires_at).getTime() - new Date(conv2.fep_opened_at).getTime(), 72 * 3_600_000);
    assert.equal(Number((await cost(m1.id)).actual_cost), 0);
    w = (await api(ctx.url, owner, `/players/${p.id}/wa/windows`)).body;
    assert.equal(w.freeEntryPoint.open, true);
    const m2 = await send(p);
    assert.deepEqual([(await cost(m2.id)).cost_class, (await cost(m2.id)).reason], ["free_fep", "janela_72h_aberta"]);
    // anuncio respondido so depois de 24h nao abre janela
    const late = await mkPlayer();
    await inbound(late, { at: at(-30 * 60).toISOString(), referral: { ctwaClid: "AfCLID2", sourceId: "120002", sourceType: "ad", headline: null } });
    await q(`update wa_conversations set fep_referral_at = $1 where player_id = $2`, [at(-26 * 60), late.id]);
    assert.equal((await cost((await send(late)).id)).cost_class, "marketing");
  });

  test("custo real vem do status com `pricing`; categoria da Meta nunca rebaixa marketing; falta de preco nao vira zero", async () => {
    const p = await mkPlayer();
    const m = await send(p);
    const c = await cost(m.id);
    assert.deepEqual([c.cost_class, Number(c.expected_cost), c.currency], ["marketing", 0.0625, "USD"]);
    assert.equal(c.actual_cost, null);
    await status(m.id, p, "sent", { pricing: { billable: true, category: "marketing", model: "PMP" } });
    await status(m.id, p, "delivered", { pricing: { billable: true, category: "marketing", model: "PMP" } });
    const a = await cost(m.id);
    assert.deepEqual([Number(a.actual_cost), a.pricing_category, a.pricing_billable, a.mismatch], [0.0625, "marketing", true, false]);
    // webhook diz "utility" para o que o CRM sabe ser marketing: o custo continua de marketing e a divergencia fica marcada
    const p2 = await mkPlayer();
    const m2 = await send(p2);
    await status(m2.id, p2, "sent", { pricing: { billable: true, category: "utility" } });
    const b = await cost(m2.id);
    assert.deepEqual([b.charge_category, Number(b.actual_cost), b.mismatch], ["marketing", 0.0625, true]);
    // utilidade: tarifa de utilidade
    const p3 = await mkPlayer();
    const m3 = await send(p3, { category: "utility" });
    assert.deepEqual([(await cost(m3.id)).cost_class, Number((await cost(m3.id)).expected_cost)], ["marketing", 0.0625], "modelo de marketing da BM continua marketing mesmo com categoria utility do CRM");
  });

  test("dispatch classifica ANTES de enviar e a resposta de atendimento dentro da janela de 24h e gratis (franquia)", async () => {
    const p = await mkPlayer();
    await inbound(p);
    const m = await send(p, { category: "service", source: "journey", bmTemplate: false });
    const c = await cost(m.id);
    assert.deepEqual([c.cost_class, Number(c.expected_cost)], ["free_service", 0]);
    assert.equal(bus.sent.find((r) => r.requestId === m.id)?.message.kind, "text");
  });
});

describe("modo somente janelas gratis", () => {
  const free = (body: Record<string, unknown>) => api(ctx.url, owner, `/brands/${brand.id}/wa/free-only`, { method: "PUT", body: JSON.stringify(body) });
  const report = async () => (await api(ctx.url, owner, `/brands/${brand.id}/wa/free-windows/report`)).body;
  let p4: any, mHigh: string, mLow: string;

  test("so dono configura; sem janela a mensagem espera (nao sai) e a fila e por jogador", async () => {
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/wa/free-only`, { method: "PUT", body: JSON.stringify({ enabled: true }) })).status, 403);
    assert.equal((await free({ enabled: true, allowance: 3, ttlDays: 7 })).status, 200);
    p4 = await mkPlayer();
    const before = bus.sent.length;
    mHigh = (await send(p4, { source: "journey" })).id;
    mLow = (await send(p4, { source: "campaign" })).id;
    assert.equal(bus.sent.length, before, "nada com custo sai");
    assert.equal((await msgStatus(mHigh)).status, "aguardando_janela");
    const qrows = await q(`select message_id, priority, status from wa_window_queue where player_id = $1 order by priority desc`, [p4.id]);
    assert.deepEqual(qrows.map((x) => [x.message_id, x.priority]), [[mHigh, 60], [mLow, 40]]);
    const r = await report();
    assert.equal(r.awaitingWindow, 2);
  });

  test("jogador abre a janela: sai UMA mensagem imediatamente (a de maior prioridade), como atendimento gratis, e a franquia conta por numero", async () => {
    await inbound(p4);
    assert.ok(await waitFor(() => bus.sent.some((r) => r.requestId === mHigh)));
    const req = bus.sent.find((r) => r.requestId === mHigh)!;
    assert.deepEqual([req.category, req.message.kind], ["service", "text"]);
    assert.equal((await cost(mHigh)).cost_class, "free_service");
    assert.equal((await msgStatus(mLow)).status, "aguardando_janela", "so uma por janela aberta");
    assert.ok(!bus.sent.some((r) => r.requestId === mLow));
    await inbound(p4);
    assert.ok(await waitFor(() => bus.sent.some((r) => r.requestId === mLow)));
    const used = (await report()).allowance.numbers.find((n: any) => n.accountId === accA);
    assert.deepEqual([used.used, used.remaining], [3, 0]);
    assert.equal((await q(`select count(*)::int n from audit_log where action = 'wa.free_allowance_100'`))[0].n, 1, "alerta de 100% da franquia");
  });

  test("franquia esgotada: mesmo com janela aberta a mensagem espera; subir a franquia libera no agendador; vencida sem janela expira", async () => {
    const p5 = await mkPlayer();
    await inbound(p5);
    const m = (await send(p5)).id;
    assert.equal((await msgStatus(m)).status, "aguardando_janela");
    assert.equal((await free({ allowance: 10 })).status, 200);
    const rel = await windows.sweep(ctx.a.tenantId, NOON);
    assert.deepEqual(rel.map((x) => x.messageId), [m]);
    await outbound.dispatchDue(ctx.a.tenantId, NOON, 1, new Map([[m, { accountId: rel[0]!.accountId, notBefore: NOON }]]));
    assert.equal((await cost(m)).cost_class, "free_service");
    // sem janela: vence apos o prazo configurado
    const p6 = await mkPlayer();
    const m6 = (await send(p6)).id;
    assert.equal(await windows.expire(ctx.a.tenantId, at(8 * 24 * 60)), 1);
    assert.deepEqual([(await msgStatus(m6)).status, (await msgStatus(m6)).suppression_reason], ["expirada", "sem_janela"]);
    const r = await report();
    assert.equal(r.expiredWithoutWindow, 1);
    assert.ok(r.sent.free >= 4 && r.sent.byClass.free_service >= 3);
  });

  test("modelo sai dentro das 72h gratis; supressoes continuam valendo na liberacao (opt-out)", async () => {
    const p = await mkPlayer();
    await inbound(p, { referral: { ctwaClid: "AfFREE", sourceId: "120003", sourceType: "ad", headline: null } });
    const m = (await send(p)).id;
    assert.equal(bus.sent.find((r) => r.requestId === m)?.message.kind, "template", "dentro das 72h o modelo e permitido");
    // opt-out: a mensagem pendente e liberada, mas o envio reconfere e suprime
    const po = await mkPlayer();
    const mo = (await send(po)).id;
    assert.equal((await msgStatus(mo)).status, "aguardando_janela");
    assert.equal((await api(ctx.url, owner, `/players/${po.id}/opt-out`, { method: "POST", body: "{}" })).status, 200);
    await inbound(po);
    assert.ok(await waitFor(async () => (await msgStatus(mo)).status === "suprimida"));
    assert.equal((await msgStatus(mo)).suppression_reason, "opt_out");
    assert.ok(!bus.sent.some((r) => r.requestId === mo));
  });

  test("desligar o modo devolve as pendentes para a fila normal", async () => {
    const p = await mkPlayer();
    const m = (await send(p)).id;
    assert.equal((await msgStatus(m)).status, "aguardando_janela");
    assert.equal((await free({ enabled: false })).status, 200);
    assert.equal((await msgStatus(m)).status, "na_fila");
  });
});

describe("robo de primeira resposta", () => {
  test("so dono configura; numero desconhecido recebe 1 resposta livre (gratis) e vira contato; cadastro depois adota o contato", async () => {
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/wa/bot`, { method: "PUT", body: JSON.stringify({ enabled: true }) })).status, 403);
    const r = await api(ctx.url, owner, `/brands/${brand.id}/wa/bot`, { method: "PUT", body: JSON.stringify({ enabled: true, texts: { en: "Hello! An agent will reply soon." } }) });
    assert.equal(r.status, 200);
    assert.equal(r.body.texts["pt-BR"].startsWith("Oi!"), true, "padrao nos 3 idiomas");
    const phone = "+5511966660001";
    const fake = { phone };
    await inbound(fake, {});
    const [sk] = await q(`select id, external_id, incomplete, marketing_consent from players where brand_id = $1 and phone_hash is not null and external_id like 'wa:%'`, [brand.id]);
    assert.ok(sk.incomplete);
    assert.ok(await waitFor(() => bus.sent.some((x) => x.playerId === sk.id)));
    const sent = bus.sent.find((x) => x.playerId === sk.id)!;
    assert.deepEqual([sent.category, sent.message.kind, (sent.message as any).text], ["service", "text", "Oi! Recebemos sua mensagem e logo um atendente responde. Se precisar, e so escrever por aqui."]);
    assert.equal((await cost(sent.requestId)).cost_class, "free_service");
    await inbound(fake, {});
    await new Promise((r2) => setTimeout(r2, 60));
    assert.equal(bus.sent.filter((x) => x.playerId === sk.id).length, 1, "so a primeira mensagem");
    // cadastro com o mesmo celular adota o contato (sem duplicar)
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: at(-60).toISOString(), player_id: "real-" + uid(), name: "Real", phone, country: "BR", marketing_consent: { whatsapp: true } });
    const same = await q(`select id, external_id, incomplete from players where brand_id = $1 and phone_last4 = '0001' and phone_cc is not null`, [brand.id]);
    assert.equal(same.filter((x) => x.id === sk.id).length, 1);
    assert.ok(same.find((x) => x.id === sk.id)!.external_id.startsWith("real-"));
    assert.equal(same.find((x) => x.id === sk.id)!.incomplete, false);
  });

  test("opt-out: o robo nao responde a quem pediu para sair, a menos que a mensagem seja um novo opt-in explicito; pedido de saida nunca recebe resposta", async () => {
    const h = (await import("../src/common/crypto.service.js")).CryptoService;
    const crypto = ctx.app.get(h);
    for (const [phone, flags, expectReply] of [
      ["+5511966660002", {}, false],
      ["+5511966660003", { isOptIn: true }, true],
      ["+5511966660004", { isOptOut: true }, false],
    ] as const) {
      await q(`insert into contact_opt_outs (tenant_id, phone_hash, opted_out, source, at) values ($1, $2, true, 'whatsapp', now()) on conflict (tenant_id, phone_hash) do update set opted_out = true`, [ctx.a.tenantId, crypto.lookupHash(phone)]);
      const before = bus.sent.length;
      await inbound({ phone }, flags);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(bus.sent.length - before, expectReply ? 1 : 0, `${phone} ${JSON.stringify(flags)}`);
    }
  });
});

describe("disparo inteligente e relatorio de campanha", () => {
  let campaignId: string;
  test("so marketing com retorno esperado: quem nao compensa e suprimido (custo evitado); relatorio traz estimado, real, gratis e economia", async () => {
    const tag = uid("sm");
    const rich = await mkPlayer(), poor = await mkPlayer(), lucky = await mkPlayer();
    for (const p of [rich, poor, lucky]) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    await q(`update players set revenue_at_risk_base = 5000 where id = $1`, [rich.id]);
    // "lucky" tem janela de 72h aberta: gratis, passa mesmo sem retorno esperado
    await inbound(lucky, { referral: { ctwaClid: "AfL", sourceId: "1", sourceType: "ad", headline: null } });
    await q(`update wa_conversations set fep_opened_at = $1, fep_expires_at = $2 where player_id = $3`, [at(-10), at(60 * 60), lucky.id]);
    const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({
      name: "Inteligente", filters: { tags: [tag] }, controlPct: 0, message: {}, bm: { bmId, accountIds: [accA, accB], templateId: tplId, maxPerSecond: 50 },
      smart: { prioritizeFreeWindows: true, onlyExpectedReturn: { enabled: true, factor: 10 } },
    }) });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.deepEqual(c.body.smart.onlyExpectedReturn, { enabled: true, factor: 10 });
    campaignId = c.body.id;
    assert.equal((await api(ctx.url, owner, `/campaigns/${campaignId}/estimate`, { method: "POST" })).status, 200);
    const s = await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const rows = await q(`select p.id pid, m.id, m.status, m.suppression_reason from outbound_messages m join players p on p.id = m.player_id where m.campaign_id = $1`, [campaignId]);
    const by = (p: any) => rows.find((x) => x.pid === p.id);
    assert.equal(by(poor).suppression_reason, "sem_retorno_esperado");
    assert.equal(by(rich).suppression_reason, null);
    assert.equal(by(lucky).suppression_reason, null, "janela gratis passa mesmo assim");
    assert.ok(await waitFor(() => bus.sent.some((r) => r.requestId === by(rich).id) && bus.sent.some((r) => r.requestId === by(lucky).id)));
    await status(by(rich).id, rich, "sent", { pricing: { billable: true, category: "marketing" }, campaignId });
    const rep = (await api(ctx.url, owner, `/campaigns/${campaignId}/cost-report`)).body;
    assert.equal(rep.currency, "USD");
    assert.deepEqual([rep.messages, rep.freeMessages, rep.paidMessages, rep.skippedByExpectedReturn], [2, 1, 1, 1]);
    assert.equal(rep.expectedCost, 0.0625);
    assert.equal(rep.actualCost, 0.0625);
    assert.deepEqual([rep.savings.freeWindows, rep.savings.skippedByExpectedReturn, rep.savings.total], [0.0625, 0.0625, 0.125]);
    assert.equal(rep.estimatedCost, 0.19, "estimativa do disparo (arredondada), antes do retorno esperado e das janelas gratis");
    assert.equal((await api(ctx.url, agent, `/campaigns/${campaignId}/cost-report`)).status, 200, "leitura");
  });
});

describe("carteira de creditos (modo revenda)", () => {
  const w = async () => (await api(ctx.url, owner, `/wa/wallet`)).body;
  const ledger = async () => (await api(ctx.url, owner, `/wa/wallet/ledger`)).body as any[];
  test("desligada por padrao: nao cobra; so o dono recarrega e configura; tudo auditado", async () => {
    assert.deepEqual([(await w()).enabled, (await w()).balanceUsd], [false, 0]);
    const p0 = await mkPlayer();
    const m0 = await send(p0);
    assert.equal(Number((await cost(m0.id)).sale_price_usd), 0);
    assert.equal((await api(ctx.url, agent, `/wa/wallet/topup`, { method: "POST", body: JSON.stringify({ amountUsd: 10 }) })).status, 403);
    assert.equal((await api(ctx.url, agent, `/wa/wallet/config`, { method: "PUT", body: JSON.stringify({ enabled: true }) })).status, 403);
    assert.equal((await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/topup`, { method: "POST", body: JSON.stringify({ amountUsd: -5 }) })).status, 400);
    const t = await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/topup`, { method: "POST", body: JSON.stringify({ amountUsd: 10, note: "pix 50" }) });
    assert.equal(t.status, 200);
    assert.equal(t.body.balanceUsd, 10);
    const cfg = await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/config`, { method: "PUT", body: JSON.stringify({ enabled: true, multiplier: 0.5, lowBalanceUsd: 9.97 }) });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.body));
    const acts = (await q(`select action from audit_log where action like 'wallet.%'`)).map((x) => x.action);
    assert.ok(acts.includes("wallet.topup") && acts.includes("wallet.config"));
  });

  test("debita ao preco de venda (custo Meta x multiplicador, pode ser < custo), extrato, alerta de saldo baixo, estorno e ajuste pelo custo real", async () => {
    const p = await mkPlayer();
    const m = await send(p);
    assert.equal(Number((await cost(m.id)).sale_price_usd), 0.03125, "0,0625 x 0,5");
    let l = await ledger();
    assert.deepEqual([l[0].kind, l[0].amountUsd, l[0].balanceAfterUsd, l[0].category, l[0].country, l[0].costClass], ["debit", -0.03125, 9.96875, "marketing", "BR", "marketing"]);
    assert.equal((await q(`select count(*)::int n from audit_log where action = 'wallet.low_balance'`))[0].n, 1);
    assert.equal((await w()).low, true);
    // falhou antes de sair: estorno (uma vez so)
    await status(m.id, p, "failed", { errorCode: "131026" });
    await status(m.id, p, "failed", { errorCode: "131026" });
    l = await ledger();
    assert.equal(l.filter((x) => x.kind === "refund" && x.messageId === m.id).length, 1);
    assert.equal((await w()).balanceUsd, 10);
    // Meta nao cobrou (billable false): o debito e ajustado para o custo real
    const p2 = await mkPlayer();
    const m2 = await send(p2);
    await status(m2.id, p2, "sent", { pricing: { billable: false, category: "service" } });
    l = await ledger();
    assert.equal(l.find((x) => x.kind === "adjust" && x.messageId === m2.id)!.amountUsd, 0.03125);
    assert.equal((await w()).balanceUsd, 10);
    // preco fixo por categoria/pais sobrepoe o multiplicador
    await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/config`, { method: "PUT", body: JSON.stringify({ fixed: { marketing: { BR: 0.2 } } }) });
    const p3 = await mkPlayer();
    const m3 = await send(p3);
    assert.equal(Number((await cost(m3.id)).sale_price_usd), 0.2);
    assert.equal((await w()).balanceUsd, 9.8);
  });

  test("sem saldo nao dispara: a mensagem fica na fila (nada sai) e sai depois da recarga", async () => {
    await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/config`, { method: "PUT", body: JSON.stringify({ fixed: { marketing: { BR: 50 } } }) });
    const p = await mkPlayer();
    const settings = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
    const r = await dbs.withTenant(ctx.a.tenantId, (tx) => outbound.queueMessage(tx, { tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId: p.id, body: { "pt-BR": "Oi {nome}, temos uma novidade para voce hoje." }, sourceType: "journey", category: "marketing", deferrable: true, bmTemplateId: tplId, now: NOON }));
    const out = await outbound.dispatchDue(ctx.a.tenantId, NOON);
    assert.deepEqual([out.sent, out.walletBlocked], [0, 1]);
    assert.equal((await msgStatus(r.messageId)).status, "na_fila");
    assert.ok(!bus.sent.some((x) => x.requestId === r.messageId));
    await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}/topup`, { method: "POST", body: JSON.stringify({ amountUsd: 100 }) });
    assert.equal((await outbound.dispatchDue(ctx.a.tenantId, NOON)).sent, 1);
    assert.equal((await w()).balanceUsd, 109.8 - 50);
    // campanha de BM nao dispara com carteira zerada
    await q(`update wa_wallets set balance_usd = 0 where tenant_id = $1`, [ctx.a.tenantId]);
    const tag = uid("wl");
    const pc = await mkPlayer();
    await api(ctx.url, owner, `/players/${pc.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "Sem saldo", filters: { tags: [tag] }, controlPct: 0, message: {}, bm: { bmId, accountIds: [accA], templateId: tplId } }) });
    await api(ctx.url, owner, `/campaigns/${c.body.id}/estimate`, { method: "POST" });
    const s = await api(ctx.url, owner, `/campaigns/${c.body.id}/send`, { method: "POST" });
    assert.equal(s.status, 409);
    assert.equal(s.body.error.code, "wallet_empty");
  });
});

describe("V11-1/V11-9: carteira falha fechada e debito extra registrado", () => {
  const post = (c: string, path: string, body: unknown, method = "POST") => api(ctx.url, c, path, { method, body: JSON.stringify(body) });
  test("dono de tenant nunca recarrega a propria carteira nem muda o proprio multiplicador; vendor so para o tenant vendedor", async () => {
    assert.equal((await post(owner, `/wa/wallet/topup`, { amountUsd: 1000 })).status, 403);
    assert.equal((await post(owner, `/wa/wallet/config`, { enabled: true, multiplier: 0 }, "PUT")).status, 403);
    assert.equal((await post(vendor, `/wa/wallet/topup`, { amountUsd: 1000 })).status, 403, "nem o vendedor na propria carteira");
    assert.equal((await post(vendor, `/vendor/wallets/${ctx.b.tenantId}/topup`, { amountUsd: 5 })).status, 403);
    assert.equal((await api(ctx.url, owner, `/vendor/wallets/${ctx.b.tenantId}`)).status, 403);
    assert.equal((await api(ctx.url, owner, `/vendor/wallets/${ctx.a.tenantId}`)).status, 403);
    assert.equal((await post(owner, `/vendor/wallets/${ctx.a.tenantId}/topup`, { amountUsd: 5 })).status, 403);
    assert.equal((await post(owner, `/vendor/wallets/${ctx.b.tenantId}/config`, { multiplier: 0 }, "PUT")).status, 403);
    assert.equal((await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}`)).status, 200);
  });
  test("sem WALLET_VENDOR_TENANT_ID tudo fica desligado", async () => {
    const saved = process.env.WALLET_VENDOR_TENANT_ID;
    delete process.env.WALLET_VENDOR_TENANT_ID;
    try {
      assert.equal((await post(owner, `/wa/wallet/topup`, { amountUsd: 10 })).status, 403);
      assert.equal((await post(vendor, `/vendor/wallets/${ctx.a.tenantId}/topup`, { amountUsd: 10 })).status, 403);
      assert.equal((await api(ctx.url, vendor, `/vendor/wallets/${ctx.a.tenantId}`)).status, 403);
    } finally { process.env.WALLET_VENDOR_TENANT_ID = saved; }
  });
  test("debito extra sem saldo vira linha no extrato (saldo nunca negativo)", async () => {
    await post(vendor, `/vendor/wallets/${ctx.a.tenantId}/config`, { enabled: true, multiplier: 1, fixed: { marketing: { BR: 0.2 } } }, "PUT");
    await post(vendor, `/vendor/wallets/${ctx.a.tenantId}/topup`, { amountUsd: 10 });
    const p = await mkPlayer();
    const m = await send(p);
    assert.ok((await q(`select 1 from wa_wallet_ledger where message_id = $1 and kind = 'debit'`, [m.id])).length, "debitou");
    await q(`update wa_wallets set balance_usd = 0 where tenant_id = $1`, [ctx.a.tenantId]);
    await dbs.withTenant(ctx.a.tenantId, async (tx) => {
      const wallet = (await import("../src/whatsapp/wallet.service.js")).WalletService;
      await ctx.app.get(wallet).adjust(tx, ctx.a.tenantId, m.id, 5);
    });
    const rows = await q(`select amount_usd, balance_after_usd, note from wa_wallet_ledger where message_id = $1 and kind = 'adjust' order by created_at, id`, [m.id]);
    assert.ok(rows.some((r) => /divida/.test(r.note) && Number(r.amount_usd) < 0), JSON.stringify(rows));
    assert.equal(Number((await q(`select balance_usd from wa_wallets where tenant_id = $1`, [ctx.a.tenantId]))[0].balance_usd), 0);
  });
});

describe("V11-2/V11-3: robo com teto e adocao do contato esqueleto", () => {
  const ph = (n: number) => `+5511977${String(70000 + n)}`;
  test("V11-2: teto por casa/hora; estourou = nao cria jogador nem responde, pausa e alerta; numero so recebe uma resposta", async () => {
    await api(ctx.url, owner, `/brands/${brand.id}/wa/bot`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
    await q(`delete from audit_log where action in ('wa.bot_first_reply','wa.bot_paused')`);
    process.env.WA_BOT_MAX_PER_HOUR = "2";
    try {
      const before = bus.sent.length;
      for (let i = 1; i <= 4; i++) await inbound({ phone: ph(i) }, {});
      await new Promise((r) => setTimeout(r, 150));
      const cr = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
      const made = await q(`select count(*)::int n from players where brand_id = $1 and phone_hash = any($2::text[])`, [brand.id, [1, 2, 3, 4].map((i) => cr.lookupHash(ph(i)))]);
      assert.equal(made[0].n, 2, "so 2 contatos esqueleto na hora");
      assert.equal(bus.sent.length - before, 2, "so 2 respostas do robo");
      assert.equal((await q(`select count(*)::int n from audit_log where action = 'wa.bot_paused'`))[0].n, 1, "pausa/alerta uma vez");
      // o mesmo numero escrevendo de novo nao recebe outra resposta
      await inbound({ phone: ph(1) }, {});
      await new Promise((r) => setTimeout(r, 60));
      assert.equal(bus.sent.length - before, 2);
    } finally { delete process.env.WA_BOT_MAX_PER_HOUR; }
  });

  const skeleton = async (phone: string) => {
    await q(`delete from audit_log where action = 'wa.bot_first_reply'`);
    await inbound({ phone }, {});
    const crypto = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
    const [sk] = await q(`select * from players where brand_id = $1 and phone_hash = $2 and external_id like 'wa:%'`, [brand.id, crypto.lookupHash(phone)]);
    assert.ok(sk, "esqueleto criado");
    return sk;
  };
  const register = (phone: string, extra: Record<string, unknown> = {}) => {
    const ext = "adopt-" + uid("a");
    return sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: at(-60).toISOString(), player_id: ext, name: "Atacante", phone, country: "BR", ...extra }).then(() => ext);
  };

  test("V11-3: adota so o contato recente e sem vinculo; a origem do esqueleto fica e o consentimento do payload nao vale", async () => {
    const phone = "+5511988830001";
    const sk = await skeleton(phone);
    const ext = await register(phone, { ref_id: "INF-0042", coupon: "CUPOM1", utm_source: "x", marketing_consent: { whatsapp: true } });
    const [p] = await q(`select * from players where id = $1`, [sk.id]);
    assert.equal(p.external_id, ext, "adotou");
    assert.equal(p.influencer_id, null);
    assert.equal(p.ref_id, null);
    assert.deepEqual([p.source_type, p.source_label], ["organic", "whatsapp"], "origem do esqueleto");
    assert.notEqual(p.marketing_consent?.whatsapp, true, "consentimento nao vem do payload do cadastro adotante");
    assert.equal((await q(`select count(*)::int n from audit_log where action = 'player.skeleton_adopted' and target_id = $1`, [sk.id]))[0].n, 1);
  });
  test("V11-3: contato com vinculo de influenciador/consentimento proprio, ou antigo demais, nao e adotado", async () => {
    for (const [i, prep] of [
      [2, `update players set ref_id = 'INF-1' where id = $1`],
      [3, `update players set marketing_consent = '{"whatsapp": true}'::jsonb where id = $1`],
      [4, `update players set created_at = now() - interval '3 hours' where id = $1`],
    ] as const) {
      const phone = `+551198883000${i}`;
      const sk = await skeleton(phone);
      await q(prep, [sk.id]);
      const ext = await register(phone);
      const [orig] = await q(`select external_id from players where id = $1`, [sk.id]);
      assert.ok(orig.external_id.startsWith("wa:"), `caso ${i}: esqueleto intacto`);
      assert.equal((await q(`select count(*)::int n from players where brand_id = $1 and external_id = $2`, [brand.id, ext]))[0].n, 1, `caso ${i}: cadastro virou jogador novo`);
    }
  });
});
