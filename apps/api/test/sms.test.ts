/**
 * Canal SMS (provedor do dono): segmentos GSM-7/UCS-2, tabela de custo e estimativa, Twilio/Vonage/HTTP generico (servidor falso),
 * credenciais cifradas, opt-out (PARAR/STOP e lista), silencio e teto diario compartilhados, recibos por webhook assinado.
 * Tambem cobre o contato de suporte por instalacao.
 */
process.env.SMS_ALLOW_PRIVATE_HOSTS = "1";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { signPayload } from "@crm/shared";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";
import { config } from "../src/config.js";
import { smsLength } from "../src/channels/sms/segments.js";
import { estimateSms, rateFor } from "../src/channels/sms/cost.js";
import { isSmsOptOutText, normalizeSmsEvents, twilioSignature, verifyTwilioSignature } from "../src/channels/sms/sms.service.js";
import { renderHttpBody, jsonPath } from "../src/channels/sms/providers.js";
import { normalizeSupportPhone, normalizeTelegram } from "../src/support/support.service.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let ch: import("../src/channels/channels.service.js").ChannelsService;
let db: import("../src/db/db.service.js").DbService;
let crypto: import("../src/common/crypto.service.js").CryptoService;
const q = (sqlText: string, params: unknown[] = []) => ownerQuery(ctx.a.tenantId, sqlText, params);
const put = (path: string, body: unknown, cookie = owner) => api(ctx.url, cookie, path, { method: "PUT", body: JSON.stringify(body) });
const post = (path: string, body: unknown = {}, cookie = owner) => api(ctx.url, cookie, path, { method: "POST", body: JSON.stringify(body) });

// ---- provedor de SMS falso
let mock: Server;
let mockUrl = "";
const sent: { path: string; headers: Record<string, any>; raw: string }[] = [];
let respond: (path: string) => { status: number; body: unknown } = (path) =>
  path.includes("Messages.json") ? { status: 201, body: { sid: `SM${sent.length}`, status: "queued" } }
  : path.includes("/sms/json") ? { status: 200, body: { messages: [{ status: "0", "message-id": `VG${sent.length}` }] } }
  : { status: 200, body: { data: { id: `GEN${sent.length}`, ok: true } } };

before(async () => {
  mock = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      sent.push({ path: req.url ?? "", headers: req.headers, raw });
      const r = respond(req.url ?? "");
      res.writeHead(r.status, { "content-type": "application/json" });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => mock.listen(0, "127.0.0.1", r));
  mockUrl = `http://127.0.0.1:${(mock.address() as { port: number }).port}`;

  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands[0]!;
  const T = await import("../src/channels/channels.service.js");
  ch = ctx.app.get(T.ChannelsService);
  db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
  crypto = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
  T.channelTransports.sendMail = async () => ({ accepted: true, id: "m1" });
  assert.equal((await api(ctx.url, owner, `/brands/${brand.id}`, { method: "PATCH", body: JSON.stringify({ settings: { timezone: noonZone() } }) })).status, 200);
});
after(async () => { await ctx?.close(); mock?.close(); });

function noonZone(): string {
  let off = 12 - new Date().getUTCHours();
  if (off > 14) off -= 24;
  if (off < -12) off += 24;
  return off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
}
let phoneSeq = 0;
async function mk(over: Record<string, unknown> = {}) {
  const ext = uid("sms");
  await sendEvents(ctx.url, brand, {
    event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: ext, name: "Lia Souza", country: "BR", language: "pt-BR",
    phone: `+55119${String(50_000_000 + ++phoneSeq * 7919).slice(-8)}`, email: `${ext}@mail.test`, marketing_consent: { whatsapp: true, email: true, sms: true }, ...over,
  });
  const [p] = await q(`select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return p;
}
async function multi(playerId: string, o: Record<string, unknown> = {}) {
  const settings = (await q(`select settings from brands where id = $1`, [brand.id]))[0].settings;
  return db.withTenant(ctx.a.tenantId, (tx) => ch.queueMulti(tx, {
    tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId, channels: ["sms"], body: { "pt-BR": "Oi {nome}, novidade no app" }, sourceType: "campaign", deferrable: true, ...o,
  } as any));
}
const twilioCfg = (over: Record<string, unknown> = {}) => ({ enabled: true, provider: "twilio", senderId: "+15005550006", twilio: { accountSid: "ACtest123", authToken: "TOKEN-SECRETO-9999", apiBase: mockUrl }, ...over });

describe("pecas puras", () => {
  test("segmentos: GSM-7 (160/153), extensao vale 2, UCS-2 (70/67) e emoji", () => {
    assert.deepEqual([smsLength("a".repeat(160)).segments, smsLength("a".repeat(160)).encoding], [1, "GSM-7"]);
    assert.equal(smsLength("a".repeat(161)).segments, 2);
    assert.equal(smsLength("a".repeat(306)).segments, 2);
    assert.equal(smsLength("a".repeat(307)).segments, 3);
    assert.equal(smsLength("{".repeat(80)).segments, 1, "80 x 2 = 160 septetos");
    assert.equal(smsLength("{".repeat(81)).segments, 2);
    assert.equal(smsLength("€").units, 2);
    const ucs = smsLength("ação " + "a".repeat(65));
    assert.deepEqual([ucs.encoding, ucs.units, ucs.segments], ["UCS-2", 70, 1]);
    assert.equal(smsLength("ação " + "a".repeat(66)).segments, 2);
    assert.equal(smsLength("x".repeat(134) + "ç").segments, 3, "UCS-2 multiparte: 67 por parte");
    assert.equal(smsLength("你好，欢迎").encoding, "UCS-2");
    assert.equal(smsLength("oi 😀").units, 5, "emoji = 2 unidades UTF-16");
    assert.deepEqual([smsLength("").segments, smsLength("").units], [0, 0]);
  });

  test("estimativa de custo: pior caso de segmentos x preco do pais; falta de preco aparece", () => {
    const rates = { BR: { currency: "USD", pricePerSegment: 0.05 }, "*": { currency: "USD", pricePerSegment: 0.1 }, PH: { currency: "PHP", pricePerSegment: 2 } };
    assert.equal(rateFor(rates, "br")!.pricePerSegment, 0.05);
    assert.equal(rateFor(rates, "AR")!.pricePerSegment, 0.1, "cai no padrao *");
    assert.equal(rateFor({ BR: rates.BR }, "AR"), null);
    const e = estimateSms({ texts: { "pt-BR": "a".repeat(200), en: "short" }, recipients: [{ country: "BR", n: 100 }, { country: "PH", n: 10 }, { country: null, n: 5 }], rates });
    assert.equal(e.segments, 2);
    assert.equal(e.byCountry[0]!.cost, 10); // 100 x 2 x 0,05
    assert.equal(e.byCountry[1]!.cost, 40); // 10 x 2 x 2 PHP
    assert.equal(e.byCountry[2]!.cost, 1); // desconhecido -> padrao 0,10
    assert.deepEqual(e.totals.sort((a, b) => a.currency.localeCompare(b.currency)), [{ currency: "PHP", cost: 40 }, { currency: "USD", cost: 11 }]);
    assert.deepEqual(estimateSms({ texts: { en: "x" }, recipients: [{ country: "AR", n: 3 }], rates: { BR: rates.BR } }).missingRates, ["AR"]);
  });

  test("palavras de opt-out (PARAR/STOP/退订...) e normalizacao dos recibos de varios provedores", () => {
    for (const t of ["PARAR", "stop", " Stop. ", "sair!", "Não quero", "unsubscribe", "退订", "cancel"]) assert.ok(isSmsOptOutText(t), t);
    for (const t of ["parar de jogar nao", "oi", "stopwatch", "quero mais"]) assert.ok(!isSmsOptOutText(t), t);
    assert.deepEqual(normalizeSmsEvents({ id: "a", status: "delivered" }), [{ kind: "receipt", id: "a", status: "delivered", error: undefined }]);
    assert.equal((normalizeSmsEvents({ MessageSid: "SM1", MessageStatus: "undelivered" })[0] as any).status, "failed");
    assert.equal((normalizeSmsEvents({ "message-id": "V1", status: "DELIVRD" })[0] as any).status, "delivered");
    assert.deepEqual(normalizeSmsEvents({ type: "inbound", from: "+5511999990000", text: "PARAR" }), [{ kind: "inbound", from: "+5511999990000", text: "PARAR" }]);
    assert.deepEqual(normalizeSmsEvents({ events: [{ id: "1", status: "sent" }, { lixo: true }] }).length, 1);
  });

  test("HTTP generico: variaveis escapadas por tipo de conteudo e caminho de sucesso", () => {
    assert.equal(renderHttpBody('{"to":"{to}","text":"{text}"}', { to: "+55", text: 'ola "mundo"\nok' }, "application/json"), '{"to":"+55","text":"ola \\"mundo\\"\\nok"}');
    assert.equal(renderHttpBody("to={to}&text={text}", { to: "+55", text: "a b&c" }, "application/x-www-form-urlencoded"), "to=%2B55&text=a%20b%26c");
    assert.equal(jsonPath({ a: { b: [{ c: 7 }] } }, "a.b.0.c"), 7);
    assert.equal(jsonPath({ a: 1 }, "x.y"), undefined);
  });

  test("suporte: normaliza WhatsApp e Telegram", () => {
    assert.equal(normalizeSupportPhone("+55 (11) 99999-0000"), "5511999990000");
    assert.equal(normalizeTelegram("https://t.me/meu_suporte?start=1"), "meu_suporte");
    assert.equal(normalizeTelegram("@meu_suporte"), "meu_suporte");
  });
});

describe("configuracao, cifra e custo", () => {
  test("credenciais cifradas; nunca devolvidas; permissao so de settings.manage", async () => {
    assert.equal((await put(`/brands/${brand.id}/channels/sms`, twilioCfg(), agent)).status, 403);
    const r = await put(`/brands/${brand.id}/channels/sms`, twilioCfg());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.sms.twilio.hasAuthToken, true);
    assert.equal(r.body.sms.usable, true);
    for (const body of [JSON.stringify(r.body), JSON.stringify((await api(ctx.url, owner, `/brands/${brand.id}/channels`)).body)]) assert.ok(!body.includes("SECRETO"), "token fora da API");
    const [row] = await q(`select sms from brand_channels where brand_id = $1`, [brand.id]);
    assert.ok(!JSON.stringify(row.sms).includes("SECRETO"), "token fora do banco em claro");
    assert.equal(crypto.decrypt(row.sms.twilio.authTokenEnc), "TOKEN-SECRETO-9999");
    // reenviar sem token mantem o atual
    const keep = twilioCfg();
    delete (keep.twilio as any).authToken;
    assert.equal((await put(`/brands/${brand.id}/channels/sms`, keep)).body.sms.twilio.hasAuthToken, true);
    const audit = JSON.stringify(await q(`select details from audit_log where action = 'channels.sms_config'`));
    assert.ok(!audit.includes("SECRETO"));
    assert.equal((await put(`/brands/${brand.id}/channels/sms`, { ...twilioCfg(), twilio: { accountSid: "AC", authToken: "x", apiBase: "ftp://exemplo.com" } })).status, 400);
  });

  test("HTTP generico exige {text}; cabecalhos so entram cifrados e a API devolve apenas os nomes", async () => {
    const base = { enabled: true, provider: "http", senderId: "MinhaCasa" };
    assert.equal((await put(`/brands/${brand.id}/channels/sms`, { ...base, http: { url: `${mockUrl}/gen`, method: "POST", bodyTemplate: '{"to":"{to}"}' } })).status, 400);
    const ok = await put(`/brands/${brand.id}/channels/sms`, { ...base, http: { url: `${mockUrl}/gen`, method: "POST", headers: { Authorization: "Bearer SEGREDO-HTTP" }, bodyTemplate: '{"to":"{to}","text":"{text}"}', successPath: "data.ok", successValue: "true", idPath: "data.id" } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.sms.http.headerNames, ["Authorization"]);
    assert.ok(!JSON.stringify(ok.body).includes("SEGREDO-HTTP"));
    const [row] = await q(`select sms from brand_channels where brand_id = $1`, [brand.id]);
    assert.ok(!JSON.stringify(row.sms).includes("SEGREDO-HTTP"));
    await put(`/brands/${brand.id}/channels/sms`, twilioCfg());
  });

  test("tabela de custo por pais editavel + estimativa antes do envio", async () => {
    assert.equal((await put(`/brands/${brand.id}/channels/sms/costs`, { rows: [{ country: "BR", currency: "usd", pricePerSegment: 0.05 }, { country: "BR", currency: "USD", pricePerSegment: 1 }] })).status, 400, "pais repetido");
    const r = await put(`/brands/${brand.id}/channels/sms/costs`, { rows: [{ country: "BR", currency: "USD", pricePerSegment: 0.05 }, { country: "PH", currency: "PHP", pricePerSegment: 2 }] });
    assert.equal(r.status, 200);
    assert.equal(r.body.rows.length, 2);
    assert.equal((await put(`/brands/${brand.id}/channels/sms/costs`, { rows: [{ country: "BR", currency: "USD", pricePerSegment: 0.05 }, { country: "PH", currency: "PHP", pricePerSegment: 2 }] }, agent)).status, 403);
    const e = await post(`/brands/${brand.id}/channels/sms/estimate`, { texts: { "pt-BR": "Oi, tudo bem? " + "a".repeat(150) }, recipients: [{ country: "BR", n: 1000 }, { country: "AR", n: 10 }] });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.equal(e.body.segments, 2);
    assert.equal(e.body.byCountry[0].cost, 100);
    assert.deepEqual(e.body.missingRates, ["AR"]);
  });
});

describe("envio, silencio, teto diario e recibos", () => {
  test("fila: guarda segmentos e custo estimado; envio ao provedor; recibo assinado marca entregue", async () => {
    const p = await mk();
    const r = await multi(p.id, { body: { "pt-BR": "Olá {nome}, temos novidades para você hoje no aplicativo" } });
    assert.equal(r.status, "na_fila", JSON.stringify(r));
    assert.equal(r.channel, "sms");
    const [m] = await q(`select * from channel_messages where id = $1`, [r.messageId]);
    assert.equal(m.channel, "sms");
    assert.equal(m.segments, 1);
    assert.equal(m.encoding, "UCS-2", "acentos fora da tabela GSM-7 (ex.: á, ã) mudam a codificacao");
    assert.equal(Number(m.cost), 0.05 * m.segments);
    assert.equal(m.currency, "USD");
    assert.ok(!JSON.stringify(m).includes("novidades"), "texto cifrado no banco");
    const n0 = sent.length;
    await ch.dispatchDue(ctx.a.tenantId);
    assert.equal(sent.length, n0 + 1);
    const call = sent.at(-1)!;
    assert.ok(call.path.includes("/Accounts/ACtest123/Messages.json"));
    assert.equal(call.headers.authorization, `Basic ${Buffer.from("ACtest123:TOKEN-SECRETO-9999").toString("base64")}`);
    const form = new URLSearchParams(call.raw);
    assert.equal(form.get("To"), crypto.decrypt(p.phone_enc));
    assert.match(form.get("Body")!, /novidades/);
    assert.match(form.get("StatusCallback")!, new RegExp(`/api/v1/public/sms/${brand.id}/receipt$`));
    const [after1] = await q(`select status, external_id from channel_messages where id = $1`, [r.messageId]);
    assert.equal(after1.status, "enviada");
    assert.ok(after1.external_id.startsWith("SM"));

    // webhook assinado
    const sec = await post(`/brands/${brand.id}/channels/sms/webhook-secret`);
    assert.equal(sec.status, 200);
    const secret = sec.body.secret as string;
    assert.ok(secret.startsWith("smswh_"));
    assert.ok(!JSON.stringify((await api(ctx.url, owner, `/brands/${brand.id}/channels`)).body).includes(secret), "segredo so aparece na criacao");
    const hook = (body: unknown, o: { secret?: string; ts?: number; raw?: string } = {}) => {
      const raw = o.raw ?? JSON.stringify(body);
      const ts = o.ts ?? Math.floor(Date.now() / 1000);
      return fetch(`${ctx.url}/public/sms/${brand.id}/receipt`, { method: "POST", headers: { "content-type": "application/json", "x-timestamp": String(ts), "x-signature": signPayload(o.secret ?? secret, ts, raw) }, body: raw });
    };
    const evt = { id: after1.external_id, status: "delivered" };
    assert.equal((await hook(evt, { secret: "smswh_errado" })).status, 401, "assinatura errada");
    assert.equal((await hook(evt, { ts: Math.floor(Date.now() / 1000) - 3600 })).status, 401, "timestamp velho");
    const noSig = await fetch(`${ctx.url}/public/sms/${brand.id}/receipt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(evt) });
    assert.equal(noSig.status, 401);
    // corpo adulterado depois de assinar
    const tsNow = Math.floor(Date.now() / 1000);
    const tampered = await fetch(`${ctx.url}/public/sms/${brand.id}/receipt`, { method: "POST", headers: { "content-type": "application/json", "x-timestamp": String(tsNow), "x-signature": signPayload(secret, tsNow, JSON.stringify(evt)) }, body: JSON.stringify({ ...evt, id: "outro" }) });
    assert.equal(tampered.status, 401);
    assert.equal((await hook(evt)).status, 200);
    assert.equal((await q(`select status from channel_messages where id = $1`, [r.messageId]))[0].status, "entregue");
    const failed = await hook({ id: r.messageId, status: "failed", error: "numero invalido" });
    assert.equal(failed.status, 200);
    assert.equal((await q(`select status from channel_messages where id = $1`, [r.messageId]))[0].status, "entregue", "entregue nao volta atras");
    // Twilio: formulario + X-Twilio-Signature (HMAC-SHA1 de URL + parametros ordenados, auth token do provedor)
    const twUrl = `${config.publicBaseUrl.replace(/\/$/, "")}/api/v1/public/sms/${brand.id}/receipt`;
    const twParams = { MessageStatus: "delivered", MessageSid: after1.external_id, AccountSid: "ACtest123" };
    const twPost = (params: Record<string, string>, sig: string | undefined) => fetch(`${ctx.url}/public/sms/${brand.id}/receipt`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(sig ? { "x-twilio-signature": sig } : {}) }, body: new URLSearchParams(params).toString() });
    const goodSig = twilioSignature("TOKEN-SECRETO-9999", twUrl, twParams);
    const twOk = await twPost(twParams, goodSig);
    assert.equal(twOk.status, 200);
    assert.equal(((await twOk.json()) as any).receipts, 1);
    assert.equal((await twPost(twParams, undefined)).status, 401, "sem assinatura");
    assert.equal((await twPost(twParams, twilioSignature("token-errado", twUrl, twParams))).status, 401, "token errado");
    assert.equal((await twPost({ ...twParams, MessageStatus: "failed" }, goodSig)).status, 401, "parametros adulterados");
    assert.equal(verifyTwilioSignature("t", twUrl, twParams, twilioSignature("t", twUrl, twParams)), true);
    assert.equal(verifyTwilioSignature("t", twUrl, twParams, "curto"), false, "tamanho diferente nao lanca");
    assert.equal((await fetch(`${ctx.url}/public/sms/00000000-0000-4000-8000-000000000000/receipt`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 404);
  });

  test("provedor recusa: mensagem falha com o motivo (sem o token)", async () => {
    const p = await mk();
    const r = await multi(p.id);
    const prev = respond;
    respond = () => ({ status: 401, body: { message: "Authenticate" } });
    await ch.dispatchDue(ctx.a.tenantId);
    respond = prev;
    const [m] = await q(`select status, failed_reason from channel_messages where id = $1`, [r.messageId]);
    assert.equal(m.status, "falhou");
    assert.match(m.failed_reason, /Twilio 401/);
    assert.ok(!m.failed_reason.includes("SECRETO"));
  });

  test("Vonage e HTTP generico enviam no formato do provedor", async () => {
    await put(`/brands/${brand.id}/channels/sms`, { enabled: true, provider: "vonage", senderId: "Casa", vonage: { apiKey: "vkey", apiSecret: "vsecret", apiBase: mockUrl } });
    const p = await mk();
    await multi(p.id, { body: { "pt-BR": "Oi {nome}, confira o app" } });
    await ch.dispatchDue(ctx.a.tenantId);
    const v = sent.at(-1)!;
    const vb = JSON.parse(v.raw);
    assert.ok(v.path.endsWith("/sms/json"));
    assert.deepEqual([vb.api_key, vb.from, vb.type], ["vkey", "Casa", "text"]);
    assert.ok(!vb.to.startsWith("+"));

    await put(`/brands/${brand.id}/channels/sms`, { enabled: true, provider: "http", senderId: "Casa", http: { url: `${mockUrl}/gen`, method: "POST", headers: { Authorization: "Bearer SEGREDO-HTTP" }, bodyTemplate: '{"to":"{to}","text":"{text}","ref":"{reference}"}', successPath: "data.ok", successValue: "true", idPath: "data.id" } });
    const p2 = await mk();
    const r2 = await multi(p2.id, { body: { "pt-BR": "Oi {nome}" } });
    await ch.dispatchDue(ctx.a.tenantId);
    const g = sent.at(-1)!;
    assert.equal(g.headers.authorization, "Bearer SEGREDO-HTTP");
    assert.equal(JSON.parse(g.raw).ref, r2.messageId);
    assert.ok((await q(`select external_id from channel_messages where id = $1`, [r2.messageId]))[0].external_id.startsWith("GEN"));
    // resposta sem o caminho de sucesso = recusada
    const prev = respond;
    respond = () => ({ status: 200, body: { data: { ok: false } } });
    const r3 = await multi((await mk()).id);
    await ch.dispatchDue(ctx.a.tenantId);
    respond = prev;
    assert.equal((await q(`select status from channel_messages where id = $1`, [r3.messageId]))[0].status, "falhou");
    await put(`/brands/${brand.id}/channels/sms`, twilioCfg());
  });

  test("consentimento, preco por pais, canal desligado: SMS suprimido com o motivo certo; segue para o proximo canal", async () => {
    assert.equal((await multi((await mk({ marketing_consent: { whatsapp: true, email: true } })).id)).reason, "sem_opt_in");
    assert.equal((await multi((await mk({ marketing_consent: { sms: false, email: true } })).id)).reason, "opt_out");
    assert.equal((await multi((await mk({ country: "AR" })).id)).reason, "sem_preco_sms");
    assert.equal((await multi((await mk({ phone: undefined })).id)).reason, "sem_celular");
    // cai no e-mail quando o SMS nao serve
    await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "instance" }) });
    const fb = await multi((await mk({ marketing_consent: { sms: false, email: true } })).id, { channels: ["sms", "email"], subject: { "pt-BR": "Oi" } });
    assert.equal(fb.channel, "email");
    // "somente gratis" tira o SMS da lista
    const fo = await multi((await mk()).id, { channels: ["sms", "email"], freeOnly: true, subject: { "pt-BR": "Oi" } });
    assert.equal(fo.channel, "email");
    // desligado
    await put(`/brands/${brand.id}/channels/sms`, twilioCfg({ enabled: false }));
    assert.equal((await multi((await mk()).id)).reason, "canal_desativado");
    await put(`/brands/${brand.id}/channels/sms`, twilioCfg());
  });

  test("horario de silencio: adia (deferrable) ou suprime (nao deferrable) o SMS", async () => {
    const p = await mk();
    // 03:00 no fuso da casa (silencio padrao 22h-8h)
    const tz = (await q(`select settings->>'timezone' as tz from brands where id = $1`, [brand.id]))[0].tz as string;
    const m = /^Etc\/GMT([+-])(\d+)$/.exec(tz);
    const offsetH = m ? (m[1] === "-" ? Number(m[2]) : -Number(m[2])) : 0;
    const night = new Date(Date.UTC(2030, 0, 15, 3 - offsetH, 0, 0));
    const deferred = await multi(p.id, { now: night });
    assert.equal(deferred.status, "na_fila");
    assert.ok(deferred.scheduledFor.getTime() > night.getTime(), "agendado para depois do silencio");
    const hard = await multi((await mk()).id, { now: night, deferrable: false });
    assert.equal(hard.reason, "silencio");
  });

  test("teto diario por pessoa soma SMS e os outros canais", async () => {
    const p = await mk();
    await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "instance" }) });
    const a = await multi(p.id, { channels: ["sms"] });
    const b = await multi(p.id, { channels: ["email"], subject: { "pt-BR": "x" } });
    const c = await multi(p.id, { channels: ["sms"] });
    assert.equal(a.status, "na_fila");
    assert.equal(b.status, "na_fila");
    assert.equal(c.reason, "limite_diario");
  });
});

describe("opt-out e lista", () => {
  test("resposta PARAR/STOP pelo webhook assinado bloqueia a pessoa e o numero; lista editavel", async () => {
    const sec = (await post(`/brands/${brand.id}/channels/sms/webhook-secret`)).body.secret as string;
    const hook = (body: unknown) => {
      const raw = JSON.stringify(body);
      const ts = Math.floor(Date.now() / 1000);
      return fetch(`${ctx.url}/public/sms/${brand.id}/receipt`, { method: "POST", headers: { "content-type": "application/json", "x-timestamp": String(ts), "x-signature": signPayload(sec, ts, raw) }, body: raw });
    };
    const p = await mk();
    const phone = crypto.decrypt(p.phone_enc);
    const r = await hook({ type: "inbound", from: phone.replace("+", ""), text: "  Parar. " });
    assert.equal(r.status, 200);
    assert.equal((await r.json() as any).optOuts, 1);
    assert.equal((await q(`select count(*)::int as n from channel_opt_outs where player_id = $1 and channel = 'sms'`, [p.id]))[0].n, 1);
    assert.equal((await multi(p.id)).reason, "opt_out");
    // texto comum nao descadastra
    const q2 = await mk();
    await hook({ type: "inbound", from: crypto.decrypt(q2.phone_enc), text: "quero saber do bonus" });
    assert.equal((await multi(q2.id)).status, "na_fila");
    // numero sem cadastro entra na lista e vale quando a pessoa aparecer
    const ph = "+5511955550000";
    await hook({ type: "inbound", from: ph, text: "STOP" });
    const late = await mk({ phone: ph });
    assert.equal((await multi(late.id)).reason, "opt_out");
    // lista manual: adicionar e remover
    const add = await post(`/brands/${brand.id}/channels/sms/optouts`, { phone: "+5511944440000" });
    assert.equal(add.status, 200);
    const manual = add.body.list.find((x: any) => x.source === "manual");
    assert.ok(manual && !JSON.stringify(add.body).includes("5511944440000"), "numero nunca volta em claro");
    assert.equal((await post(`/brands/${brand.id}/channels/sms/optouts`, { phone: "abc" })).status, 400);
    const del = await api(ctx.url, owner, `/brands/${brand.id}/channels/sms/optouts/${manual.id}`, { method: "DELETE" });
    assert.equal(del.status, 200);
    assert.ok(!del.body.list.some((x: any) => x.source === "manual"));
  });
});

describe("campanha com SMS: estimativa obrigatoria antes de disparar", () => {
  test("sem estimativa 409; com tabela incompleta 409; estimada e completa envia", async () => {
    const tag = uid("tag");
    const ps = [await mk(), await mk(), await mk({ country: "AR" })];
    for (const p of ps) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    const create = (message: Record<string, unknown>) => api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "SMS", filters: { tags: [tag] }, controlPct: 0, message }) });
    assert.equal((await create({ body: { "pt-BR": "x" }, channels: ["sms"], freeOnly: true })).status, 400, "somente gratis nao combina com SMS");
    const c = await create({ body: { "pt-BR": "Oi {nome}, novidade no app" }, channels: ["sms"] });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const early = await post(`/campaigns/${c.body.id}/send`);
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, "estimate_required");
    const est = await post(`/campaigns/${c.body.id}/estimate`);
    assert.equal(est.status, 200, JSON.stringify(est.body));
    assert.equal(est.body.sms.billable, 3);
    assert.deepEqual(est.body.sms.missingRates, ["AR"]);
    const miss = await post(`/campaigns/${c.body.id}/send`);
    assert.equal(miss.body.error.code, "price_table_missing");
    await put(`/brands/${brand.id}/channels/sms/costs`, { rows: [{ country: "BR", currency: "USD", pricePerSegment: 0.05 }, { country: "AR", currency: "USD", pricePerSegment: 0.07 }, { country: "PH", currency: "PHP", pricePerSegment: 2 }] });
    const est2 = await post(`/campaigns/${c.body.id}/estimate`);
    assert.deepEqual(est2.body.sms.missingRates, []);
    assert.deepEqual(est2.body.sms.totals, [{ currency: "USD", cost: 0.17 }]);
    const ok = await post(`/campaigns/${c.body.id}/send`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.queued, 3);
    const rep = await api(ctx.url, owner, `/campaigns/${c.body.id}/channels-report`);
    const sms = rep.body.channels.find((x: any) => x.channel === "sms");
    assert.ok(sms && sms.paid === true && sms.total === 3 && sms.cost > 0.16, JSON.stringify(rep.body));
  });
});

describe("suporte do vendedor", () => {
  test("qualquer usuario le; so dono/admin edita; valida e normaliza; env como padrao", async () => {
    process.env.SUPPORT_WHATSAPP = "+55 11 90000-1111";
    process.env.SUPPORT_TELEGRAM = "@suporte_env";
    const g = await api(ctx.url, agent, "/support");
    assert.equal(g.status, 200);
    assert.equal(g.body.whatsappUrl, "https://wa.me/5511900001111");
    assert.equal(g.body.telegramUrl, "https://t.me/suporte_env");
    assert.equal(g.body.canEdit, false);
    assert.equal((await put("/support", { whatsapp: "1", telegram: "", email: "" }, agent)).status, 403);
    assert.equal((await put("/support", { whatsapp: "123", telegram: "", email: "" })).status, 400);
    assert.equal((await put("/support", { whatsapp: "", telegram: "ab", email: "" })).status, 400);
    assert.equal((await put("/support", { whatsapp: "", telegram: "", email: "x" })).status, 400);
    const r = await put("/support", { whatsapp: "+55 21 98888-7777", telegram: "https://t.me/meu_suporte", email: "ajuda@vendedor.test", firstResponseBusinessDays: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.whatsappUrl, "https://wa.me/5521988887777");
    assert.equal(r.body.telegram, "meu_suporte");
    assert.equal(r.body.emailUrl, "mailto:ajuda@vendedor.test");
    assert.equal(r.body.firstResponseBusinessDays, 2);
    assert.equal(r.body.canEdit, true);
    assert.equal((await api(ctx.url, agent, "/support")).body.whatsapp, "5521988887777");
    assert.equal((await api(ctx.url, agent, "/support")).body.firstResponseBusinessDays, 2);
    delete process.env.SUPPORT_WHATSAPP;
    delete process.env.SUPPORT_TELEGRAM;
  });

  test("abre historico de chamados com relatorio tecnico, rejeita dados pessoais e respeita tenant", async () => {
    const created = await api(ctx.url, owner, "/support/tickets", { method: "POST", body: JSON.stringify({
      subject: "Falha ao iniciar fila", description: "A fila permanece parada depois de reiniciar o servico.", doctorReport: "database: ok\nredis: ok\nlicense: valid",
    }) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.status, "open");
    assert.equal(created.body.doctorReport, "database: ok\nredis: ok\nlicense: valid");
    const history = await api(ctx.url, agent, "/support/tickets");
    assert.equal(history.status, 200);
    assert.equal(history.body.tickets[0].id, created.body.id);
    const personal = await api(ctx.url, owner, "/support/tickets", { method: "POST", body: JSON.stringify({ subject: "Ajuda", description: "Jogador contact me at player@example.com about his account." }) });
    assert.equal(personal.status, 400);
    assert.equal(personal.body.error.code, "support_personal_data");
    const otherOwner = ctx.b.users.find((u) => u.role === "owner")!;
    const other = await login(ctx.url, otherOwner.email, otherOwner.password);
    assert.equal((await api(ctx.url, other, "/support/tickets")).body.tickets.length, 0);
    const closed = await api(ctx.url, owner, `/support/tickets/${created.body.id}/close`, { method: "PATCH" });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.status, "closed");
  });
});
