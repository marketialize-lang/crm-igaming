/**
 * Canais gratuitos: e-mail (SMTP por casa, modelos 3 idiomas, descadastro, abertura/clique), Web Push (VAPID, inscricao pelo site
 * com token HMAC, 410), pop-up no site, multicanal em reguas/campanhas (ordem, "somente gratis", limite diario somando canais)
 * e relatorio por canal. Transportes (SMTP / servico de push) sao trocados por falsos.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";
import { signPlayerToken, verifyPlayerToken, signEventToken, verifyEventToken } from "../src/channels/site-token.js";
import { buildEmail } from "../src/channels/mail-render.js";
import { defaultWaPricing } from "../src/whatsapp/default-pricing.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let ch: import("../src/channels/channels.service.js").ChannelsService;
let T: typeof import("../src/channels/channels.service.js");
let db: import("../src/db/db.service.js").DbService;
let outbound: import("../src/automation/outbound.service.js").OutboundService;
let journeys: import("../src/automation/journeys.service.js").JourneysService;
let crypto: import("../src/common/crypto.service.js").CryptoService;

const q = (sqlText: string, params: unknown[] = []) => ownerQuery(ctx.a.tenantId, sqlText, params);
const MIN = 60_000;
const site = (path: string, init: RequestInit = {}) => fetch(`${ctx.url}/public/site${path}`, init);
const hdr = (token?: string, key = brand.publicKey) => ({ "content-type": "application/json", "x-brand-key": key, ...(token ? { authorization: `Bearer ${token}` } : {}) });
const tokenFor = (ext: string, ttl = 3600) => signPlayerToken(brand.secret, brand.publicKey, ext, Math.floor(Date.now() / 1000) + ttl);
const baseUrl = () => ctx.url.replace(/\/api\/v1$/, "");

/** Fuso em que agora e ~meio-dia (fora do silencio, qualquer que seja a hora em que o teste rode). */
function noonZone(): string {
  let off = 12 - new Date().getUTCHours();
  if (off > 14) off -= 24;
  if (off < -12) off += 24;
  return off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
}

let phoneSeq = 0;
async function mk(over: Record<string, unknown> = {}) {
  const ext = uid("ch");
  await sendEvents(ctx.url, brand, {
    event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: ext, name: "Lia Souza", country: "BR", language: "pt-BR",
    phone: `+55119${String(70_000_000 + ++phoneSeq * 7919).slice(-8)}`, email: `${ext}@mail.test`, marketing_consent: { whatsapp: true, email: true }, ...over,
  });
  const [p] = await q(`select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  assert.ok(p, "jogador criado");
  return p;
}

const mails: import("../src/channels/channels.service.js").MailJob[] = [];
const pushes: { endpoint: string; payload: any }[] = [];
let pushFail: Record<string, number> = {};

async function multi(playerId: string, o: Partial<import("../src/channels/channels.service.js").MultiInput> = {}) {
  const settings = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
  return db.withTenant(ctx.a.tenantId, (tx) => ch.queueMulti(tx, {
    tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId, channels: ["email"], body: { "pt-BR": "Oi {nome}, veja {link}", en: "Hi {nome}, see {link}", "zh-CN": "你好 {nome} {link}" },
    subject: { "pt-BR": "Oferta para voce", en: "An offer for you", "zh-CN": "给你的优惠" }, linkUrl: "https://casa.example/promo", sourceType: "campaign", deferrable: true, ...o,
  }));
}
const cm = async (id: string) => (await q(`select * from channel_messages where id = $1`, [id]))[0];
const dispatch = () => ch.dispatchDue(ctx.a.tenantId);

before(async () => {
  ctx = await setup();
  await q(`update brands set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{links}', '{"allowedDomains":["casa.example"]}'::jsonb)`);
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands[0]!;
  T = await import("../src/channels/channels.service.js");
  ch = ctx.app.get(T.ChannelsService);
  db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
  outbound = ctx.app.get((await import("../src/automation/outbound.service.js")).OutboundService);
  journeys = ctx.app.get((await import("../src/automation/journeys.service.js")).JourneysService);
  crypto = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
  T.channelTransports.sendMail = async (job) => { mails.push(job); return { accepted: true, id: `m${mails.length}` }; };
  T.channelTransports.sendPush = async (sub, payload) => {
    pushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    const code = pushFail[sub.endpoint];
    if (code) throw Object.assign(new Error(`push ${code}`), { statusCode: code });
    return { statusCode: 201 };
  };
  assert.equal((await api(ctx.url, owner, `/brands/${brand.id}`, { method: "PATCH", body: JSON.stringify({ settings: { timezone: noonZone() } }) })).status, 200);
});
after(async () => ctx?.close());

describe("pecas puras", () => {
  test("token do jogador: assinado pelo servidor da casa; adulterado, de outra chave, expirado ou longo demais e recusado", () => {
    const now = Math.floor(Date.now() / 1000);
    const t = signPlayerToken("segredo", "pk_1", "jogador-1", now + 600);
    assert.deepEqual(verifyPlayerToken("segredo", "pk_1", t, now), { ok: true, externalId: "jogador-1", version: 0, missionClaims: [] });
    assert.equal(verifyPlayerToken("outro", "pk_1", t, now).ok, false);
    assert.equal(verifyPlayerToken("segredo", "pk_2", t, now).ok, false, "o token vale so para a chave publica da casa");
    const [payload, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ p: "jogador-2", e: now + 600 })).toString("base64url");
    assert.equal(verifyPlayerToken("segredo", "pk_1", `${forged}.${sig}`, now).ok, false);
    assert.ok(payload);
    assert.deepEqual(verifyPlayerToken("segredo", "pk_1", t, now + 601), { ok: false, reason: "expired" });
    assert.deepEqual(verifyPlayerToken("segredo", "pk_1", signPlayerToken("segredo", "pk_1", "x", now + 30 * 86_400), now), { ok: false, reason: "ttl_too_long" });
    assert.deepEqual(verifyPlayerToken("segredo", "pk_1", undefined, now), { ok: false, reason: "missing" });
  });

  test("token de evento: finalidade separada (abrir x descadastrar x evento) e a prova de adulteracao", () => {
    const tenant = "11111111-1111-4111-8111-111111111111";
    const msg = "22222222-2222-4222-8222-222222222222";
    const t = signEventToken("unsub", tenant, msg);
    assert.deepEqual(verifyEventToken("unsub", t), { tenantId: tenant, messageId: msg });
    assert.equal(verifyEventToken("open", t), null);
    assert.equal(verifyEventToken("unsub", t.slice(0, -2) + "xx"), null);
  });

  test("e-mail: rodape de descadastro obrigatorio nos 3 idiomas, variaveis escapadas no HTML, pixel de abertura", () => {
    for (const [loc, needle] of [["pt-BR", "cancele a inscrição"], ["en", "unsubscribe"], ["zh-CN", "取消订阅"]] as const) {
      const m = buildEmail({ content: { subject: "Oi {nome}", html: "<p>{nome} {link}</p>" }, locale: loc, vars: { nome: "<b>Lia</b>", link: "https://casa.example/r/abc" }, brandName: "Casa & Cia", unsubscribeUrl: "https://crm.test/e/u/tok", openPixelUrl: "https://crm.test/e/o/tok" });
      assert.ok(m.html.includes("https://crm.test/e/u/tok") && m.text.includes("https://crm.test/e/u/tok"), "link de descadastro no HTML e no texto");
      assert.ok(m.html.includes(needle) && m.html.includes("&lt;b&gt;Lia") && !m.html.includes("<b>Lia"), loc);
      assert.ok(m.html.includes('src="https://crm.test/e/o/tok"') && m.html.includes("Casa &amp; Cia"));
      assert.equal(m.subject, "Oi <b>Lia</b>", "assunto e texto puro: sem escape de HTML");
    }
    const noHtml = buildEmail({ content: { subject: "x", text: "Veja https://casa.example/p\nlinha 2" }, locale: "en", vars: {}, brandName: "C", unsubscribeUrl: "https://crm.test/e/u/t" });
    assert.ok(noHtml.html.includes('<a href="https://casa.example/p">') && noHtml.html.includes("<br>"));
  });

  test("tabela padrao da Meta (1/10/2026, USD) e o endpoint de push so aceita servicos conhecidos", () => {
    const p = defaultWaPricing();
    const r = (c: "marketing" | "utility", k: string) => (p.rates[c] as Record<string, number>)[k];
    assert.deepEqual([r("marketing", "BR"), r("utility", "BR")], [0.0625, 0.0068]);
    assert.deepEqual([r("marketing", "IN"), r("utility", "IN")], [0.0118, 0.0014]);
    assert.deepEqual([r("marketing", "US"), r("utility", "CA")], [0.025, 0.0034]);
    assert.deepEqual([r("marketing", "MX"), r("utility", "MX")], [0.0397, 0.0085]);
    assert.deepEqual([r("marketing", "ID"), r("utility", "ID")], [0.0411, 0.025]);
    assert.deepEqual([r("marketing", "PH"), r("utility", "SG")], [0.0842, 0.0113]);
    assert.deepEqual([r("marketing", "*"), r("utility", "*")], [0.0604, 0.0077]);
    assert.equal(p.currency, "USD");
    assert.match(p.notice, /confira a tabela oficial da Meta/i);
    assert.equal(T.isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
    assert.equal(T.isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"), true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.example/x", "https://user:pw@fcm.googleapis.com/x"]) assert.equal(T.isAllowedPushEndpoint(bad), false, bad);
  });
});

describe("configuracao e modelos", () => {
  test("so quem gerencia configura; senha SMTP so escrita; SMTP interno recusado; canais nascem desligados", async () => {
    const c0 = (await api(ctx.url, owner, `/brands/${brand.id}/channels`)).body;
    assert.deepEqual([c0.email.enabled, c0.push.enabled, c0.popup.enabled], [false, false, false]);
    assert.equal(c0.push.vapidPublicKey.length, 87, "chave VAPID da instancia gerada");
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/channels`)).status, 403);
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "instance" }) })).status, 403);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host: "localhost", fromEmail: "a@casa.example" }) })).status, 400, "SMTP interno");
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", fromEmail: "a@casa.example" }) })).status, 400, "falta o host");
    const e = await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host: "smtp.casa.example", port: 587, user: "u", password: "s3cr3t", fromName: "Casa X", fromEmail: "contato@casa.example" }) });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.deepEqual([e.body.email.hasPassword, e.body.email.mode, e.body.email.usable], [true, "brand", true]);
    assert.ok(!JSON.stringify(e.body).includes("s3cr3t"), "senha nunca volta");
    const [row] = await q(`select email from brand_channels where brand_id = $1`, [brand.id]);
    assert.ok(row.email.passEnc && !JSON.stringify(row.email).includes("s3cr3t"), "senha criptografada no banco");
    // trocar so o remetente mantem a senha
    const e2 = await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host: "smtp.casa.example", fromName: "Casa X", fromEmail: "contato@casa.example" }) });
    assert.equal(e2.body.email.hasPassword, true);
    const test = await api(ctx.url, owner, `/brands/${brand.id}/channels/email/test`, { method: "POST", body: JSON.stringify({ to: ctx.a.users.find((u) => u.role === "owner")!.email }) });
    assert.equal(test.status, 200);
    const sent = mails.at(-1)!;
    assert.deepEqual([sent.to, sent.smtp?.host, sent.smtp?.pass, sent.from], [ctx.a.users.find((u) => u.role === "owner")!.email, "smtp.casa.example", "s3cr3t", '"Casa X" <contato@casa.example>']);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/push`, { method: "PUT", body: JSON.stringify({ enabled: true }) })).body.push.enabled, true);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/popup`, { method: "PUT", body: JSON.stringify({ enabled: true, ttlHours: 24 }) })).body.popup.ttlHours, 24);
  });

  test("modelos de e-mail nos 3 idiomas: criar, editar, duplicado, apagar", async () => {
    const body = { name: "boas-vindas", content: {
      "pt-BR": { subject: "Bem-vindo, {nome}", html: "<p>Oi {nome}! {bonus}</p>" }, en: { subject: "Welcome, {nome}", text: "Hi {nome}" }, "zh-CN": { subject: "欢迎 {nome}", text: "你好 {nome}" },
    } };
    const c = await api(ctx.url, owner, `/brands/${brand.id}/email-templates`, { method: "POST", body: JSON.stringify(body) });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/email-templates`, { method: "POST", body: JSON.stringify(body) })).status, 409);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/email-templates`, { method: "POST", body: JSON.stringify({ name: "vazio", content: { en: { subject: "x" } } }) })).status, 400, "sem html nem text");
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/email-templates`)).status, 200, "atendente ve");
    assert.equal((await api(ctx.url, agent, `/email-templates/${c.body.id}`, { method: "DELETE" })).status, 403);
    const u = await api(ctx.url, owner, `/email-templates/${c.body.id}`, { method: "PATCH", body: JSON.stringify({ active: false }) });
    assert.equal(u.body.active, false);
    await api(ctx.url, owner, `/email-templates/${c.body.id}`, { method: "PATCH", body: JSON.stringify({ active: true }) });
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/email-templates`)).body.length, 1);
  });
});

describe("e-mail", () => {
  test("envio: idioma do jogador, modelo, link rastreado, cabecalhos de descadastro, entregue; abertura e clique registrados", async () => {
    const tpl = (await api(ctx.url, owner, `/brands/${brand.id}/email-templates`)).body[0];
    const p = await mk({ language: "en" });
    const r = await multi(p.id, { emailTemplateId: tpl.id, body: {}, subject: undefined });
    assert.deepEqual([r.channel, r.status], ["email", "na_fila"]);
    const mark = mails.length;
    assert.equal((await dispatch()).sent, 1);
    const m = mails.slice(mark)[0]!;
    assert.equal(m.to, p.external_id + "@mail.test");
    assert.equal(m.subject, "Welcome, Lia", "modelo em ingles");
    assert.match(m.headers["List-Unsubscribe"]!, /\/e\/u\//);
    assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.ok(m.html.includes("unsubscribe") && m.html.includes("/e/o/"));
    assert.equal(m.smtp?.host, "smtp.casa.example");
    let row = await cm(r.messageId);
    assert.deepEqual([row.status, !!row.sent_at, !!row.delivered_at, row.opened_at, row.clicked_at], ["entregue", true, true, null, null]);

    // pixel de abertura
    const open = /\/e\/o\/([\w.-]+)/.exec(m.html)![1]!;
    const px = await fetch(`${baseUrl()}/e/o/${open}`);
    assert.deepEqual([px.status, px.headers.get("content-type")], [200, "image/gif"]);
    assert.equal((await fetch(`${baseUrl()}/e/o/${open.slice(0, -3)}abc`)).status, 200, "token falso: GIF igual, sem efeito");
    row = await cm(r.messageId);
    assert.ok(row.opened_at, "aberto");

    // clique no link rastreado (/r/:code) vira "clicado"
    const link = (await q(`select code from tracked_links where channel_message_id = $1`, [r.messageId]))[0];
    const vars = JSON.parse(crypto.decrypt(row.variables_enc));
    assert.ok(vars.link.endsWith(`/r/${link.code}`));
    const red = await fetch(`${baseUrl()}/r/${link.code}`, { redirect: "manual" });
    assert.equal(red.status, 302);
    assert.ok((await cm(r.messageId)).clicked_at);
  });

  test("descadastro: GET so mostra a pagina; POST (botao ou one-click) grava opt-out por canal e marketing_consent.email=false; nada mais sai por e-mail", async () => {
    const p = await mk();
    const r = await multi(p.id);
    await dispatch();
    const unsub = /\/e\/u\/([\w.-]+)/.exec(mails.at(-1)!.headers["List-Unsubscribe"]!)![1]!;
    const page = await fetch(`${baseUrl()}/e/u/${unsub}`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /cancelar inscri/i);
    assert.equal((await q(`select count(*)::int n from channel_opt_outs where player_id = $1`, [p.id]))[0].n, 0, "GET nao descadastra (scanners abrem links)");
    assert.equal((await fetch(`${baseUrl()}/e/u/${unsub}x`, { method: "POST" })).status, 404);
    const post = await fetch(`${baseUrl()}/e/u/${unsub}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    assert.equal(post.status, 200);
    const [pl] = await q(`select marketing_consent from players where id = $1`, [p.id]);
    assert.equal(pl.marketing_consent.email, false);
    assert.deepEqual((await q(`select channel from channel_opt_outs where player_id = $1`, [p.id])).map((x) => x.channel), ["email"]);
    // o opt-out e autoritativo: a casa reenviar consentimento=true no cadastro nao reativa
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "atualizacao_jogador", occurred_at: ago(0), player_id: p.external_id, marketing_consent: { email: true } });
    const again = await multi(p.id);
    assert.deepEqual([again.status, again.reason], ["suprimida", "opt_out"]);
    assert.ok(r.messageId);
  });

  test("consentimento marketing_consent.email: ausente = sem opt-in; false = opt-out; sem e-mail; cai para o proximo canal", async () => {
    const noConsent = await mk({ marketing_consent: { whatsapp: true } });
    const denied = await mk({ marketing_consent: { whatsapp: true, email: false } });
    const noEmail = await mk({ email: undefined });
    assert.deepEqual(await Promise.all([noConsent, denied, noEmail].map(async (p) => { const r = await multi(p.id); return [r.status, r.reason]; })),
      [["suprimida", "sem_opt_in"], ["suprimida", "opt_out"], ["suprimida", "sem_email"]]);
    // E-mail -> WhatsApp: sem consentimento de e-mail, o WhatsApp (com opt-in) leva a mensagem
    const r = await multi(noConsent.id, { channels: ["email", "whatsapp"] });
    assert.deepEqual([r.channel, r.status], ["whatsapp", "na_fila"]);
    assert.equal((await q(`select count(*)::int n from outbound_messages where id = $1`, [r.messageId]))[0].n, 1);
    // nenhum canal serve: registrado como suprimido no primeiro canal, com motivo unico
    const nobody = await mk({ marketing_consent: {}, email: undefined });
    const n = await multi(nobody.id, { channels: ["email", "webpush"] });
    assert.deepEqual([n.status, n.reason, n.channel], ["suprimida", "sem_canal_disponivel", "email"]);
  });

  test("supressoes de sempre valem para todos os canais: autoexclusao, menor, trava de risco, silencio, casa pausada", async () => {
    const reason = async (p: any, o: Partial<import("../src/channels/channels.service.js").MultiInput> = {}) => { const r = await multi(p.id, o); return [r.status, r.reason]; };
    const se = await mk();
    await q(`update players set self_excluded = true where id = $1`, [se.id]);
    assert.deepEqual(await reason(se), ["suprimida", "autoexcluido"]);
    const minor = await mk({ birth_year: new Date().getUTCFullYear() - 16 });
    assert.deepEqual(await reason(minor), ["suprimida", "menor_de_idade"]);
    const risk = await mk();
    await q(`update players set rg_level = 3 where id = $1`, [risk.id]);
    assert.deepEqual(await reason(risk), ["suprimida", "trava_de_risco"]);
    assert.deepEqual(await reason(risk, { channels: ["webpush", "popup", "email"] }), ["suprimida", "trava_de_risco"], "vale ate com varios canais");
    // silencio (22h-8h no fuso do jogador): adia para o fim do silencio; sem adiar, suprime. Pop-up nao entra no silencio.
    const quiet = new Date(Date.now() + 11 * 60 * MIN);
    const qp = await mk();
    const deferred = await multi(qp.id, { now: quiet });
    assert.equal(deferred.status, "na_fila");
    assert.ok(deferred.scheduledFor.getTime() > quiet.getTime(), "agendada para o fim do silencio");
    assert.equal((await dispatch()).sent, 0, "ainda nao e hora");
    assert.deepEqual(await reason(await mk(), { now: quiet, deferrable: false }), ["suprimida", "silencio"]);
    // casa pausada
    assert.equal((await api(ctx.url, owner, `/automation/pause-all`, { method: "POST", body: JSON.stringify({ reason: "teste" }) })).status, 200);
    assert.deepEqual(await reason(await mk()), ["suprimida", "casa_pausada"]);
    assert.equal((await api(ctx.url, owner, `/automation/resume-all`, { method: "POST" })).status, 200);
  });

  test("limite diario por pessoa soma os canais (e-mail + push + pop-up + WhatsApp)", async () => {
    const p = await mk();
    const a = await multi(p.id);
    const b = await multi(p.id);
    assert.deepEqual([a.status, b.status], ["na_fila", "na_fila"]);
    const c = await multi(p.id);
    assert.deepEqual([c.status, c.reason], ["suprimida", "limite_diario"]);
    // o WhatsApp tambem enxerga as mensagens dos outros canais
    const settings = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
    const wa = await db.withTenant(ctx.a.tenantId, (tx) => outbound.queueMessage(tx, { tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId: p.id, body: { "pt-BR": "oi" }, sourceType: "campaign", deferrable: true }));
    assert.deepEqual([wa.status, wa.reason], ["suprimida", "limite_diario"]);
    // e o inverso: 1 WhatsApp + 1 e-mail ja enchem o limite padrao de 2 entre canais
    const p2 = await mk();
    const w2 = await db.withTenant(ctx.a.tenantId, (tx) => outbound.queueMessage(tx, { tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId: p2.id, body: { "pt-BR": "oi" }, sourceType: "campaign", deferrable: true }));
    assert.equal(w2.status, "na_fila");
    assert.equal((await multi(p2.id)).status, "na_fila");
    assert.equal((await multi(p2.id)).reason, "limite_diario");
    await dispatch();
  });

  test("revalida o limite diário ao despachar uma mensagem já enfileirada", async () => {
    const p = await mk();
    const first = await multi(p.id);
    const second = await multi(p.id);
    assert.deepEqual([first.status, second.status], ["na_fila", "na_fila"]);
    const original = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
    try {
      await q(`update brands set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{whatsappPolicy}', coalesce(settings->'whatsappPolicy', '{}'::jsonb) || '{"dailyCapPerPerson":1}'::jsonb, true) where id = $1`, [brand.id]);
      // A primeira mensagem já consumiu a cota enquanto a segunda aguardava na fila.
      await q(`update channel_messages set status = 'entregue', delivered_at = now() where id = $1`, [first.messageId]);
      const dispatchOne = (ch as unknown as { dispatchOne: (tenantId: string, id: string, now: Date) => Promise<string> }).dispatchOne.bind(ch);
      await dispatchOne(ctx.a.tenantId, second.messageId, new Date());
      const states = await Promise.all([cm(first.messageId), cm(second.messageId)]);
      assert.deepEqual(states.map((m) => m.status), ["entregue", "suprimida"]);
      assert.equal(states[1].suppression_reason, "limite_diario");
    } finally {
      await q(`update brands set settings = $1::jsonb where id = $2`, [JSON.stringify(original), brand.id]);
    }
  });
});

describe("Web Push e pop-up (API publica do site)", () => {
  beforeEach(async () => { await q(`delete from push_subscriptions`); });
  const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
  const subBody = (endpoint = ENDPOINT) => JSON.stringify({ subscription: { endpoint, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } }, userAgent: "UA", language: "pt-BR" });

  test("autenticacao: chave publica + token HMAC do jogador; config devolve a chave VAPID; CORS aberto sem CSRF", async () => {
    const cfg = await site("/config", { headers: hdr() });
    assert.equal(cfg.status, 200);
    const c = await cfg.json();
    assert.deepEqual([c.push.enabled, c.popup.enabled, typeof c.vapidPublicKey], [true, true, "string"]);
    assert.equal((await site("/config")).status, 401, "sem chave");
    assert.equal((await site("/config", { headers: hdr(undefined, "pk_inexistente") })).status, 401);
    const p = await mk();
    for (const [name, token] of [["sem token", undefined], ["lixo", "abc.def"], ["outro segredo", signPlayerToken("outro", brand.publicKey, p.external_id, Math.floor(Date.now() / 1000) + 600)],
      ["expirado", signPlayerToken(brand.secret, brand.publicKey, p.external_id, Math.floor(Date.now() / 1000) - 5)]] as const) {
      assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(token), body: subBody() })).status, 401, name);
    }
    // token da casa B nao serve na casa A (outro tenant)
    const bk = ctx.b.brands[0]!;
    const otherTenantToken = signPlayerToken(bk.secret, bk.publicKey, p.external_id, Math.floor(Date.now() / 1000) + 600);
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(otherTenantToken), body: subBody() })).status, 401);
    const pre = await site("/push/subscribe", { method: "OPTIONS", headers: { origin: "https://casa.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type,authorization,x-brand-key" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "*");
    assert.match(pre.headers.get("access-control-allow-headers")!, /x-brand-key/i);
    // POST do site de outra origem, sem cookie nem cabecalho de CSRF, funciona (e jogador ainda nao cadastrado = 404 para o SDK tentar de novo)
    const unknown = await site("/push/subscribe", { method: "POST", headers: { ...hdr(tokenFor("jogador-que-nao-existe")), origin: "https://casa.example" }, body: subBody() });
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error.code, "player_not_found");
  });

  test("inscricao: valida servico de push, cria/atualiza sem duplicar, nunca guarda endpoint em claro; desligar o canal bloqueia", async () => {
    const p = await mk();
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://evil.example/push/1") })).status, 400, "SSRF: so servicos de push conhecidos");
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: JSON.stringify({ subscription: { endpoint: ENDPOINT } }) })).status, 400);
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody() })).status, 201);
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody() })).status, 201);
    const subs = await q(`select * from push_subscriptions where player_id = $1`, [p.id]);
    assert.equal(subs.length, 1, "mesma inscricao nao duplica");
    assert.ok(!JSON.stringify(subs[0]).includes("abc123"), "endpoint criptografado");
    assert.equal((await q(`select count(*)::int n from player_site_presence where player_id = $1`, [p.id]))[0].n, 1);
    await api(ctx.url, owner, `/brands/${brand.id}/channels/push`, { method: "PUT", body: JSON.stringify({ enabled: false }) });
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/zzz") })).status, 409);
    assert.equal((await site("/config", { headers: hdr() }).then((r) => r.json())).vapidPublicKey, null);
    await api(ctx.url, owner, `/brands/${brand.id}/channels/push`, { method: "PUT", body: JSON.stringify({ enabled: true }) });
  });

  test("envio Web Push: payload com titulo/texto/link rastreado; 'exibida' e 'clicada' pelo token da mensagem", async () => {
    const p = await mk();
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/p1") });
    const r = await multi(p.id, { channels: ["webpush", "email", "whatsapp"] });
    assert.deepEqual([r.channel, r.status], ["webpush", "na_fila"], "primeiro canal da lista que serve");
    const mark = pushes.length;
    assert.equal((await dispatch()).sent, 1);
    const sent = pushes.slice(mark)[0]!;
    assert.deepEqual([sent.payload.title, sent.payload.body.startsWith("Oi Lia"), /\/r\/\w+$/.test(sent.payload.url)], ["Oferta para voce", true, true]);
    assert.equal((await cm(r.messageId)).status, "enviada");
    const tr = (event: string, token = sent.payload.evt) => site("/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, event }) });
    assert.equal((await tr("shown", "falso.token")).status, 401);
    assert.equal((await tr("shown")).status, 200);
    let row = await cm(r.messageId);
    assert.deepEqual([row.status, !!row.opened_at, !!row.delivered_at, row.clicked_at], ["entregue", true, true, null]);
    assert.equal((await tr("clicked")).status, 200);
    row = await cm(r.messageId);
    assert.ok(row.clicked_at);
  });

  test("410/404 remove a inscricao expirada; sem inscricao valida cai para o proximo canal (e-mail)", async () => {
    const p = await mk();
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/gone") });
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/ok") });
    pushFail = { "https://fcm.googleapis.com/fcm/send/gone": 410 };
    const r1 = await multi(p.id, { channels: ["webpush", "email"] });
    await dispatch();
    assert.equal((await cm(r1.messageId)).status, "enviada", "um navegador aceitou");
    const left = await q(`select endpoint_enc from push_subscriptions where player_id = $1`, [p.id]);
    assert.deepEqual(left.map((s) => crypto.decrypt(s.endpoint_enc)), ["https://fcm.googleapis.com/fcm/send/ok"], "so a expirada (410) foi removida");
    // agora o unico navegador tambem expira: falha no push e cai para o e-mail
    pushFail = { "https://fcm.googleapis.com/fcm/send/ok2": 404 };
    const p2 = await mk();
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p2.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/ok2") });
    const r2 = await multi(p2.id, { channels: ["webpush", "email"] });
    const mark = mails.length;
    await dispatch();
    assert.equal((await q(`select count(*)::int n from push_subscriptions where player_id = $1`, [p2.id]))[0].n, 0);
    const first = await cm(r2.messageId);
    assert.deepEqual([first.status, first.failed_reason?.startsWith("404")], ["falhou", true]);
    const fb = (await q(`select * from channel_messages where player_id = $1 and channel = 'email'`, [p2.id]))[0];
    assert.ok(fb, "e-mail criado como fallback");
    if (fb.status === "na_fila") await dispatch();
    assert.ok(mails.length > mark && (await cm(fb.id)).status === "entregue", "e-mail enviado");
    pushFail = {};
  });

  test("falhas repetidas (nao 410) removem a inscricao so depois do limite", async () => {
    const p = await mk();
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/flaky") });
    pushFail = { "https://fcm.googleapis.com/fcm/send/flaky": 500 };
    for (let i = 1; i < T.PUSH_MAX_FAILURES; i++) {
      await q(`update channel_messages set status = 'cancelada' where player_id = $1`, [p.id]);
      await q(`delete from channel_messages where player_id = $1`, [p.id]);
      await multi(p.id, { channels: ["webpush"] });
      await dispatch();
      assert.equal((await q(`select failure_count from push_subscriptions where player_id = $1`, [p.id]))[0].failure_count, i);
    }
    await q(`delete from channel_messages where player_id = $1`, [p.id]);
    await multi(p.id, { channels: ["webpush"] });
    await dispatch();
    assert.equal((await q(`select count(*)::int n from push_subscriptions where player_id = $1`, [p.id]))[0].n, 0);
    pushFail = {};
  });

  test("pop-up: so para quem foi visto no site; proxima mensagem uma vez; exibida e clicada; expira", async () => {
    const p = await mk();
    const none = await multi(p.id, { channels: ["popup"] });
    assert.deepEqual([none.status, none.reason], ["suprimida", "sem_presenca_site"]);
    const next = (token = tokenFor(p.external_id)) => site("/popup/next", { headers: hdr(token) });
    assert.equal((await next()).status, 200, "buscar marca presenca");
    assert.deepEqual(await (await next()).json(), { message: null });
    const r = await multi(p.id, { channels: ["popup", "email"], linkUrl: "https://casa.example/bonus" });
    assert.deepEqual([r.channel, r.status], ["popup", "na_fila"]);
    assert.equal((await dispatch()).sent, 0, "pop-up nao sai pelo agendador");
    const m = (await (await next()).json()).message;
    assert.deepEqual([m.title, m.body.startsWith("Oi Lia"), /\/r\/\w+$/.test(m.url)], ["Oferta para voce", true, true]);
    assert.deepEqual(await (await next()).json(), { message: null }, "nao volta em outra pagina");
    assert.equal((await cm(r.messageId)).status, "enviada");
    assert.equal((await site("/track", { method: "POST", headers: hdr(), body: JSON.stringify({ token: m.token, event: "shown" }) })).status, 200);
    assert.equal((await site("/track", { method: "POST", headers: hdr(), body: JSON.stringify({ token: m.token, event: "clicked" }) })).status, 200);
    const row = await cm(r.messageId);
    assert.deepEqual([row.status, !!row.opened_at, !!row.clicked_at], ["entregue", true, true]);
    // outra pessoa nao enxerga a mensagem; expirada nao aparece; suprimida depois de entrar na fila (autoexclusao) nao aparece
    const q2 = await mk();
    await next(tokenFor(q2.external_id));
    const r2 = await multi(q2.id, { channels: ["popup"] });
    await q(`update channel_messages set expires_at = now() - interval '1 minute' where id = $1`, [r2.messageId]);
    assert.deepEqual(await (await next(tokenFor(q2.external_id))).json(), { message: null });
    assert.equal((await cm(r2.messageId)).status, "expirada");
    const q3 = await mk();
    await next(tokenFor(q3.external_id));
    const r3 = await multi(q3.id, { channels: ["popup"] });
    await q(`update players set self_excluded = true where id = $1`, [q3.id]);
    assert.deepEqual(await (await next(tokenFor(q3.external_id))).json(), { message: null });
    assert.deepEqual([(await cm(r3.messageId)).status, (await cm(r3.messageId)).suppression_reason], ["suprimida", "autoexcluido"]);
  });

  test("opt-out pelo site (central de preferencias) por canal; nova inscricao no navegador desfaz o opt-out do Web Push", async () => {
    const p = await mk();
    await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/pref") });
    assert.equal((await site("/optout", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: JSON.stringify({ channel: "webpush" }) })).status, 200);
    assert.equal((await q(`select count(*)::int n from push_subscriptions where player_id = $1`, [p.id]))[0].n, 0);
    const r = await multi(p.id, { channels: ["webpush"] });
    assert.deepEqual([r.status, r.reason], ["suprimida", "opt_out"]);
    assert.equal((await site("/push/subscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: subBody("https://fcm.googleapis.com/fcm/send/pref") })).status, 201);
    assert.equal((await multi(p.id, { channels: ["webpush"] })).status, "na_fila");
    assert.equal((await site("/optout", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: JSON.stringify({ channel: "sms" }) })).status, 400);
  });
});

describe("reguas e campanhas multicanal", () => {
  const defn = (over: Record<string, unknown> = {}) => ({
    trigger: { type: "cadastro" }, steps: [{ type: "esperar", minutes: 1 }, { type: "mensagem", body: { "pt-BR": "Oi {nome}!" }, subject: { "pt-BR": "Bem-vindo" }, channels: ["email", "whatsapp"], ...over }],
  });
  const mkJourney = async (name: string, d: unknown) => {
    const r = await api(ctx.url, owner, `/brands/${brand.id}/journeys`, { method: "POST", body: JSON.stringify({ name, definition: d }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await api(ctx.url, owner, `/journeys/${r.body.id}/activate`, { method: "POST", body: "{}" })).status, 200);
    return r.body.id as string;
  };

  test("regua: canais em ordem (E-mail -> WhatsApp) e 'somente canais gratis'; definicoes invalidas recusadas", async () => {
    const bad = (d: unknown) => api(ctx.url, owner, `/brands/${brand.id}/journeys`, { method: "POST", body: JSON.stringify({ name: "x", definition: d }) });
    assert.equal((await bad(defn({ channels: ["whatsapp"], freeOnly: true }))).status, 400, "somente gratis sem canal gratis");
    assert.equal((await bad(defn({ channels: ["email", "email"] }))).status, 400, "canal repetido");
    assert.equal((await bad(defn({ channels: ["telegram"] }))).status, 400);
    assert.equal((await bad(defn({ channels: ["whatsapp"], emailTemplateId: "6f1c2c1e-0000-4000-8000-000000000000" }))).status, 400, "modelo de e-mail exige o canal email");
    assert.equal((await bad(defn({ channels: ["email"], emailTemplateId: "6f1c2c1e-0000-4000-8000-000000000000" }))).status, 400, "modelo inexistente");

    const jid = await mkJourney("Boas-vindas multicanal", defn());
    const jfree = await mkJourney("Boas-vindas gratis", defn({ freeOnly: true }));
    const withEmail = await mk();
    const waOnly = await mk({ marketing_consent: { whatsapp: true } });
    for (const p of [withEmail, waOnly]) {
      const [run] = await q(`select count(*)::int n from journey_runs where player_id = $1`, [p.id]);
      assert.equal(run.n, 2);
    }
    await journeys.runDue(ctx.a.tenantId, new Date(Date.now() + 5 * MIN));
    const chOf = async (p: any, j: string) => ({
      email: (await q(`select status, suppression_reason from channel_messages where player_id = $1 and source_id = $2 and channel = 'email'`, [p.id, j])),
      wa: (await q(`select status, suppression_reason from outbound_messages where player_id = $1 and source_id = $2`, [p.id, j])),
    });
    // com e-mail: o e-mail leva (ordem de preferencia); o WhatsApp nao e usado
    let r = await chOf(withEmail, jid);
    assert.deepEqual([r.email.length, r.wa.length], [1, 0]);
    // sem consentimento de e-mail: cai para o WhatsApp (BM paga) na regua normal ...
    r = await chOf(waOnly, jid);
    assert.deepEqual([r.email.length, r.wa.length], [0, 1]);
    // ... mas na regua "somente gratis" o WhatsApp nunca entra: fica registrado como suprimido no e-mail
    r = await chOf(waOnly, jfree);
    assert.deepEqual([r.wa.length, r.email.map((x) => x.suppression_reason)], [0, ["sem_opt_in"]]);
  });

  test("campanha: canais + 'somente gratis'; relatorio por canal com enviados, abertos, clicados, depositaram e custo", async () => {
    const tag = uid("mc");
    const withEmail = [await mk(), await mk(), await mk()];
    const waOnly = [await mk({ marketing_consent: { whatsapp: true } }), await mk({ marketing_consent: { whatsapp: true } })];
    for (const p of [...withEmail, ...waOnly]) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    const create = (message: Record<string, unknown>) => api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "Multicanal", filters: { tags: [tag] }, controlPct: 0, message }) });
    assert.equal((await create({ body: { "pt-BR": "x" }, channels: ["whatsapp"], freeOnly: true })).status, 400);
    assert.equal((await create({ body: { "pt-BR": "x" }, channels: ["email"], emailTemplateId: "6f1c2c1e-0000-4000-8000-000000000000" })).status, 400);
    const c = await create({ body: { "pt-BR": "Oi {nome}, {link}" }, subject: { "pt-BR": "Oferta" }, linkUrl: "https://casa.example/promo", channels: ["email", "whatsapp"] });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const s = await api(ctx.url, owner, `/campaigns/${c.body.id}/send`, { method: "POST" });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual([s.body.status, s.body.recipients, s.body.queued, s.body.suppressed], ["concluida", 5, 5, 0]);
    assert.equal((await q(`select count(*)::int n from channel_messages where campaign_id = $1 and channel = 'email' and status = 'entregue'`, [c.body.id]))[0].n, 3, "e-mails ja enviados");
    assert.equal((await q(`select count(*)::int n from outbound_messages where campaign_id = $1`, [c.body.id]))[0].n, 2, "so quem nao tem e-mail vai pelo WhatsApp");
    // o jogador 0 abre e clica; o 1 deposita depois do envio
    const [m0] = await q(`select id from channel_messages where campaign_id = $1 and player_id = $2`, [c.body.id, withEmail[0].id]);
    await ch.emailOpened(signEventToken("open", ctx.a.tenantId, m0.id));
    const [lk] = await q(`select code from tracked_links where channel_message_id = $1`, [m0.id]);
    await fetch(`${baseUrl()}/r/${lk.code}`, { redirect: "manual" });
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(0), player_id: withEmail[1].external_id, transaction_id: uid("t"), amount: "50.00", currency: "BRL" });

    const rep = (await api(ctx.url, owner, `/campaigns/${c.body.id}/channels-report`)).body;
    const by = (n: string) => rep.channels.find((x: any) => x.channel === n);
    assert.deepEqual([by("email").paid, by("email").total, by("email").sent, by("email").delivered, by("email").opened, by("email").clicked, by("email").depositors, by("email").cost],
      [false, 3, 3, 3, 1, 1, 1, 0]);
    assert.ok(Number(by("email").depositedBase) > 0);
    assert.deepEqual([by("whatsapp").paid, by("whatsapp").total, by("whatsapp").depositors], [true, 2, 0]);
    assert.ok(!by("webpush") && !by("popup"));
    const full = (await api(ctx.url, owner, `/campaigns/${c.body.id}/report`)).body;
    assert.equal(full.channels.length, 2, "relatorio da campanha traz o resumo por canal");
    const brandRep = (await api(ctx.url, owner, `/brands/${brand.id}/channels/report?days=7`)).body;
    assert.ok(brandRep.channels.find((x: any) => x.channel === "email").total >= 3);
    assert.equal((await api(ctx.url, agent, `/campaigns/${c.body.id}/channels-report`)).status, 403);

    // somente canais gratis: o WhatsApp nunca e usado; quem nao tem e-mail fica suprimido (sem custo)
    const tag2 = uid("mc");
    const mix = [await mk(), await mk({ marketing_consent: { whatsapp: true } })];
    for (const p of mix) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag2] }) });
    const f = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "Gratis", filters: { tags: [tag2] }, controlPct: 0, message: { body: { "pt-BR": "Oi" }, channels: ["email", "whatsapp"], freeOnly: true } }) });
    const fs = await api(ctx.url, owner, `/campaigns/${f.body.id}/send`, { method: "POST" });
    assert.deepEqual([fs.body.queued, fs.body.suppressed], [1, 1]);
    assert.equal((await q(`select count(*)::int n from outbound_messages where campaign_id = $1`, [f.body.id]))[0].n, 0);
  });
});

describe("tabela de precos da BM e progresso da campanha", () => {
  test("conectar BM preenche a tabela padrao da Meta com aviso; editavel", async () => {
    const r = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "BM Precos", wabaId: "7770001112", simulated: true }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.pricing.currency, "USD");
    assert.deepEqual([r.body.pricing.rates.marketing.BR, r.body.pricing.rates.utility.BR, r.body.pricing.rates.marketing["*"], r.body.pricing.rates.utility["*"]], [0.0625, 0.0068, 0.0604, 0.0077]);
    assert.match(r.body.pricingNotice, /confira a tabela oficial da Meta/i);
    const d = (await api(ctx.url, owner, `/wa/bms/${r.body.id}/dashboard`)).body;
    assert.ok(d.alerts.some((a: any) => a.code === "pricing_default" && /oficial da Meta/.test(a.message)));
    assert.ok(!d.alerts.some((a: any) => a.code === "pricing_missing"));
    assert.deepEqual(d.campaigns, []);
    const edit = await api(ctx.url, owner, `/wa/bms/${r.body.id}/pricing`, { method: "PUT", body: JSON.stringify({ currency: "USD", rates: { marketing: { "*": 0.07, BR: 0.07 } } }) });
    assert.equal(edit.body.pricing.rates.marketing.BR, 0.07);
    assert.equal(edit.body.pricingNotice, null, "depois de editada nao e mais a tabela padrao");
  });
});

describe("V11: regressoes de seguranca dos canais", () => {
  const FCM = (n: string) => `https://fcm.googleapis.com/fcm/send/v11-${n}`;
  const keys = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
  const subscribe = (token: string, endpoint: string) => site("/push/subscribe", { method: "POST", headers: hdr(token), body: JSON.stringify({ subscription: { endpoint, keys } }) });
  const ownerEmail = () => ctx.a.users.find((u) => u.role === "owner")!.email;
  before(async () => { await api(ctx.url, owner, `/brands/${brand.id}/channels/push`, { method: "PUT", body: JSON.stringify({ enabled: true }) }); });

  test("V11-4: SMTP interno, IPv6/mapeado/CGNAT/metadados e portas fora da lista sao recusados", async () => {
    for (const host of ["127.1", "2130706433", "localhost.", "100.64.0.1", "100.100.100.200", "192.0.0.192", "168.63.129.16", "[::1]", "::ffff:127.0.0.1", "fd00::1", "fe80::1"]) {
      const r = await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host, port: 587, fromEmail: "a@casa.example" }) });
      assert.equal(r.status, 400, host);
    }
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "brand", host: "smtp.casa.example", port: 6379, fromEmail: "a@casa.example" }) })).status, 400, "porta 6379");
  });

  test("V11-5: no maximo 5 inscricoes por jogador (descarta as mais antigas) e envio em paralelo", async () => {
    const p = await mk();
    for (let i = 1; i <= 8; i++) { assert.equal((await subscribe(tokenFor(p.external_id), FCM(`cap${i}`))).status, 201); await new Promise((r) => setTimeout(r, 5)); }
    const subs = await q(`select endpoint_enc from push_subscriptions where player_id = $1`, [p.id]);
    assert.equal(subs.length, 5);
    const ends = subs.map((s) => crypto.decrypt(s.endpoint_enc)).sort();
    assert.deepEqual(ends, [4, 5, 6, 7, 8].map((i) => FCM(`cap${i}`)).sort(), "ficam as mais recentes");
    // envio concorrente: 5 inscricoes lentas terminam bem antes do tempo serial
    const orig = T.channelTransports.sendPush;
    let running = 0, peak = 0;
    T.channelTransports.sendPush = async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 80)); running--; return { statusCode: 201 }; };
    try {
      await multi(p.id, { channels: ["webpush"] });
      const t0 = Date.now();
      assert.equal((await dispatch()).sent, 1);
      assert.ok(peak > 1, `paralelo (pico ${peak})`);
      assert.ok(peak <= 4, "concorrencia limitada");
      assert.ok(Date.now() - t0 < 5 * 80, "mais rapido que o envio em serie");
    } finally { T.channelTransports.sendPush = orig; }
  });

  test("V11-10: endpoint ja inscrito nao muda de jogador (409) e continua no dono original", async () => {
    const a = await mk();
    const b = await mk();
    assert.equal((await subscribe(tokenFor(a.external_id), FCM("own"))).status, 201);
    const r = await subscribe(tokenFor(b.external_id), FCM("own"));
    assert.equal(r.status, 409);
    assert.equal((await q(`select count(*)::int n from push_subscriptions where player_id = $1`, [b.id]))[0].n, 0);
    assert.equal((await q(`select count(*)::int n from push_subscriptions where player_id = $1`, [a.id]))[0].n, 1);
    assert.equal((await subscribe(tokenFor(a.external_id), FCM("own"))).status, 201, "o dono pode renovar");
  });

  test("V11-6: limite do site por chave+IP (antes de qualquer consulta ao banco)", async () => {
    process.env.SITE_RATE_PER_MINUTE = "5";
    try {
      const many: number[] = [];
      for (let i = 0; i < 40; i++) many.push((await site("/config", { headers: { "x-brand-key": `pk_aleatoria_${i}_${Date.now()}` } })).status);
      assert.ok(many.includes(429), "o teto por IP vale mesmo trocando a chave a cada requisicao");
      assert.equal(many.at(-1), 429);
    } finally { delete process.env.SITE_RATE_PER_MINUTE; }
  });

  test("V11-7: e-mail de teste so para usuario da casa; remetente da instancia e fixo", async () => {
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "instance", fromEmail: "ceo@banco.example" }) })).status, 200);
    const bad = await api(ctx.url, owner, `/brands/${brand.id}/channels/email/test`, { method: "POST", body: JSON.stringify({ to: "vitima@externo.example" }) });
    assert.equal(bad.status, 400);
    const mark = mails.length;
    const ok = await api(ctx.url, owner, `/brands/${brand.id}/channels/email/test`, { method: "POST", body: JSON.stringify({ to: ownerEmail() }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const sent = mails.slice(mark)[0]!;
    assert.ok(!sent.from.includes("banco.example"), sent.from);
    assert.ok(sent.from.includes((await import("../src/config.js")).config.mailFrom), sent.from);
  });

  test("V11-8: token vale no maximo 24h e e revogado por versao", async () => {
    const now = Math.floor(Date.now() / 1000);
    assert.equal(verifyPlayerToken("s", "pk", signPlayerToken("s", "pk", "x", now + 2 * 86_400), now).ok, false, "2 dias recusado");
    assert.equal(verifyPlayerToken("s", "pk", signPlayerToken("s", "pk", "x", now + 23 * 3600), now).ok, true);
    const p = await mk();
    assert.equal((await site("/push/unsubscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: JSON.stringify({ endpoint: FCM("rev") }) })).status, 200);
    const rev = await api(ctx.url, owner, `/brands/${brand.id}/channels/site-tokens/${p.external_id}/revoke`, { method: "POST" });
    assert.equal(rev.status, 200, JSON.stringify(rev.body));
    assert.equal(rev.body.version, 1);
    const old = await site("/push/unsubscribe", { method: "POST", headers: hdr(tokenFor(p.external_id)), body: JSON.stringify({ endpoint: FCM("rev") }) });
    assert.equal(old.status, 401, "token antigo revogado");
    const fresh = signPlayerToken(brand.secret, brand.publicKey, p.external_id, now + 600, 1);
    assert.equal((await site("/push/unsubscribe", { method: "POST", headers: hdr(fresh), body: JSON.stringify({ endpoint: FCM("rev") }) })).status, 200);
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/channels/site-tokens/${p.external_id}/revoke`, { method: "POST" })).status, 403);
  });

  test("T34: missao usa comprovante assinado, concede idempotente e bloqueia autoexclusao/risco", async () => {
    const bonus = await api(ctx.url, owner, `/brands/${brand.id}/bonuses`, { method: "POST", body: JSON.stringify({ name: "Bônus da missão", type: "outro", value: "10 créditos", amount: "10", amountCurrency: "BRL", active: true }) });
    assert.equal(bonus.status, 201, JSON.stringify(bonus.body));
    const mission = await api(ctx.url, owner, "/free-missions", { method: "POST", body: JSON.stringify({
      brandId: brand.id,
      title: { "pt-BR": "Proteja sua conta", en: "Secure your account", "zh-CN": "保护账户", es: "Proteja su cuenta" },
      description: { "pt-BR": "Conclua a verificação de segurança.", en: "Complete the security check.", "zh-CN": "完成安全验证。", es: "Complete la verificación de seguridad." },
      task: "secure_account", bonusId: bonus.body.id, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      totalBudget: 100, playerBudget: 20, maxGrants: 3, controlPct: 0, active: true,
    }) });
    assert.equal(mission.status, 201, JSON.stringify(mission.body));
    const p = await mk();
    const before = await site("/missions", { headers: hdr(tokenFor(p.external_id)) });
    assert.equal(before.status, 200);
    assert.equal((await before.json() as any[]).find((x) => x.id === mission.body.id).status, "started");
    const signed = signPlayerToken(brand.secret, brand.publicKey, p.external_id, Math.floor(Date.now() / 1000) + 3600, 0, ["secure_account"]);
    const path = `/missions/${mission.body.id}/complete`;
    const first = await site(path, { method: "POST", headers: hdr(signed), body: JSON.stringify({}) });
    const repeat = await site(path, { method: "POST", headers: hdr(signed), body: JSON.stringify({}) });
    const firstResult = await first.json() as any;
    assert.equal(first.status, 200, JSON.stringify(firstResult));
    assert.equal(firstResult.status, "granted", JSON.stringify(firstResult));
    assert.equal((await repeat.json() as any).duplicate, true);
    assert.equal((await q(`select count(*)::int as n from bonus_grants where brand_id=$1 and player_id=$2 and bonus_grant_id like 'mission:%'`, [brand.id, p.id]))[0].n, 1);

    const excluded = await mk();
    await q(`update players set self_excluded=true,rg_level=3 where id=$1`, [excluded.id]);
    await site("/missions", { headers: hdr(tokenFor(excluded.external_id)) });
    const excludedToken = signPlayerToken(brand.secret, brand.publicKey, excluded.external_id, Math.floor(Date.now() / 1000) + 3600, 0, ["secure_account"]);
    const denied = await site(path, { method: "POST", headers: hdr(excludedToken), body: JSON.stringify({}) });
    assert.deepEqual(await denied.json(), { status: "blocked", reason: "autoexcluido", granted: false });
    assert.equal((await q(`select count(*)::int as n from bonus_grants where brand_id=$1 and player_id=$2`, [brand.id, excluded.id]))[0].n, 0);
  });

  test("T43: inbox de regua usa token do jogador, consentimento, RG, leitura, expiração e custo zero", async () => {
    const p = await mk({ marketing_consent: { whatsapp: true, email: true, inbox: true } });
    assert.equal(p.marketing_consent.inbox, true, "o evento de cadastro deve persistir consentimento do inbox");
    const queued = await multi(p.id, { channels: ["inbox"], sourceType: "journey", body: { "pt-BR": "Mensagem da regua", en: "Journey message" }, subject: { "pt-BR": "Aviso", en: "Notice" } });
    assert.deepEqual([queued.channel, queued.status], ["inbox", "entregue"], JSON.stringify(queued));
    const row = await cm(queued.messageId);
    assert.equal(row.cost, "0.000000");
    assert.equal(row.currency, null);
    assert.ok(row.delivered_at);
    assert.ok(row.expires_at > new Date());

    const token = tokenFor(p.external_id);
    const listed = await site("/inbox", { headers: hdr(token) });
    assert.equal(listed.status, 200, await listed.clone().text());
    const items = (await listed.json() as any).items;
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].title, items[0].body, items[0].isRead, items[0].isOffer], ["Aviso", "Mensagem da regua", false, true]);

    const wrongPlayer = await mk({ marketing_consent: { inbox: true } });
    const wrong = await site(`/inbox/${queued.messageId}/read`, { method: "POST", headers: hdr(tokenFor(wrongPlayer.external_id)), body: "{}" });
    assert.equal(wrong.status, 404, "outro jogador não pode marcar a mensagem como lida");
    const read = await site(`/inbox/${queued.messageId}/read`, { method: "POST", headers: hdr(token), body: "{}" });
    assert.equal(read.status, 200, await read.clone().text());
    assert.ok((await read.json() as any).readAt);
    assert.equal(((await (await site("/inbox", { headers: hdr(token) })).json() as any).items[0]).isRead, true);

    await q(`update players set self_excluded=false,self_excluded_until=now()+interval '1 hour' where id=$1`, [p.id]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "autoexclusão temporária esconde conteúdo existente");
    assert.equal((await site(`/inbox/${queued.messageId}/read`, { method: "POST", headers: hdr(token), body: "{}" })).status, 403);
    const excludedQueue = await multi(p.id, { channels: ["inbox"], sourceType: "journey" });
    assert.equal(excludedQueue.reason, "autoexcluido", "autoexclusão bloqueia novas mensagens");

    await q(`update players set self_excluded_until=null,responsible_pause_active=true where id=$1`, [p.id]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "pausa responsável esconde conteúdo existente");
    assert.equal((await multi(p.id, { channels: ["inbox"], sourceType: "journey" })).reason, "trava_de_risco");

    await q(`update players set responsible_pause_active=false,risk_score=80 where id=$1`, [p.id]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "risco atual esconde conteúdo existente");
    assert.equal((await multi(p.id, { channels: ["inbox"], sourceType: "journey" })).reason, "trava_de_risco");
    await q(`update players set risk_score=0 where id=$1`, [p.id]);

    await q(`update players set rg_level=2 where id=$1`, [p.id]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "RG2 esconde a caixa mesmo sem hold");
    const blockedRead = await site(`/inbox/${queued.messageId}/read`, { method: "POST", headers: hdr(token), body: "{}" });
    assert.equal(blockedRead.status, 403);
    await q(`update players set rg_level=0,marketing_consent=marketing_consent || '{"inbox":false}'::jsonb where id=$1`, [p.id]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "retirada de consentimento oculta conteúdo existente");
    await q(`update players set marketing_consent=marketing_consent || '{"inbox":true}'::jsonb where id=$1`, [p.id]);
    await q(`update channel_messages set expires_at=now()-interval '1 second' where id=$1`, [queued.messageId]);
    assert.deepEqual((await (await site("/inbox", { headers: hdr(token) })).json() as any).items, [], "mensagem expirada não é exposta");
    assert.equal((await site(`/inbox/${queued.messageId}/read`, { method: "POST", headers: hdr(token), body: "{}" })).status, 404, "mensagem expirada não pode ser marcada como lida");
  });
});
