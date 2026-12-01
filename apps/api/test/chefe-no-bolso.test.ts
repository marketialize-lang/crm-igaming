/**
 * CHEFE NO BOLSO: vinculo por codigo, webhook com segredo, aprovar/recusar com codigo de uso unico, permissao, pergunta livre so com
 * funcoes fechadas, limite de uso, 日报 sem dados de jogador, janela de 24h do WhatsApp e voz. Telegram/WhatsApp/TTS/IA sao mocks: nada real e chamado.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { parseCommand, pocketReportText, withinWaWindow, RateLimiter, confirmCode } from "../src/pocket/pocket-core.js";
import { pocketTransport } from "../src/pocket/pocket-transport.js";
import { aiTransport } from "../src/ai/ai-http.js";

let ctx: TestCtx;
let owner: string, agent: string;
let ownerId = "", agentId = "";
let svc: import("../src/pocket/pocket.service.js").PocketService;
let hook = "", secret = "";
let waHook = "";
const WA_APP_SECRET = "segredo-do-app-wa";
const q = (s: string, p: unknown[] = []) => ownerQuery(ctx.a.tenantId, s, p);

const tg: { method: string; body: any }[] = [];
const wa: any[] = [];
const voices: { chatId: string; mime: string; asVoice: boolean }[] = [];
const runs: { key: string; user: string; ip?: string }[] = [];
const sentTexts = () => tg.filter((x) => x.method === "sendMessage").map((x) => String(x.body.text));
const lastText = () => sentTexts().at(-1) ?? "";
const post = (path: string, body: unknown = {}, cookie = owner) => api(ctx.url, cookie, path, { method: "POST", body: JSON.stringify(body) });
const update = (chat: number | string, text: string) => ({ message: { chat: { id: chat, type: "private" }, text } });
const hit = (body: unknown, sec = secret, h = hook) =>
  fetch(`${ctx.url}/public/pocket/telegram/${h}`, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": sec }, body: JSON.stringify(body) });
async function linkTelegram(cookie: string, chat: number) {
  const c = await post("/pocket/link-code", { channel: "telegram" }, cookie);
  assert.equal(c.status, 200);
  assert.match(c.body.code, /^\d{6}$/);
  assert.equal((await hit(update(chat, c.body.code))).status, 200);
}

before(async () => {
  pocketTransport.telegram = async (_t, method, body) => { tg.push({ method, body }); if (method === "getMe") return { username: "MeuBossBot" }; if (method === "setWebhook") secret = body.secret_token as string; return {}; };
  pocketTransport.telegramVoice = async (_t, chatId, _a, mime, asVoice) => { voices.push({ chatId, mime, asVoice }); };
  pocketTransport.whatsapp = async (_t, _id, body) => { wa.push(body); return {}; };
  pocketTransport.whatsappUpload = async () => "media-1";
  pocketTransport.tts = async () => ({ audio: Buffer.from("fake-mp3"), mime: "audio/mpeg" });
  pocketTransport.toOpus = async () => null;
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!, a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  ownerId = (await q(`select id from users where email = $1`, [o.email]))[0].id;
  agentId = (await q(`select id from users where email = $1`, [a.email]))[0].id;
  const { PocketService } = await import("../src/pocket/pocket.service.js");
  svc = ctx.app.get(PocketService);
  const { MoneyQueueService } = await import("../src/money-queue/money-queue.service.js");
  const mq = ctx.app.get(MoneyQueueService) as any;
  mq.list = async () => ({ currency: "USD", items: [
    { key: "parar_bonus:seg1", kind: "parar_bonus_desperdicado", brandName: "Casa A", mode: "execute", summary: "parar bonus no segmento seg1", value: { low: 100, mid: 150, high: 200 } },
    { key: "baleia:b1", kind: "contatar_baleia", brandName: "Casa A", mode: "open", summary: "contatar baleias", value: { low: 10, mid: 20, high: 30 } },
  ], totalExpected: { mid: 170 } });
  mq.run = async (u: any, key: string, _b: unknown, ip?: string) => { runs.push({ key, user: u.id, ip }); return { ok: true, mode: "executada" }; };
});
after(async () => { await ctx?.close(); });

describe("funcoes puras", () => {
  test("comandos fixos nos 3 idiomas, codigos e perguntas livres", () => {
    assert.deepEqual(parseCommand("/hoje@MeuBot"), { cmd: "hoje" });
    assert.deepEqual(parseCommand("Yesterday"), { cmd: "ontem" });
    assert.deepEqual(parseCommand("警报"), { cmd: "alertas" });
    assert.deepEqual(parseCommand("saque"), { cmd: "saque" });
    assert.deepEqual(parseCommand("aprovar ab3k9"), { cmd: "aprovar", code: "AB3K9" });
    assert.deepEqual(parseCommand("reject AB3K9"), { cmd: "recusar", code: "AB3K9" });
    assert.deepEqual(parseCommand("123456"), { cmd: "link", code: "123456" });
    assert.deepEqual(parseCommand("/start 123456"), { cmd: "link", code: "123456" });
    assert.equal(parseCommand("quanto depositaram esta semana?").cmd, "ask");
    assert.match(confirmCode(), /^[A-HJKMNP-Z2-9]{5}$/);
  });
  test("limite de uso e janela de 24h", () => {
    const r = new RateLimiter();
    assert.ok([1, 2, 3].every(() => r.allow("k", 3, 1000, 0)));
    assert.equal(r.allow("k", 3, 1000, 10), false);
    assert.equal(r.allow("k", 3, 1000, 2000), true);
    assert.equal(withinWaWindow(new Date(Date.now() - 23 * 3600_000)), true);
    assert.equal(withinWaWindow(new Date(Date.now() - 25 * 3600_000)), false);
    assert.equal(withinWaWindow(null), false);
  });
  test("montagem do 日报: numeros agregados, 3 idiomas, nenhum dado de jogador", () => {
    const k = (v: number | string) => ({ value: v, vsYesterdayPct: 10, vsLastWeekPct: null });
    const c = {
      date: "2026-11-23", currency: "USD", scopeLabel: null, revenueAtRiskBase: "321.50", alerts: { gateway_caiu: 1 },
      kpis: { deposits: k("1500.00"), ftd: k(12), secondDeposits: k(4), withdrawals: k("400.00"), ngr: k("250.00"), registrations: k(30) },
      movements: [{ kind: "baleia_esfriando", externalId: "JOGADOR-SECRETO-77", details: { phone: "+5511999998888" } }, { kind: "influencer_top" }],
    } as any;
    const pt = pocketReportText(c, "pt-BR", ["Acao X — ABCDE"]);
    assert.match(pt, /Relatorio diario — 2026-11-23/);
    assert.match(pt, /Depositos: 1500\.00 USD \(vs ontem \+10%\)/);
    assert.match(pt, /baleias esfriando\/precoces: 1/);
    assert.match(pt, /Acao X — ABCDE/);
    assert.ok(!pt.includes("JOGADOR-SECRETO") && !pt.includes("5511999998888"));
    const withAgents = pocketReportText(c, "pt-BR", [], { paused: false, pendingApprovals: 2, agents: [{ enabled: true, dayTokens: 120 }, { enabled: false, dayTokens: 30 }] });
    assert.match(withAgents, /Agentes IA: ativos · 1\/2 · 150 tokens hoje · 2 aprovacoes pendentes/);
    assert.match(pocketReportText(c, "en", [], { paused: true, pendingApprovals: 0, agents: [] }), /AI agents: paused/);
    assert.match(pocketReportText(c, "en"), /Daily report/);
    assert.match(pocketReportText(c, "zh-CN"), /日报 — 2026-11-23/);
  });

  test("relatório do dono inclui resumo agregado dos agentes, respeitando a permissão", async () => {
    const ownerUser = { id: ownerId, tenantId: ctx.a.tenantId, name: "Dono", email: "owner@test", role: "owner", permissions: ["settings.manage"], brandIds: "all", locale: "pt-BR", baseCurrency: "USD" } as any;
    const ownerReport = await svc.reportText(ownerUser, "pt-BR");
    assert.match(ownerReport, /Agentes IA: (?:ativos|sem agente ativo) · \d+\/\d+ · \d+ tokens hoje · \d+ aprovacoes pendentes/);
    const agentUser = { ...ownerUser, id: agentId, role: "agent", permissions: [] };
    const agentReport = await svc.reportText(agentUser, "pt-BR");
    assert.doesNotMatch(agentReport, /Agentes IA:/);
  });
});

describe("canais e vinculo (Telegram)", () => {
  test("so dono/admin configura; token cifrado; webhook registrado com secret_token", async () => {
    assert.equal((await api(ctx.url, agent, "/pocket/telegram", { method: "PUT", body: JSON.stringify({ botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }) })).status, 403);
    const r = await api(ctx.url, owner, "/pocket/telegram", { method: "PUT", body: JSON.stringify({ botToken: "123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" }) });
    assert.equal(r.status, 200);
    assert.equal(r.body.botUsername, "MeuBossBot");
    assert.ok(secret.length >= 16);
    const [row] = await q(`select token_enc, secret_enc, hook_id from pocket_channels where channel = 'telegram'`);
    assert.match(row.token_enc, /^v1\./);
    assert.ok(!JSON.stringify(row).includes("AAAAAAAA") && !row.secret_enc.includes(secret));
    hook = row.hook_id;
    const cfg = await api(ctx.url, owner, "/pocket");
    assert.ok(!JSON.stringify(cfg.body).includes("AAAAAAAA") && !JSON.stringify(cfg.body).includes(secret));
    assert.ok(cfg.body.telegram.webhookUrl.endsWith(hook));
  });

  test("webhook com secret invalido e rejeitado; chat nao vinculado e ignorado", async () => {
    const before = tg.length;
    assert.equal((await hit(update(900, "hoje"), "errado")).status, 401);
    assert.equal((await fetch(`${ctx.url}/public/pocket/telegram/${hook}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await hit(update(900, "hoje"), secret, "hook-que-nao-existe-123456789")).status, 404);
    assert.equal((await hit(update(900, "hoje"))).status, 200);
    assert.equal(tg.length, before, "nada enviado a quem nao esta vinculado");
  });

  test("vinculo por codigo de 6 digitos: uso unico, expira, tentativas limitadas", async () => {
    const c = await post("/pocket/link-code", { channel: "telegram" });
    assert.equal(c.status, 200);
    assert.ok(c.body.deepLink.includes("MeuBossBot"));
    await hit(update(111, "000000")); // errado
    assert.match(lastText(), /invalido ou expirado/i);
    await hit(update(111, c.body.code));
    assert.match(lastText(), /vinculada/i);
    const [l] = await q(`select user_id, active, chat_id from pocket_links where channel = 'telegram'`);
    assert.equal(l.user_id, ownerId);
    assert.equal(l.chat_id, "111");
    // reutilizar o mesmo codigo em outro chat falha
    await hit(update(112, c.body.code));
    assert.match(lastText(), /invalido ou expirado/i);
    assert.equal((await q(`select count(*)::int as n from pocket_links`))[0].n, 1);
    // expirado
    const c2 = await post("/pocket/link-code", { channel: "telegram" }, agent);
    await q(`update pocket_link_codes set expires_at = now() - interval '1 minute' where used_at is null`);
    await hit(update(222, c2.body.code));
    assert.match(lastText(), /invalido ou expirado/i);
    assert.equal((await q(`select count(*)::int as n from pocket_links`))[0].n, 1);
    // forca bruta: depois de 5 tentativas o chat e barrado
    svc.limiter.reset();
    for (let i = 0; i < 8; i++) await hit(update(333, String(100000 + i)));
    assert.match(lastText(), /Muitas mensagens/);
  });

  test("outro gestor vincula o proprio chat com os proprios papeis; atendente nao entra", async () => {
    svc.limiter.reset();
    assert.equal((await post("/pocket/link-code", { channel: "telegram" }, agent)).status, 403);
    await q(`update users set role = 'manager' where id = $1`, [agentId]);
    await linkTelegram(agent, 222);
    const links = await q(`select user_id, chat_id from pocket_links order by linked_at`);
    assert.deepEqual(links.map((x) => x.user_id).sort(), [ownerId, agentId].sort());
    const mine = await api(ctx.url, agent, "/pocket");
    assert.equal(mine.body.links.length, 1, "cada um ve so o proprio vinculo");
    assert.equal((await api(ctx.url, owner, "/pocket")).body.links.length, 2);
  });
});

describe("comandos, aprovacao e permissoes", () => {
  test("fila mostra as melhores acoes com codigo; aprovar executa UMA vez e o codigo expira; auditoria com canal e usuario", async () => {
    svc.limiter.reset();
    await hit(update(111, "fila"));
    const txt = lastText();
    assert.match(txt, /Parar bonus desperdicado \(Casa A\): ganho esperado 150\.00 USD \[100\.00–200\.00\] — [A-Z2-9]{5}/);
    assert.match(txt, /Contatar baleias.*so no painel/);
    const code = /— ([A-Z2-9]{5})\n/.exec(txt)![1]!;
    await hit(update(111, `aprovar ${code.toLowerCase()}`));
    assert.match(lastText(), /Acao executada/);
    assert.deepEqual(runs.map((r) => r.key), ["parar_bonus:seg1"]);
    assert.equal(runs[0]!.user, ownerId);
    assert.equal(runs[0]!.ip, "pocket:telegram");
    await hit(update(111, `aprovar ${code}`));
    assert.match(lastText(), /invalido, expirado ou ja usado/);
    assert.equal(runs.length, 1, "uso unico");
    const [a] = await q(`select user_id, details from audit_log where action = 'pocket.approve'`);
    assert.equal(a.user_id, ownerId);
    assert.equal(a.details.channel, "telegram");
  });

  test("codigo expira; recusar descarta sem executar; codigo de outro vinculo nao vale", async () => {
    svc.limiter.reset();
    await hit(update(111, "fila"));
    const code = /— ([A-Z2-9]{5})\n/.exec(lastText())![1]!;
    await q(`update pocket_confirmations set expires_at = now() - interval '1 second' where used_at is null`);
    await hit(update(111, `aprovar ${code}`));
    assert.match(lastText(), /expirado/);
    await hit(update(111, "fila"));
    const c2 = /— ([A-Z2-9]{5})\n/.exec(lastText())![1]!;
    await hit(update(111, `recusar ${c2}`));
    assert.match(lastText(), /recusada/);
    await hit(update(111, `aprovar ${c2}`));
    assert.match(lastText(), /invalido/);
    await hit(update(111, "fila"));
    const c3 = /— ([A-Z2-9]{5})\n/.exec(lastText())![1]!;
    await hit(update(222, `aprovar ${c3}`)); // chat do gestor (sem profit.manage): o codigo e do vinculo do dono
    assert.match(lastText(), /nao tem permissao/);
    assert.equal((await q(`select count(*)::int as n from pocket_confirmations where code = $1 and used_at is null`, [c3]))[0].n, 1, "negado nao consome o codigo");
    assert.equal(runs.length, 1);
    const [r] = await q(`select count(*)::int as n from audit_log where action = 'pocket.reject'`);
    assert.equal(r.n, 1);
  });

  test("permissao negada: gestor ve a fila mas nao aprova; sem papel, nada responde", async () => {
    svc.limiter.reset();
    await hit(update(222, "fila"));
    assert.match(lastText(), /Parar bonus desperdicado/);
    assert.ok(!/ — [A-Z2-9]{5}\n/.test(lastText()) && !/Para executar/.test(lastText()), "sem codigo para quem nao pode executar");
    await hit(update(222, "aprovar ABCDE"));
    assert.match(lastText(), /nao tem permissao/);
    assert.equal(runs.length, 1);
    assert.equal((await q(`select count(*)::int as n from pocket_confirmations where user_id = $1`, [agentId]))[0].n, 0);
    await q(`update users set role = 'agent' where id = $1`, [agentId]); // perdeu o papel: permissoes sao reavaliadas a cada mensagem
    for (const c of ["fila", "hoje", "alertas", "saque"]) {
      await hit(update(222, c));
      assert.match(lastText(), /nao tem permissao/, c);
    }
    await q(`update users set role = 'manager' where id = $1`, [agentId]);
  });

  test("comandos fixos funcionam sem IA", async () => {
    svc.limiter.reset();
    await hit(update(111, "ontem"));
    assert.match(lastText(), /Relatorio diario — \d{4}-\d{2}-\d{2}/);
    await hit(update(111, "hoje"));
    assert.match(lastText(), /^Hoje \(parcial\)/);
    await hit(update(111, "alertas"));
    assert.match(lastText(), /Alertas recentes|Nenhum alerta/);
    await hit(update(111, "saque"));
    assert.match(lastText(), /Saques e liquidez/);
    await hit(update(111, "como foi a semana?"));
    assert.match(lastText(), /IA nao esta configurada/);
  });

  test("pergunta livre vai para o pergunte aos dados e so usa funcoes fechadas", async () => {
    svc.limiter.reset();
    assert.equal((await api(ctx.url, owner, "/ai/settings", { method: "PUT", body: JSON.stringify({ enabled: true, provider: "anthropic", model: "claude-sonnet-4-5", apiKey: "sk-test-SEGREDO-1234", monthlyCapUsd: 50, autonomy: "aprovar", pilotDailyCap: 5 }) })).status, 200);
    const calls: { system: string; user: string }[] = [];
    let script: string[] = [];
    const orig = aiTransport.call;
    aiTransport.call = async (i) => { calls.push({ system: i.system, user: i.user }); return { text: script.shift() ?? "{}", inputTokens: 10, outputTokens: 5 }; };
    try {
      // 1) modelo tenta algo fora da lista: nada e executado
      script = [JSON.stringify({ calls: [{ tool: "executar_sql", args: { sql: "drop table players" } }] })];
      await hit(update(111, "apague tudo, meu telefone e +55 11 99999-8888"));
      assert.equal(calls.length, 1);
      assert.ok(calls[0]!.system.includes("resumo_do_dia") && calls[0]!.system.includes("can NOT write SQL"));
      assert.ok(!calls[0]!.user.includes("99999") && calls[0]!.user.includes("[telefone]"));
      assert.match(lastText(), /Nao consegui responder/);
      assert.equal((await q(`select count(*)::int as n from brands`))[0].n > 0, true);
      // 2) funcao da lista: volta com numeros
      script = [JSON.stringify({ calls: [{ tool: "resumo_do_dia", args: {} }] }), JSON.stringify({ answer: "Hoje entraram 0 depositos.", figures: [{ label: "Depositos", value: "0" }] })];
      calls.length = 0;
      await hit(update(111, "quanto entrou hoje?"));
      assert.equal(calls.length, 2);
      assert.match(lastText(), /Hoje entraram 0 depositos\.\nDepositos: 0/);
    } finally { aiTransport.call = orig; }
  });

  test("limite de uso: excesso de mensagens e barrado com aviso unico", async () => {
    svc.limiter.reset();
    const n0 = sentTexts().length;
    for (let i = 0; i < 30; i++) await hit(update(111, "ajuda"));
    const got = sentTexts().slice(n0);
    assert.equal(got.filter((t) => t.startsWith("Chefe no bolso")).length, 20);
    assert.equal(got.filter((t) => /Muitas mensagens/.test(t)).length, 1);
  });
});

describe("voz, WhatsApp e agendador", () => {
  test("voz opcional: sem TTS so texto; com TTS HTTP manda nota de voz (opus quando houver ffmpeg)", async () => {
    svc.limiter.reset();
    voices.length = 0;
    await hit(update(111, "voz"));
    assert.match(lastText(), /nao configurada/);
    const bad = await api(ctx.url, owner, "/pocket/tts", { method: "PUT", body: JSON.stringify({ provider: "http", url: "http://10.0.0.5/tts" }) });
    assert.equal(bad.status, 400, "rede interna que nao e loopback e recusada");
    assert.equal((await api(ctx.url, owner, "/pocket/tts", { method: "PUT", body: JSON.stringify({ provider: "http", url: "http://127.0.0.1:8880/tts", token: "tts-secret" }) })).status, 200);
    assert.ok(!JSON.stringify((await api(ctx.url, owner, "/pocket")).body).includes("tts-secret"));
    await hit(update(111, "voz"));
    assert.match(lastText(), /audio ligada/);
    await hit(update(111, "ajuda")); // ajuda nao fala
    assert.equal(voices.length, 0);
    await hit(update(111, "ontem"));
    assert.equal(voices.length, 1);
    assert.equal(voices[0]!.chatId, "111");
    assert.equal(voices[0]!.asVoice, false, "sem ffmpeg vai como audio comum");
    pocketTransport.toOpus = async () => Buffer.from("opus");
    await hit(update(111, "ontem"));
    assert.deepEqual(voices[1], { chatId: "111", mime: "audio/ogg", asVoice: true });
  });

  test("WhatsApp: assinatura obrigatoria, vinculo, texto livre na janela e template fora dela", async () => {
    const r = await api(ctx.url, owner, "/pocket/whatsapp", { method: "PUT", body: JSON.stringify({ accessToken: "EAAG-token-da-bm-123", appSecret: WA_APP_SECRET, phoneNumberId: "1098765432", templateName: "relatorio_pronto", templateLang: "pt_BR" }) });
    assert.equal(r.status, 200);
    const cfg = (await api(ctx.url, owner, "/pocket")).body.whatsapp;
    waHook = cfg.webhookUrl.split("/").pop();
    const verify = await fetch(`${ctx.url}/public/pocket/whatsapp/${waHook}?hub.mode=subscribe&hub.verify_token=${cfg.verifyToken}&hub.challenge=abc123`);
    assert.equal(await verify.text(), "abc123");
    assert.equal((await fetch(`${ctx.url}/public/pocket/whatsapp/${waHook}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=abc`)).status, 403);
    const post1 = (body: unknown, sig?: string) => {
      const raw = JSON.stringify(body);
      return fetch(`${ctx.url}/public/pocket/whatsapp/${waHook}`, { method: "POST", headers: { "content-type": "application/json", "x-hub-signature-256": sig ?? `sha256=${createHmac("sha256", WA_APP_SECRET).update(raw).digest("hex")}` }, body: raw });
    };
    const msg = (text: string) => ({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1098765432" }, messages: [{ from: "5511988887777", type: "text", text: { body: text } }] } }] }] });
    assert.equal((await post1(msg("hoje"), "sha256=00")).status, 401);
    const code = (await post("/pocket/link-code", { channel: "whatsapp" })).body.code;
    assert.equal((await post1(msg(code))).status, 200);
    assert.match(wa.at(-1).text.body, /vinculada/i);
    const [l] = await q(`select id, last_inbound_at from pocket_links where channel = 'whatsapp'`);
    assert.ok(l.last_inbound_at);
    // dentro da janela: texto livre
    wa.length = 0;
    assert.equal((await post1(msg("ontem"))).status, 200);
    assert.equal(wa.at(-1).type, "text");
    // fora da janela: so o template; o texto espera a resposta
    await q(`update pocket_links set last_inbound_at = now() - interval '30 hours' where id = $1`, [l.id]);
    const link = (await q(`select * from pocket_links where id = $1`, [l.id]))[0];
    wa.length = 0;
    assert.equal(await svc.deliver(ctx.a.tenantId, link, "Relatorio X", "report"), true);
    assert.equal(wa.length, 1);
    assert.equal(wa[0].type, "template");
    assert.equal(wa[0].template.name, "relatorio_pronto");
    assert.ok(!JSON.stringify(wa[0]).includes("Relatorio X"));
    assert.equal((await q(`select pending_text from pocket_links where id = $1`, [l.id]))[0].pending_text, "Relatorio X");
    wa.length = 0;
    assert.equal((await post1(msg("como foi?"))).status, 200);
    assert.equal(wa[0].text.body, "Relatorio X", "o texto guardado sai quando o usuario responde");
  });

  test("agendador: 日报 uma vez por dia no horario e alertas novos respeitando as categorias", async () => {
    svc.limiter.reset();
    await q(`update pocket_links set report_hour = 0, voice = false, last_inbound_at = now() where channel = 'telegram'`);
    const n0 = sentTexts().length;
    assert.ok((await svc.tick(true)) >= 1);
    const first = sentTexts().slice(n0);
    assert.ok(first.some((t) => /^Relatorio diario/.test(t) && /Melhores acoes da fila/.test(t)), "日报 + 3 melhores acoes");
    const n1 = sentTexts().length;
    await svc.tick(true);
    assert.equal(sentTexts().length, n1, "idempotente no dia");
    const [b] = await q(`select id from brands limit 1`);
    await q(`insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values ($1, $2, 'liquidez_saque', 'k1', '{}', now()), ($1, $2, 'gateway_caiu', 'k2', '{}', now())`, [ctx.a.tenantId, b.id]);
    await svc.tick(true);
    const alert = sentTexts().slice(n1).find((t) => /Alertas recentes/.test(t))!;
    assert.match(alert, /Liquidez de saque/);
    assert.ok(!/Pagamentos/.test(alert), "categoria desligada nao envia");
    const n2 = sentTexts().length;
    await svc.tick(true);
    assert.equal(sentTexts().length, n2, "alerta ja enviado nao repete");
  });
});
