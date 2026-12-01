/** BM de disparo no gateway: conectar/sincronizar (mock da Graph API), criar modelo, webhook de status de modelo, BM simulada. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CloudApiProvider, parseCloudWebhook } from "../providers/cloud.js";
import { harness, TENANT, BRAND } from "./helpers.js";
import { account } from "./helpers.js";

type Call = { url: string; method: string; auth: string | null; body: any };

function mockGraph(routes: (url: URL, method: string, body: any) => { status?: number; json: unknown; headers?: Record<string, string> } | undefined) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? typeof init.body === "string" ? JSON.parse(init.body) : Buffer.from(init.body as ArrayBuffer) : undefined;
    calls.push({ url: String(input), method: init?.method ?? "GET", auth: (init?.headers as Record<string, string>)?.authorization ?? null, body });
    const r = routes(url, init?.method ?? "GET", body) ?? { status: 404, json: { error: { message: "rota nao mockada", code: 100 } } };
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: r.headers });
  }) as typeof fetch;
  return { fn, calls };
}

const BM = { tenantId: TENANT, brandId: BRAND, bmId: "bm-1", wabaId: "1234567890", accessTokenEnc: "TOKEN-DA-BM", apiVersion: "v23.0", simulated: false };

function cloudHarness(routes: Parameters<typeof mockGraph>[0], appId = "") {
  const h = harness();
  const g = mockGraph(routes);
  h.providers.set("cloud", new CloudApiProvider({ ...h.ctx, fetch: g.fn }, undefined, appId));
  return { ...h, ...g };
}

const graphOk = (url: URL, method: string, body: any) => {
  if (method === "GET" && url.pathname === "/v23.0/1234567890") return { json: { id: "1234567890", name: "BM da Casa X" } };
  if (method === "GET" && url.pathname === "/v23.0/1234567890/phone_numbers") {
    if (!url.searchParams.get("after")) {
      return { json: { data: [{ id: "111111111", display_phone_number: "+55 11 98888-7777", verified_name: "Casa X", quality_rating: "GREEN", messaging_limit_tier: "TIER_1K", status: "CONNECTED" }], paging: { cursors: { after: "CUR1" }, next: "https://x" } } };
    }
    return { json: { data: [
      { id: "222222222", display_phone_number: "+55 11 97777-6666", verified_name: "Casa X 2", quality_rating: "RED", messaging_limit_tier: "TIER_250", status: "FLAGGED" },
      { id: "bad-id", display_phone_number: "+55 11 90000-0000", status: "CONNECTED" },
    ] } };
  }
  if (method === "GET" && url.pathname === "/v23.0/1234567890/message_templates") {
    return { json: { data: [
      { id: "900", name: "boas_vindas", language: "pt_BR", status: "APPROVED", category: "MARKETING", components: [{ type: "BODY", text: "Oi {{1}} e tal e tal e tal" }], rejected_reason: "NONE" },
      { id: "901", name: "oferta", language: "en", status: "REJECTED", category: "MARKETING", components: [], rejected_reason: "INVALID_FORMAT" },
    ] } };
  }
  if (method === "POST" && url.pathname === "/v23.0/1234567890/message_templates") return { json: { id: "777", status: "PENDING", category: body.category } };
  return undefined;
};

test("bm.sync: valida o token, lista os numeros (paginado, com tier e qualidade) e os modelos; ignora id invalido", async () => {
  const h = cloudHarness(graphOk);
  await h.gw.handleControl({ type: "bm.sync", ...BM });
  const ev = h.events.find((e) => e.type === "bm.synced") as any;
  assert.ok(ev, "evento bm.synced");
  assert.equal(ev.ok, true);
  assert.equal(ev.bmId, "bm-1");
  assert.equal(ev.name, "BM da Casa X");
  assert.deepEqual(ev.phoneNumbers.map((n: any) => [n.phoneNumberId, n.phoneNumber, n.quality, n.messagingTier, n.status]), [
    ["111111111", "+5511988887777", "GREEN", "TIER_1K", "connected"],
    ["222222222", "+5511977776666", "RED", "TIER_250", "restricted"],
  ]);
  assert.deepEqual(ev.templates.map((t: any) => [t.name, t.language, t.status, t.reason]), [["boas_vindas", "pt_BR", "APPROVED", null], ["oferta", "en", "REJECTED", "INVALID_FORMAT"]]);
  assert.ok(h.calls.every((c) => c.auth === "Bearer TOKEN-DA-BM" && c.method === "GET"), "so leitura, com o token da BM");
  assert.ok(!JSON.stringify(ev).includes("TOKEN-DA-BM"), "o evento nunca carrega o token");
});

test("bm.sync: token invalido (190) vira bm.synced ok:false sem numeros; erro transitorio (5xx) volta para a fila", async () => {
  const bad = cloudHarness(() => ({ status: 401, json: { error: { message: "Invalid OAuth access token", code: 190 } } }));
  await bad.gw.handleControl({ type: "bm.sync", ...BM });
  const ev = bad.events.find((e) => e.type === "bm.synced") as any;
  assert.equal(ev.ok, false);
  assert.equal(ev.errorCode, "190");
  assert.deepEqual(ev.phoneNumbers, []);

  const flaky = cloudHarness(() => ({ status: 503, json: { error: { message: "indisponivel" } } }));
  await assert.rejects(flaky.gw.handleControl({ type: "bm.sync", ...BM }), /indisponivel/);
  assert.equal(flaky.events.filter((e) => e.type === "bm.synced").length, 0);
});

test("bm.sync: lista de modelos falhando nao invalida os numeros (templates: null)", async () => {
  const h = cloudHarness((u, m, b) => (u.pathname.endsWith("/message_templates") ? { status: 400, json: { error: { message: "sem permissao", code: 100 } } } : graphOk(u, m, b)));
  await h.gw.handleControl({ type: "bm.sync", ...BM });
  const ev = h.events.find((e) => e.type === "bm.synced") as any;
  assert.equal(ev.ok, true);
  assert.equal(ev.phoneNumbers.length, 2);
  assert.equal(ev.templates, null);
});

test("bm.template.create: POST /{waba}/message_templates com categoria/idioma/componentes; recusa na hora volta com o motivo", async () => {
  const h = cloudHarness(graphOk);
  const components = [{ type: "BODY", text: "Oi {{1}}, seu bonus esta pronto para usar hoje.", example: { body_text: [["Maria"]] } }];
  await h.gw.handleControl({ type: "bm.template.create", ...BM, templateId: "t-1", name: "bonus_pronto", language: "pt_BR", category: "MARKETING", components });
  const post = h.calls.find((c) => c.method === "POST")!;
  assert.match(post.url, /\/v23\.0\/1234567890\/message_templates$/);
  assert.deepEqual(post.body, { name: "bonus_pronto", language: "pt_BR", category: "MARKETING", components });
  const ok = h.events.find((e) => e.type === "bm.template_submitted") as any;
  assert.deepEqual([ok.ok, ok.templateId, ok.metaTemplateId, ok.status], [true, "t-1", "777", "PENDING"]);

  const rej = cloudHarness(() => ({ status: 400, json: { error: { message: "Invalid parameter", code: 100, error_user_msg: "O corpo termina com variavel" } } }));
  await rej.gw.handleControl({ type: "bm.template.create", ...BM, templateId: "t-2", name: "x_y", language: "en", category: "UTILITY", components });
  const e2 = rej.events.find((e) => e.type === "bm.template_submitted") as any;
  assert.equal(e2.ok, false);
  assert.match(e2.error, /O corpo termina com variavel/);
});

test("BM template HEADER IMAGE: faz upload resumível autenticado e troca bytes privados por header_handle", async () => {
  const routes = (url: URL, method: string, body: any) => {
    if (method === "POST" && url.pathname === "/v23.0/12345/uploads") return { json: { id: "upload:session-1" } };
    if (method === "POST" && url.pathname === "/v23.0/upload:session-1") return { json: { h: "4::meta-handle" } };
    return graphOk(url, method, body);
  };
  const h = cloudHarness(routes, "12345");
  const png = Buffer.from("89504e470d0a1a0a01020304", "hex");
  const command = { type: "bm.template.create" as const, ...BM, templateId: "t-img", name: "imagem_casa", language: "pt_BR" as const, category: "MARKETING" as const,
    components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Oi {{1}}", example: { body_text: [["Maria"]] } }],
    mediaAsset: { assetId: "11111111-1111-4111-8111-111111111111", pngBase64: png.toString("base64") } };
  await h.gw.handleControl(command);
  const init = h.calls.find((c) => c.url.includes("/uploads?"))!;
  assert.match(init.url, /\/v23\.0\/12345\/uploads\?file_length=12&file_type=image%2Fpng$/);
  assert.equal(init.method, "POST");
  assert.equal(init.auth, "Bearer TOKEN-DA-BM");
  const upload = h.calls.find((c) => c.url.endsWith("/upload:session-1"))!;
  assert.ok(Buffer.isBuffer(upload.body));
  assert.equal(upload.body.length, png.length);
  const post = h.calls.find((c) => c.url.endsWith("/1234567890/message_templates"))!;
  assert.deepEqual(post.body.components[0], { type: "HEADER", format: "IMAGE", example: { header_handle: ["4::meta-handle"] } });
  assert.ok(!JSON.stringify(post.body).includes("https://"), "o template recebe o handle Meta, nunca uma URL fornecida pelo cliente");
  assert.equal((h.events.find((e) => e.type === "bm.template_submitted") as any).ok, true);

  const noApp = cloudHarness(routes);
  await noApp.gw.handleControl(command);
  const blocked = noApp.events.find((e) => e.type === "bm.template_submitted") as any;
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errorCode, "meta_app_id_missing");
  assert.equal(noApp.calls.length, 0, "sem app id não chama a Graph API");
});

test("bm.template.create: valida o contrato (nome, idioma e categoria)", async () => {
  const h = cloudHarness(graphOk);
  const base = { type: "bm.template.create" as const, ...BM, templateId: "t", components: [{ type: "BODY", text: "x" }] };
  await assert.rejects(h.gw.handleControl({ ...base, name: "Nome Invalido", language: "pt_BR", category: "MARKETING" }));
  await assert.rejects(h.gw.handleControl({ ...base, name: "ok", language: "fr", category: "MARKETING" }));
  await assert.rejects(h.gw.handleControl({ ...base, name: "ok", language: "pt_BR", category: "AUTHENTICATION" }));
});

test("webhook message_template_status_update vira bm.template_status (com motivo) e usa a casa da WABA; WABA desconhecida e ignorada", async () => {
  const h = cloudHarness(graphOk);
  const acc = account({ id: "acc-cloud", provider: "cloud", simulated: undefined, cloud: { phoneNumberId: "111111111", wabaId: "1234567890", accessTokenEnc: "t", apiVersion: "v23.0" } });
  await h.gw.handleControl({ type: "account.upsert", account: { ...acc, enabled: false } });
  const body = { object: "whatsapp_business_account", entry: [{ id: "1234567890", changes: [{ field: "message_template_status_update", value: { event: "REJECTED", message_template_id: 901, message_template_name: "oferta", message_template_language: "en", reason: "INVALID_FORMAT" } }] }] };
  const parsed = parseCloudWebhook(body, () => null, (w) => (w === "1234567890" ? ["acc-cloud"] : []));
  assert.equal(parsed.length, 1);
  await h.gw.handleProviderEvent(parsed[0]!);
  const ev = h.events.find((e) => e.type === "bm.template_status") as any;
  assert.deepEqual([ev.tenantId, ev.brandId, ev.wabaId, ev.name, ev.language, ev.status, ev.reason, ev.metaTemplateId], [TENANT, BRAND, "1234567890", "oferta", "en", "REJECTED", "INVALID_FORMAT", "901"]);
  assert.equal(parseCloudWebhook(body, () => null, () => []).length, 0);
  const none = parseCloudWebhook({ ...body, entry: [{ id: "1234567890", changes: [{ field: "message_template_status_update", value: { event: "APPROVED", message_template_id: 1, message_template_name: "a", message_template_language: "en", reason: "NONE" } }] }] }, () => null, () => ["acc-cloud"]);
  assert.equal((none[0] as any).reason, null);
});

test("BM simulada: bm.sync e bm.template.create nao chamam a Meta (provedor simulado)", async () => {
  const h = cloudHarness(() => { throw new Error("nao pode chamar a Meta"); });
  await h.gw.handleControl({ type: "bm.sync", ...BM, simulated: true });
  const ev = h.events.find((e) => e.type === "bm.synced") as any;
  assert.equal(ev.ok, true);
  assert.equal(ev.phoneNumbers.length, 2);
  assert.ok(ev.phoneNumbers.every((n: any) => /^\d{5,30}$/.test(n.phoneNumberId) && /^\+\d{6,15}$/.test(n.phoneNumber) && n.quality === "GREEN"));
  await h.gw.handleControl({ type: "bm.template.create", ...BM, simulated: true, templateId: "t-s", name: "sim_modelo", language: "zh_CN", category: "UTILITY", components: [{ type: "BODY", text: "x" }] });
  const t = h.events.find((e) => e.type === "bm.template_submitted") as any;
  assert.deepEqual([t.ok, t.status], [true, "PENDING"]);
  assert.equal(h.calls.length, 0);
});

test("notBefore no futuro adia o pedido sem reservar o requestId nem gastar limite; vencido envia normal", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-nb" }) });
  await new Promise((r) => setTimeout(r, 20));
  const { request, NOON_SP } = await import("./helpers.js");
  const until = new Date(NOON_SP.getTime() + 30_000);
  const r1 = await h.gw.handleSend(request({ requestId: "nb-1", notBefore: until.toISOString() }));
  assert.equal(r1.kind, "defer");
  assert.equal((r1 as any).until.getTime(), until.getTime());
  assert.ok(await h.store.claimRequest("nb-1"), "requestId continua livre");
  const r2 = await h.gw.handleSend(request({ requestId: "nb-2", notBefore: new Date(NOON_SP.getTime() - 1000).toISOString() }));
  assert.equal(r2.kind, "sent");
});
