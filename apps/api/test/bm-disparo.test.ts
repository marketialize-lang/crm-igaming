/**
 * BM de disparo: conectar BM (token criptografado, numeros importados), modelos da Meta (criar, aprovar, recusar com motivo),
 * campanha por BM (estimativa de custo, ritmo por capacidade, teto por segundo, pausa automatica, sem trocar de BM/numero),
 * painel e supressoes preservadas.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";
import { configureClockForTests } from "../src/common/clock.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let bus: import("../src/whatsapp/wa-bus.service.js").WaBusService;
let events: import("../src/whatsapp/wa-events.service.js").WaEventsService;
let bmc: import("../src/automation/bm-campaigns.service.js").BmCampaignsService;

const ev = (type: string, extra: Record<string, unknown>) => ({ eventId: randomUUID(), at: new Date().toISOString(), tenantId: ctx.a.tenantId, brandId: brand.id, type, ...extra }) as any;
const q = (sqlText: string, params: unknown[] = []) => ownerQuery(ctx.a.tenantId, sqlText, params);
const sleepTick = () => new Promise((r) => setTimeout(r, 5));

/** 15:00 UTC de hoje = meio-dia em Sao Paulo / Buenos Aires: fora do silencio. O relogio do motor fica congelado nele. */
const NOON = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate(), 15, 0, 0));
const realClock = { speed: 1, originMs: Date.now() };
const freezeClock = () => configureClockForTests({ speed: 1e-9, originMs: NOON.getTime() });

let seq = 0;
async function mkPlayer(country: "BR" | "AR", consent = true) {
  const ext = uid("bm");
  const n = String(10_000_000 + ++seq * 7919).slice(-8);
  const phone = country === "BR" ? `+55119${n}` : `+54911${n}`;
  await sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: ago(30), player_id: ext, name: "Joana Lima", phone, country, marketing_consent: { whatsapp: consent } });
  const [p] = await q(`select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return p;
}

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands[0]!;
  bus = ctx.app.get((await import("../src/whatsapp/wa-bus.service.js")).WaBusService);
  events = ctx.app.get((await import("../src/whatsapp/wa-events.service.js")).WaEventsService);
  bmc = ctx.app.get((await import("../src/automation/bm-campaigns.service.js")).BmCampaignsService);
});
after(async () => {
  configureClockForTests(realClock);
  await ctx?.close();
});

describe("BM de disparo", () => {
  let bmId: string;
  let accA: string, accB: string, accC: string;
  let tplId: string;
  const PN = { a: "550000000001", b: "550000000002", c: "550000000003" };

  test("conectar: token criptografado e nunca devolvido; BM real exige licenca; atendente nao conecta", async () => {
    const denied = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "BM Real", wabaId: "1234567890", accessToken: "EAAG-token-da-bm-123" }) });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, "wa_simulated_only");
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "Sem token", wabaId: "1234567890" }) })).status, 400);
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/wa/bms`)).status, 403);

    const r = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "BM Casa X", wabaId: "1234567890", simulated: true }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    bmId = r.body.id;
    assert.equal(r.body.status, "connecting");
    assert.equal(r.body.hasAccessToken, true);
    assert.ok(!("accessToken" in r.body) && !JSON.stringify(r.body).includes("access_token_enc"));
    const cmd = bus.controls.at(-1) as any;
    assert.equal(cmd.type, "bm.sync");
    assert.equal(cmd.simulated, true);
    assert.equal(cmd.bmId, bmId);
    assert.match(cmd.accessTokenEnc, /^v1\./, "token vai criptografado na fila");
    const dup = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "Outra", wabaId: "1234567890", simulated: true }) });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, "waba_in_use");
  });

  test("sincronizacao importa os numeros da WABA como contas (varias por BM), sem duplicar na re-sincronizacao", async () => {
    const nums = [
      { phoneNumberId: PN.a, phoneNumber: "+5511900000101", verifiedName: "Casa X A", quality: "GREEN", messagingTier: "TIER_250", status: "connected" },
      { phoneNumberId: PN.b, phoneNumber: "+5511900000102", verifiedName: "Casa X B", quality: "YELLOW", messagingTier: "TIER_1K", status: "connected" },
      { phoneNumberId: PN.c, phoneNumber: "+5511900000103", verifiedName: "Casa X C", quality: "UNKNOWN", messagingTier: null, status: "connected" },
    ];
    const before = bus.controls.length;
    assert.equal(await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: nums, templates: [] })), "processed");
    const accs = await q(`select id, bm_phone_id, provider, status, quality, messaging_tier, daily_limit, enabled from wa_accounts where bm_id = $1 order by bm_phone_id`, [bmId]);
    assert.equal(accs.length, 3);
    assert.deepEqual(accs.map((a) => a.quality), ["GREEN", "YELLOW", "UNKNOWN"]);
    assert.ok(accs.every((a) => a.provider === "simulated" && a.enabled));
    [accA, accB, accC] = accs.map((a) => a.id);
    const ups = bus.controls.slice(before).filter((c) => c.type === "account.upsert") as any[];
    assert.equal(ups.length, 3, "cada numero vira account.upsert para o gateway");
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}`)).body.status, "connected");
    // re-sincronizar nao duplica; numero removido pelo dono nao ressuscita; numero que sumiu da WABA fica desconectado
    await api(ctx.url, owner, `/wa/accounts/${accC}`, { method: "DELETE" });
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: nums.slice(0, 2), templates: null }));
    assert.equal((await q(`select count(*)::int as n from wa_accounts where bm_id = $1 and removed_at is null`, [bmId]))[0].n, 2);
    const resync = await api(ctx.url, owner, `/wa/bms/${bmId}/sync`, { method: "POST" });
    assert.equal(resync.status, 202);
    assert.equal((bus.controls.at(-1) as any).type, "bm.sync");
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: nums.slice(0, 1), templates: null }));
    assert.equal((await q(`select status from wa_accounts where id = $1`, [accB]))[0].status, "disconnected");
    // numero C de volta como estava (removido continua removido); B volta saudavel
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: nums, templates: null }));
    assert.equal((await q(`select status, quality from wa_accounts where id = $1`, [accB]))[0].quality, "YELLOW");
    assert.equal((await q(`select count(*)::int as n from wa_accounts where bm_id = $1`, [bmId]))[0].n, 3);
    // C foi removido: recria para os testes de "numero nao saudavel" fora da BM nao e necessario; usamos o limite abaixo
    await q(`update wa_accounts set removed_at = null, enabled = true, status = 'connected', quality = 'UNKNOWN' where id = $1`, [accC]);
  });

  test("token invalido: BM vai para erro, painel mostra alerta critico e a campanha nao dispara", async () => {
    await events.handle(ev("bm.synced", { bmId, ok: false, error: "Invalid OAuth access token", errorCode: "190", name: null, phoneNumbers: [], templates: null }));
    const bm = (await api(ctx.url, owner, `/wa/bms/${bmId}`)).body;
    assert.equal(bm.status, "error");
    const d = (await api(ctx.url, owner, `/wa/bms/${bmId}/dashboard`)).body;
    assert.ok(d.alerts.some((a: any) => a.code === "bm_error" && a.level === "critical"));
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/templates`, { method: "POST", body: JSON.stringify({ name: "x_y", language: "pt_BR", category: "MARKETING", body: "Oi {nome}, tudo bem por ai hoje?" }) })).body.error.code, "bm_error");
    // volta a conectar
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: [
      { phoneNumberId: PN.a, phoneNumber: "+5511900000101", verifiedName: "Casa X A", quality: "GREEN", messagingTier: "TIER_250", status: "connected" },
      { phoneNumberId: PN.b, phoneNumber: "+5511900000102", verifiedName: "Casa X B", quality: "YELLOW", messagingTier: "TIER_1K", status: "connected" },
      { phoneNumberId: PN.c, phoneNumber: "+5511900000103", verifiedName: "Casa X C", quality: "UNKNOWN", messagingTier: null, status: "connected" },
    ], templates: [] }));
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}`)).body.status, "connected");
  });

  test("modelos: valida variaveis (Meta), envia para aprovacao, mostra pendente/aprovado/recusado com motivo (evento, sync e webhook)", async () => {
    const t = (over: Record<string, unknown> = {}) => api(ctx.url, owner, `/wa/bms/${bmId}/templates`, { method: "POST", body: JSON.stringify({ name: "novidade_casa", language: "pt_BR", category: "MARKETING", body: "Oi {nome}, temos uma novidade esperando por voce na casa. Confira hoje mesmo!", ...over }) });
    assert.equal((await t({ body: "{nome}, venha conferir a novidade que preparamos para voce" })).status, 400, "comeca com variavel");
    assert.equal((await t({ body: "Oi {inventada}, venha conferir a novidade que preparamos hoje" })).status, 400);
    assert.equal((await t({ language: "fr" })).status, 400);
    assert.equal((await t({ category: "AUTHENTICATION" })).status, 400);
    assert.equal((await t({ name: "Nome Com Espaco" })).status, 400);

    const ok = await t({ buttons: [{ type: "QUICK_REPLY", text: "Parar de receber" }] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    tplId = ok.body.id;
    assert.equal(ok.body.status, "pending");
    assert.deepEqual(ok.body.variables, ["nome"]);
    const cmd = bus.controls.at(-1) as any;
    assert.equal(cmd.type, "bm.template.create");
    assert.deepEqual([cmd.name, cmd.language, cmd.category, cmd.simulated], ["novidade_casa", "pt_BR", "MARKETING", true]);
    assert.match(cmd.components.find((c: any) => c.type === "BODY").text, /Oi \{\{1\}\}, temos/);
    assert.deepEqual(cmd.components.find((c: any) => c.type === "BODY").example.body_text, [["Maria"]]);
    assert.equal(cmd.components.find((c: any) => c.type === "BUTTONS").buttons[0].type, "QUICK_REPLY");
    assert.equal((await t()).body.error.code, "template_exists");

    // Imagem de cabeçalho usa somente asset da mesma casa, aprovado e com canal BM; bytes seguem na fila privada do gateway.
    const [imageAgent] = await q(`insert into ai_agents (tenant_id) values ($1) returning id`, [ctx.a.tenantId]);
    const [imageOwner] = await q(`select id from users where email=$1`, [ctx.a.users.find((u) => u.role === "owner")!.email]);
    const imageBytes = Buffer.from("89504e470d0a1a0a01020304", "hex");
    const [bmImage] = await q(`insert into ai_media_assets (tenant_id,brand_id,agent_id,ratio,purpose,png,language,channels,status,approved_by,approved_at)
      values ($1,$2,$3,'1:1','campaign',$4,'pt-BR',ARRAY['bm'],'approved',$5,now()) returning id`, [ctx.a.tenantId, brand.id, imageAgent.id, imageBytes, imageOwner.id]);
    const beforeImage = bus.controls.length;
    const imageTpl = await t({ name: "novidade_com_imagem", aiMediaId: bmImage.id });
    assert.equal(imageTpl.status, 201, JSON.stringify(imageTpl.body));
    assert.equal(imageTpl.body.aiMediaId, bmImage.id);
    const imageCmd = bus.controls.slice(beforeImage).find((c) => c.type === "bm.template.create") as any;
    assert.deepEqual(imageCmd.components[0], { type: "HEADER", format: "IMAGE" });
    assert.deepEqual(imageCmd.mediaAsset, { assetId: bmImage.id, pngBase64: imageBytes.toString("base64") });
    const [wrongChannel] = await q(`insert into ai_media_assets (tenant_id,brand_id,agent_id,ratio,purpose,png,language,channels,status,approved_by,approved_at)
      values ($1,$2,$3,'1:1','campaign',$4,'pt-BR',ARRAY['whatsapp'],'approved',$5,now()) returning id`, [ctx.a.tenantId, brand.id, imageAgent.id, imageBytes, imageOwner.id]);
    assert.equal((await t({ name: "bm_canal_errado", aiMediaId: wrongChannel.id })).body.error.code, "media_channel_mismatch");
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/templates`, { method: "POST", body: JSON.stringify({ name: "sem_header", language: "pt_BR", category: "MARKETING", body: "Texto longo e válido para confirmar que não se aceita uma imagem sem header compatível.", aiMediaId: bmImage.id, header: "texto" }) })).status, 400);

    await events.handle(ev("bm.template_submitted", { bmId, templateId: tplId, ok: true, metaTemplateId: "9001", status: "PENDING" }));
    let list = (await api(ctx.url, owner, `/wa/bms/${bmId}/templates`)).body;
    const originalTemplate = () => list.find((x: any) => x.id === tplId)!;
    assert.deepEqual([originalTemplate().status, originalTemplate().metaTemplateId], ["pending", "9001"]);

    // webhook: recusado com motivo -> pode recriar
    await events.handle(ev("bm.template_status", { wabaId: "1234567890", name: "novidade_casa", language: "pt_BR", metaTemplateId: "9001", status: "REJECTED", reason: "INVALID_FORMAT" }));
    list = (await api(ctx.url, owner, `/wa/bms/${bmId}/templates`)).body;
    assert.deepEqual([originalTemplate().status, originalTemplate().reason], ["rejected", "INVALID_FORMAT"]);
    const dash = (await api(ctx.url, owner, `/wa/bms/${bmId}/dashboard`)).body;
    assert.ok(dash.alerts.some((a: any) => a.code === "template_rejected" && /INVALID_FORMAT/.test(a.message)));
    assert.equal(dash.templates.rejected, 1);
    assert.equal((await t()).status, 201, "modelo recusado pode ser reenviado");

    // recusado na hora pela Graph API (erro no envio)
    await events.handle(ev("bm.template_submitted", { bmId, templateId: tplId, ok: false, error: "O corpo termina com variavel", errorCode: "100" }));
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/templates`)).body.find((x: any) => x.id === tplId).reason, "O corpo termina com variavel");
    assert.equal((await t()).status, 201);
    await events.handle(ev("bm.template_submitted", { bmId, templateId: tplId, ok: true, metaTemplateId: "9002", status: "PENDING" }));

    // sync traz status e motivo; modelo criado direto na Meta aparece como origem "meta"
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", phoneNumbers: [], templates: [
      { id: "9002", name: "novidade_casa", language: "pt_BR", status: "APPROVED", category: "MARKETING", components: [], reason: null },
      { id: "9100", name: "so_na_meta", language: "en", status: "REJECTED", category: "UTILITY", components: [], reason: "ABUSIVE_CONTENT" },
    ] }));
    list = (await api(ctx.url, owner, `/wa/bms/${bmId}/templates`)).body;
    const mine = list.find((x: any) => x.name === "novidade_casa");
    assert.equal(mine.status, "approved");
    assert.deepEqual(mine.variables, ["nome"], "sync nao apaga o mapeamento de variaveis do CRM");
    assert.ok(mine.components.length > 0, "..nem os componentes");
    assert.deepEqual(list.find((x: any) => x.name === "so_na_meta").reason, "ABUSIVE_CONTENT");
    // sync reconectou os numeros? (phoneNumbers vazio = todos saem da WABA; restaura para o resto dos testes)
    await events.handle(ev("bm.synced", { bmId, ok: true, name: "BM Casa X", templates: null, phoneNumbers: [
      { phoneNumberId: PN.a, phoneNumber: "+5511900000101", verifiedName: "Casa X A", quality: "GREEN", messagingTier: "TIER_250", status: "connected" },
      { phoneNumberId: PN.b, phoneNumber: "+5511900000102", verifiedName: "Casa X B", quality: "YELLOW", messagingTier: "TIER_1K", status: "connected" },
      { phoneNumberId: PN.c, phoneNumber: "+5511900000103", verifiedName: "Casa X C", quality: "UNKNOWN", messagingTier: null, status: "connected" },
    ] }));
  });

  let campaignId: string;
  const players: { br: any[]; ar: any[] } = { br: [], ar: [] };

  test("campanha por BM: nao mistura BMs, exige modelo, estimativa de custo e tabela de precos do dono", async () => {
    const tag = uid("bmc");
    for (let i = 0; i < 8; i++) players.br.push(await mkPlayer("BR"));
    for (let i = 0; i < 2; i++) players.ar.push(await mkPlayer("AR"));
    const noConsent = await mkPlayer("BR", false);
    const optedOut = await mkPlayer("BR");
    for (const p of [...players.br, ...players.ar, noConsent, optedOut]) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    assert.equal((await api(ctx.url, owner, `/players/${optedOut.id}/opt-out`, { method: "POST", body: "{}" })).status, 200);

    // outra BM da mesma casa: seus numeros nao entram na campanha da primeira
    const other = await api(ctx.url, owner, `/brands/${brand.id}/wa/bms`, { method: "POST", body: JSON.stringify({ name: "BM 2", wabaId: "9999999999", simulated: true }) });
    await events.handle(ev("bm.synced", { bmId: other.body.id, ok: true, name: "BM 2", templates: [], phoneNumbers: [{ phoneNumberId: "770000000001", phoneNumber: "+5511900000201", verifiedName: "Outra", quality: "GREEN", messagingTier: "TIER_1K", status: "connected" }] }));
    const [otherAcc] = await q(`select id from wa_accounts where bm_id = $1`, [other.body.id]);

    const body = (bm: Record<string, unknown>) => JSON.stringify({ name: "Reativacao BM", filters: { tags: [tag] }, controlPct: 0, message: {}, bm });
    const create = (bm: Record<string, unknown>) => api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: body(bm) });
    assert.equal((await create({ bmId, accountIds: [accA, otherAcc.id], templateId: tplId })).status, 400, "numero de outra BM");
    assert.equal((await create({ bmId, accountIds: [accA], templateId: randomUUID() })).status, 400);
    assert.equal((await create({ bmId, accountIds: [accA], templateId: tplId, maxPerSecond: 500 })).status, 400, "teto de velocidade ate 80/s");
    const c = await create({ bmId, accountIds: [accA, accB, accC], templateId: tplId, maxPerSecond: 1 });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    campaignId = c.body.id;
    assert.deepEqual(c.body.bm.accountIds.sort(), [accA, accB, accC].sort());
    assert.equal(c.body.message.body["pt-BR"], "Oi {nome}, temos uma novidade esperando por voce na casa. Confira hoje mesmo!", "texto vem do modelo");

    // sem estimativa nao dispara
    const s0 = await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" });
    assert.equal(s0.status, 409);
    assert.equal(s0.body.error.code, "estimate_required");

    // ao conectar, a BM ja vem com a tabela padrao da Meta (1/10/2026); o dono pode esvaziar
    const bm0 = (await api(ctx.url, owner, `/wa/bms/${bmId}`)).body;
    assert.equal(bm0.pricing.isDefault, true);
    assert.match(bm0.pricingNotice, /confira a tabela oficial da Meta/i);
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/pricing`, { method: "PUT", body: JSON.stringify({ currency: "USD", rates: {} }) })).status, 200);

    // sem tabela de precos: estimativa lista os paises sem preco e o disparo e bloqueado
    const e0 = await api(ctx.url, owner, `/campaigns/${campaignId}/estimate`, { method: "POST" });
    assert.equal(e0.status, 200, JSON.stringify(e0.body));
    assert.deepEqual(e0.body.missingRates.sort(), ["AR", "BR"]);
    assert.equal((await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" })).body.error.code, "price_table_missing");

    const pr = await api(ctx.url, owner, `/wa/bms/${bmId}/pricing`, { method: "PUT", body: JSON.stringify({ currency: "USD", rates: { marketing: { "*": 0.05, BR: 0.0625 }, utility: { "*": 0.01 } } }) });
    assert.equal(pr.status, 200);
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}/pricing`, { method: "PUT", body: JSON.stringify({ currency: "USD", rates: { marketing: { "*": -1 } } }) })).status, 400);
    assert.equal((await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" })).body.error.code, "estimate_required", "mudou o preco: estimativa antiga caiu");

    const e = (await api(ctx.url, owner, `/campaigns/${campaignId}/estimate`, { method: "POST" })).body;
    assert.deepEqual([e.audience, e.control, e.test], [12, 0, 12]);
    assert.equal(e.billable, 10, "sem opt-in e opt-out ficam fora do custo");
    assert.deepEqual(e.byCountry.map((x: any) => [x.country, x.recipients, x.rate, x.cost]).sort(), [["AR", 2, 0.05, 0.1], ["BR", 8, 0.0625, 0.5]]);
    assert.equal(e.total, 0.6);
    assert.equal(e.currency, "USD");
    assert.equal(e.category, "marketing");
    assert.equal(e.missingRates.length, 0);
    assert.equal(e.capacity.healthyNumbers, 2, "UNKNOWN nao e saudavel");
    assert.equal(e.capacity.perDay, 250 + 1000, "limite diario efetivo: menor entre o do dono (importado do tier) e o tier");
    assert.equal(e.capacity.maxPerSecond, 1);
    assert.equal(e.upperBound, true);
  });

  test("modelo nao aprovado ou BM sem numero saudavel bloqueia o disparo", async () => {
    await events.handle(ev("bm.template_status", { wabaId: "1234567890", name: "novidade_casa", language: "pt_BR", metaTemplateId: "9002", status: "PENDING", reason: null }));
    const s = await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" });
    assert.equal(s.status, 409);
    assert.equal(s.body.error.code, "template_not_approved");
    await events.handle(ev("bm.template_status", { wabaId: "1234567890", name: "novidade_casa", language: "pt_BR", metaTemplateId: "9002", status: "APPROVED", reason: null }));
  });

  test("disparo: ritmo por capacidade (limite do dono x tier), so numeros saudaveis da BM, teto por segundo; espera o dia seguinte", async () => {
    // A: 4 por dia, B: 2 por dia (limites do dono); C (qualidade desconhecida) fica de fora da distribuicao
    await api(ctx.url, owner, `/wa/accounts/${accA}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 4 }) });
    await api(ctx.url, owner, `/wa/accounts/${accB}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 2 }) });
    freezeClock();
    const e = (await api(ctx.url, owner, `/campaigns/${campaignId}/estimate`, { method: "POST" })).body;
    assert.equal(e.capacity.perDay, 6);
    assert.equal(e.capacity.daysNeeded, 2);
    const mark = bus.sent.length;
    const s = await api(ctx.url, owner, `/campaigns/${campaignId}/send`, { method: "POST" });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.status, "enviando", "campanha de BM continua enviando ate o ritmo esvaziar a fila");
    assert.equal(s.body.recipients, 12);
    assert.equal(s.body.suppressed, 2, "sem opt-in e opt-out: supressoes de sempre");

    const sent1 = bus.sent.slice(mark).filter((r) => r.campaignId === campaignId);
    assert.equal(sent1.length, 6, "so a capacidade do dia (4 + 2)");
    const perAcc = (list: typeof sent1) => list.reduce<Record<string, number>>((m, r) => ((m[r.accountId!] = (m[r.accountId!] ?? 0) + 1), m), {});
    assert.deepEqual(perAcc(sent1), { [accA]: 4, [accB]: 2 });
    assert.ok(!sent1.some((r) => r.accountId === accC), "numero nao saudavel nunca recebe");
    assert.ok(sent1.every((r) => r.category === "marketing" && r.message.kind === "template" && r.message.name === "novidade_casa" && r.message.language === "pt_BR"));
    assert.ok(sent1.every((r) => (r.message as any).bodyParams[0].text === "Joana" && r.recipient.optInWhatsapp));
    // teto de velocidade 1/s: cada mensagem sai um segundo depois da anterior
    const times = sent1.map((r) => Date.parse(r.notBefore!)).sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) assert.ok(times[i]! - times[i - 1]! >= 1000, "no maximo 1 mensagem por segundo");
    // suprimidas nunca chegam ao gateway
    const supp = await q(`select suppression_reason, count(*)::int n from outbound_messages where campaign_id = $1 and status = 'suprimida' group by 1`, [campaignId]);
    assert.deepEqual(supp.map((x) => [x.suppression_reason, x.n]), [["opt_out", 2]]);

    // sem capacidade: nada sai (nem por outro numero, nem por outra BM)
    const t2 = await bmc.tickCampaign(ctx.a.tenantId, campaignId, new Date(NOON.getTime() + 10 * 60_000));
    assert.equal(t2.dispatched, 0);
    assert.equal(bus.sent.slice(mark).filter((r) => r.campaignId === campaignId).length, 6);
    assert.equal((await api(ctx.url, owner, `/campaigns/${campaignId}`)).body.status, "enviando");

    // painel: enviados hoje / limite
    const d = (await api(ctx.url, owner, `/wa/bms/${bmId}/dashboard`)).body;
    const na = d.numbers.find((n: any) => n.accountId === accA);
    const nb = d.numbers.find((n: any) => n.accountId === accB);
    assert.deepEqual([na.sentToday, na.effectiveLimit, na.remaining, na.healthy, na.quality, na.messagingTier], [4, 4, 0, true, "GREEN", "TIER_250"]);
    assert.deepEqual([nb.sentToday, nb.effectiveLimit, nb.healthy, nb.quality], [2, 2, true, "YELLOW"]);
    assert.equal(d.numbers.find((n: any) => n.accountId === accC).healthy, false);
    assert.deepEqual([d.totals.healthy, d.totals.capacityToday, d.totals.sentToday, d.totals.remainingToday], [2, 6, 6, 0]);
    assert.ok(d.alerts.some((a: any) => a.code === "quality_yellow" && a.accountId === accB));
    assert.ok(d.alerts.some((a: any) => a.code === "near_limit"));
    assert.equal(d.campaigns[0].status, "enviando");
    // progresso da campanha no painel: enviados/total, entregues, lidos, falhas e ETA (sobrou 4, capacidade de hoje esgotada -> amanha)
    const pg = d.campaigns[0].progress;
    assert.deepEqual([pg.total, pg.sent, pg.queued, pg.suppressed, pg.failed, pg.delivered, pg.read], [10, 6, 4, 2, 0, 0, 0]);
    assert.equal(pg.sentPct, 60);
    assert.equal(pg.etaMinutes, 1440);
    assert.ok(pg.etaAt && pg.etaReason === null);

    // 25h depois a capacidade volta: o restante sai e a campanha conclui
    const t3 = await bmc.tickCampaign(ctx.a.tenantId, campaignId, new Date(NOON.getTime() + 25 * 3_600_000));
    assert.equal(t3.dispatched, 4);
    assert.equal(t3.completed, true);
    assert.equal((await api(ctx.url, owner, `/campaigns/${campaignId}`)).body.status, "concluida");
    const all = bus.sent.slice(mark).filter((r) => r.campaignId === campaignId);
    assert.equal(all.length, 10);
    assert.equal(new Set(all.map((r) => r.requestId)).size, 10);
  });

  test("qualidade VERMELHA ou conta restringida pausa a campanha e avisa; retomar exige resolver; nada e redistribuido", async () => {
    freezeClock();
    const mk = async (n: number) => {
      const tag = uid("bmp");
      const ps = [];
      for (let i = 0; i < n; i++) ps.push(await mkPlayer("BR"));
      for (const p of ps) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
      const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "Campanha 2", filters: { tags: [tag] }, controlPct: 0, message: {}, bm: { bmId, accountIds: [accA, accB], templateId: tplId, maxPerSecond: 80 } }) });
      assert.equal(c.status, 201, JSON.stringify(c.body));
      return c.body.id as string;
    };
    // capacidade nova (limites altos) para a segunda campanha
    await api(ctx.url, owner, `/wa/accounts/${accA}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 250 }) });
    await api(ctx.url, owner, `/wa/accounts/${accB}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 250 }) });
    await q(`update outbound_messages set dispatched_at = dispatched_at - interval '3 days' where account_id in ($1, $2)`, [accA, accB]);
    const c2 = await mk(6);
    assert.equal((await api(ctx.url, owner, `/campaigns/${c2}/estimate`, { method: "POST" })).status, 200);

    // A cai para VERMELHO antes do envio: o disparo e recusado (nao troca para o B)
    await events.handle(ev("account.status", { accountId: accA, status: "connected", quality: "RED", detail: null }));
    const blocked = await api(ctx.url, owner, `/campaigns/${c2}/send`, { method: "POST" });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "number_blocked");
    await events.handle(ev("account.status", { accountId: accA, status: "connected", quality: "GREEN", detail: null }));

    // envia, mas so um pouco: teto 80/s com 6 mensagens sai tudo; para testar pausa usamos outra campanha maior que a capacidade
    await api(ctx.url, owner, `/wa/accounts/${accA}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 3 }) });
    await api(ctx.url, owner, `/wa/accounts/${accB}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 1 }) });
    await api(ctx.url, owner, `/campaigns/${c2}/estimate`, { method: "POST" });
    const mark = bus.sent.length;
    assert.equal((await api(ctx.url, owner, `/campaigns/${c2}/send`, { method: "POST" })).body.status, "enviando");
    assert.equal(bus.sent.slice(mark).filter((r) => r.campaignId === c2).length, 4);

    // B (amarelo) fica RED: a campanha pausa na hora, com motivo e alerta; as 2 mensagens restantes ficam na fila
    await events.handle(ev("account.status", { accountId: accB, status: "connected", quality: "RED", detail: "quality_update:DOWNGRADE" }));
    const c = (await api(ctx.url, owner, `/campaigns/${c2}`)).body;
    assert.equal(c.status, "pausada");
    assert.match(c.pauseReason, /qualidade VERMELHA/);
    assert.ok(c.pausedAt);
    const audit = await q(`select action from audit_log where target_id = $1 order by at desc`, [c2]).catch(() => []);
    void audit;
    assert.equal((await q(`select count(*)::int n from outbound_messages where campaign_id = $1 and status = 'na_fila'`, [c2]))[0].n, 2);
    const tick = await bmc.tickCampaign(ctx.a.tenantId, c2, new Date(NOON.getTime() + 30 * 3_600_000));
    assert.equal(tick.dispatched, 0, "campanha pausada nao despacha, nem no dia seguinte");
    const dash = (await api(ctx.url, owner, `/wa/bms/${bmId}/dashboard`)).body;
    assert.ok(dash.alerts.some((a: any) => a.code === "quality_red" && a.level === "critical" && a.accountId === accB));
    assert.ok(dash.alerts.some((a: any) => a.code === "campaign_paused" && a.campaignId === c2));
    assert.equal(dash.alerts[0].level, "critical", "alertas criticos primeiro");

    // retomar sem resolver: recusado. Retirando o numero com problema: volta (so A, da mesma BM)
    const r1 = await api(ctx.url, owner, `/campaigns/${c2}/resume`, { method: "POST", body: "{}" });
    assert.equal(r1.status, 409);
    assert.equal(r1.body.error.code, "number_blocked");
    assert.equal((await api(ctx.url, owner, `/campaigns/${c2}/resume`, { method: "POST", body: JSON.stringify({ dropAccountIds: [randomUUID()] }) })).status, 400, "so retira numeros da propria campanha");
    assert.equal((await api(ctx.url, owner, `/campaigns/${c2}/resume`, { method: "POST", body: JSON.stringify({ dropAccountIds: [accA, accB] }) })).status, 400, "precisa de ao menos um numero");
    await api(ctx.url, owner, `/wa/accounts/${accA}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 250 }) });
    const r2 = await api(ctx.url, owner, `/campaigns/${c2}/resume`, { method: "POST", body: JSON.stringify({ dropAccountIds: [accB] }) });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.equal(r2.body.status, "enviando");
    assert.deepEqual(r2.body.bm.accountIds, [accA]);
    // A ja tinha enviado 3 nas ultimas 24h (limite agora 250): as 2 restantes saem so por A
    const rest = bus.sent.slice(mark).filter((r) => r.campaignId === c2);
    assert.equal(rest.length, 6);
    assert.ok(rest.slice(4).every((r) => r.accountId === accA));
    assert.equal((await api(ctx.url, owner, `/campaigns/${c2}`)).body.status, "concluida");

    // conta restringida (nao so qualidade) tambem pausa
    const c3 = await mk(3);
    await events.handle(ev("account.status", { accountId: accB, status: "connected", quality: "GREEN", detail: null }));
    await api(ctx.url, owner, `/wa/accounts/${accB}`, { method: "PATCH", body: JSON.stringify({ dailyLimit: 250 }) });
    await q(`update outbound_messages set dispatched_at = dispatched_at - interval '3 days' where account_id in ($1, $2)`, [accA, accB]);
    await api(ctx.url, owner, `/campaigns/${c3}/estimate`, { method: "POST" });
    await q(`update campaigns set status = 'enviando' where id = $1`, [c3]);
    await events.handle(ev("account.status", { accountId: accA, status: "restricted", quality: "GREEN", detail: "account_update:ACCOUNT_RESTRICTION" }));
    const p3 = (await api(ctx.url, owner, `/campaigns/${c3}`)).body;
    assert.equal(p3.status, "pausada");
    assert.match(p3.pauseReason, /restringida/);
    await events.handle(ev("account.status", { accountId: accA, status: "connected", quality: "GREEN", detail: null }));
    await api(ctx.url, owner, `/campaigns/${c3}/cancel`, { method: "POST" });
  });

  test("modelo pausado/desativado pela Meta pausa a campanha em envio; manual pause/resume", async () => {
    freezeClock();
    const tag = uid("bmt");
    const ps = [];
    for (let i = 0; i < 3; i++) ps.push(await mkPlayer("BR"));
    for (const p of ps) await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "Campanha 3", filters: { tags: [tag] }, controlPct: 0, message: {}, bm: { bmId, accountIds: [accA], templateId: tplId, maxPerSecond: 1 } }) });
    await q(`update wa_accounts set status='connected', quality='GREEN' where id = $1`, [accA]);
    await api(ctx.url, owner, `/campaigns/${c.body.id}/estimate`, { method: "POST" });
    // 3 mensagens a 1/s: sai tudo no primeiro lote; segura criando a campanha "em envio" sem despachar
    await q(`update campaigns set status = 'enviando' where id = $1`, [c.body.id]);
    assert.equal((await api(ctx.url, owner, `/campaigns/${c.body.id}/pause`, { method: "POST" })).body.status, "pausada");
    assert.equal((await api(ctx.url, owner, `/campaigns/${c.body.id}/pause`, { method: "POST" })).status, 409);
    await q(`update campaigns set status = 'enviando', pause_reason = null where id = $1`, [c.body.id]);
    await events.handle(ev("bm.template_status", { wabaId: "1234567890", name: "novidade_casa", language: "pt_BR", metaTemplateId: "9002", status: "PAUSED", reason: "baixa qualidade" }));
    const p = (await api(ctx.url, owner, `/campaigns/${c.body.id}`)).body;
    assert.equal(p.status, "pausada");
    assert.match(p.pauseReason, /modelo novidade_casa pausado/);
    assert.equal((await api(ctx.url, owner, `/campaigns/${c.body.id}/resume`, { method: "POST", body: "{}" })).body.error.code, "template_not_approved");
    await events.handle(ev("bm.template_status", { wabaId: "1234567890", name: "novidade_casa", language: "pt_BR", metaTemplateId: "9002", status: "APPROVED", reason: null }));
    await api(ctx.url, owner, `/campaigns/${c.body.id}/cancel`, { method: "POST" });
  });

  test("remover BM: bloqueada com campanha ativa; depois remove os numeros no gateway", async () => {
    const tag = uid("bmr");
    const p = await mkPlayer("BR");
    await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
    const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({ name: "x", filters: { tags: [tag] }, controlPct: 0, message: {}, scheduledFor: new Date(Date.now() + 3_600_000).toISOString(), bm: { bmId, accountIds: [accA], templateId: tplId } }) });
    await q(`update campaigns set status = 'agendada' where id = $1`, [c.body.id]);
    const refused = await api(ctx.url, owner, `/wa/bms/${bmId}`, { method: "DELETE" });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "bm_has_active_campaigns");
    await api(ctx.url, owner, `/campaigns/${c.body.id}/cancel`, { method: "POST" });
    const before = bus.controls.length;
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}`, { method: "DELETE" })).status, 204);
    assert.ok(bus.controls.slice(before).filter((x) => x.type === "account.remove").length >= 2);
    assert.equal((await api(ctx.url, owner, `/wa/bms/${bmId}`)).status, 404);
    configureClockForTests(realClock);
    void sleepTick;
  });
});
