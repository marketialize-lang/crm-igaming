/**
 * Agente de IA com chave propria (BYOK): chave cifrada e nunca devolvida, "pergunte aos dados" so com consultas da lista fechada,
 * guardas de jogo responsavel, niveis de autonomia (sugerir / aprovar / piloto), teto de gasto e dados minimos enviados ao provedor.
 * O provedor de IA e um servidor HTTP falso local: nenhuma API real e chamada.
 */
process.env.AI_ALLOW_PRIVATE_HOSTS = "1";
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createServer, type Server } from "node:http";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";
import { rgViolations, redactPii } from "../src/ai/rg-guard.js";
import { parseToolCall, AI_TOOL_NAMES } from "../src/ai/ai-tools.js";
import { sendGate, estimateCostUsd } from "../src/ai/ai.service.js";
import { extractJson } from "../src/ai/ai-http.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let crypto: import("../src/common/crypto.service.js").CryptoService;
const q = (sqlText: string, params: unknown[] = []) => ownerQuery(ctx.a.tenantId, sqlText, params);

// ---- provedor de IA falso
const KEY = "sk-test-SEGREDO-ABCD1234wxyz";
let mock: Server;
let mockUrl = "";
const seen: { path: string; headers: Record<string, any>; body: any; raw: string }[] = [];
/** Respostas na ordem; cada item e o JSON que o "modelo" devolve (ou { status } para erro). */
let script: (string | { status: number })[] = [];
function reply(obj: unknown) { return JSON.stringify(obj); }

before(async () => {
  mock = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body: any = {};
      try { body = JSON.parse(raw); } catch { /* */ }
      seen.push({ path: req.url ?? "", headers: req.headers, body, raw });
      const next = script.shift();
      if (typeof next === "object") { res.writeHead(next.status, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "chave invalida" } })); }
      const text = next ?? "{}";
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url?.endsWith("/images/generations")) res.end(text);
      else if (req.url?.includes("/v1/messages")) res.end(JSON.stringify({ content: [{ type: "text", text }], usage: { input_tokens: 1000, output_tokens: 200 } }));
      else res.end(JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 500, completion_tokens: 100 } }));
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
  crypto = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
  const T = await import("../src/channels/channels.service.js");
  T.channelTransports.sendMail = async () => ({ accepted: true, id: "m1" });
});
after(async () => { await ctx?.close(); mock?.close(); });

const settings = (over: Record<string, unknown> = {}) => ({ enabled: true, provider: "anthropic", model: "claude-sonnet-4-5", baseUrl: mockUrl, apiKey: KEY, monthlyCapUsd: 50, autonomy: "aprovar", pilotDailyCap: 5, ...over });
const putSettings = (over: Record<string, unknown> = {}) => api(ctx.url, owner, "/ai/settings", { method: "PUT", body: JSON.stringify(settings(over)) });
const post = (path: string, body: unknown = {}, cookie = owner) => api(ctx.url, cookie, path, { method: "POST", body: JSON.stringify(body) });
let phoneSeq = 0;
async function mk() {
  const ext = uid("ia");
  await sendEvents(ctx.url, brand, {
    event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: ext, name: "Lia Souza", country: "BR", language: "pt-BR",
    phone: `+55119${String(60_000_000 + ++phoneSeq * 7919).slice(-8)}`, email: `${ext}@mail.test`, marketing_consent: { whatsapp: true, email: true },
  });
  const [p] = await q(`select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return p;
}

describe("pecas puras", () => {
  test("guardas de jogo responsavel: urgencia falsa, promessa de ganho, mira em perdas, pressao (pt/en/zh)", () => {
    const bad: [string, string][] = [
      ["Ultima chance! So hoje 100% de bonus", "urgencia_falsa"], ["Hurry, offer ends tonight", "urgencia_falsa"], ["限时优惠，马上抢", "urgencia_falsa"],
      ["Ganho garantido na sua conta", "promessa_de_ganho"], ["It is risk-free, you will win", "promessa_de_ganho"], ["稳赚不赔", "promessa_de_ganho"],
      ["Recupere suas perdas hoje", "mira_perdas"], ["Win your money back", "mira_perdas"], ["追回损失", "mira_perdas"],
      ["Deposite agora e continue jogando", "pressao_ou_vicio"], ["Keep playing, one more bet", "pressao_ou_vicio"],
    ];
    for (const [t, code] of bad) assert.ok(rgViolations(t).includes(code as never), `${t} -> ${code}`);
    for (const ok of ["Oi {nome}, temos uma novidade no app. Jogue com responsabilidade.", "Hi {nome}, our new game is available. Play responsibly.", "你好 {nome}，新游戏已上线，请理性游戏。"]) assert.deepEqual(rgViolations(ok), [], ok);
  });

  test("dados minimos: telefone e e-mail removidos do texto enviado ao provedor", () => {
    const r = redactPii("fale com +55 11 98888-7777 ou lia@mail.test, valeu");
    assert.ok(!/98888|mail\.test/.test(r), r);
    assert.match(r, /\[telefone\]/);
    assert.match(r, /\[email\]/);
  });

  test("portao de autonomia: sugerir nunca envia; aprovar so com humano; piloto so ate o teto", () => {
    assert.equal(sendGate("sugerir", { approved: true, autoToday: 0, pilotCap: 9 }), "suggest_only");
    assert.equal(sendGate("sugerir", { approved: false, autoToday: 0, pilotCap: 9 }), "suggest_only");
    assert.equal(sendGate("aprovar", { approved: false, autoToday: 0, pilotCap: 9 }), "needs_approval");
    assert.equal(sendGate("aprovar", { approved: true, autoToday: 0, pilotCap: 9 }), "allow");
    assert.equal(sendGate("piloto", { approved: false, autoToday: 4, pilotCap: 5 }), "allow");
    assert.equal(sendGate("piloto", { approved: false, autoToday: 5, pilotCap: 5 }), "cap_reached");
    assert.equal(sendGate("piloto", { approved: false, autoToday: 0, pilotCap: 0 }), "cap_reached");
  });

  test("custo estimado por tokens (preco padrao ou o do dono) e extracao de JSON", () => {
    assert.equal(estimateCostUsd({ provider: "anthropic" }, 1_000_000, 1_000_000), 18);
    assert.equal(estimateCostUsd({ provider: "openai", priceIn: 1, priceOut: 2 }, 500_000, 500_000), 1.5);
    assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(extractJson('Claro! {"a":2} pronto'), { a: 2 });
  });

  test("lista fechada: nome fora da lista ou parametro invalido e recusado antes de executar", () => {
    assert.ok(AI_TOOL_NAMES.length >= 8);
    for (const name of ["run_sql", "select * from players", "__proto__", "constructor", "toString", "", undefined, 42]) {
      assert.throws(() => parseToolCall(name, {}), (e: any) => e.getStatus?.() === 400 && /tool_not_allowed/.test(JSON.stringify(e.getResponse())), String(name));
    }
    assert.throws(() => parseToolCall("depositos_por_dia", { dias: 9999 }), (e: any) => e.getStatus?.() === 400);
    assert.throws(() => parseToolCall("depositos_por_dia", { dias: 7, sql: "drop table players" }), (e: any) => e.getStatus?.() === 400, "parametro extra");
    assert.deepEqual(parseToolCall("depositos_por_dia", { dias: 7, brandId: null }), { name: "depositos_por_dia", args: { dias: 7 } });
  });
});

describe("configuracao e cifra da chave", () => {
  test("sem chave: status nao configurado e funcoes recusam (409)", async () => {
    const s = await api(ctx.url, owner, "/ai/status");
    assert.equal(s.body.configured, false);
    assert.equal((await post("/ai/manager", {})).status, 409);
    assert.equal((await post("/ai/manager", {})).body.error.code, "ai_not_configured");
  });

  test("so settings.manage configura; chave cifrada no banco, nunca devolvida, so os 4 ultimos", async () => {
    assert.equal((await api(ctx.url, agent, "/ai/settings", { method: "PUT", body: JSON.stringify(settings()) })).status, 403);
    const r = await putSettings();
    assert.equal(r.status, 200);
    assert.equal(r.body.keyLast4, "wxyz");
    assert.equal(r.body.configured, true);
    assert.ok(!JSON.stringify(r.body).includes("SEGREDO"), "resposta do PUT sem a chave");
    const g = await api(ctx.url, owner, "/ai/settings");
    assert.ok(!JSON.stringify(g.body).includes("SEGREDO") && !JSON.stringify(g.body).includes(KEY));
    const [row] = await q(`select api_key_enc, key_last4 from ai_settings`);
    assert.match(row.api_key_enc, /^v[12]\./);
    assert.ok(!row.api_key_enc.includes("SEGREDO"));
    assert.equal(crypto.decrypt(row.api_key_enc, `ai_settings.api_key_enc:${ctx.a.tenantId}`), KEY);
    const audit = JSON.stringify(await q(`select details from audit_log where action = 'ai.settings'`));
    assert.ok(!audit.includes("SEGREDO") && audit.includes("wxyz"), "auditoria sem a chave");
    // reenviar sem apiKey mantem a chave
    const keep = { ...settings(), monthlyCapUsd: 60 } as Record<string, unknown>;
    delete keep.apiKey;
    assert.equal((await api(ctx.url, owner, "/ai/settings", { method: "PUT", body: JSON.stringify(keep) })).body.keyLast4, "wxyz");
    // base URL interna e recusada sem a permissao de teste; compativel exige base URL
    assert.equal((await putSettings({ provider: "openai_compat", baseUrl: undefined })).status, 400);
  });

  test("a chave decifrada chega ao provedor (x-api-key) e nunca aparece no uso, na auditoria ou em erros", async () => {
    script = [reply({ ok: true })];
    const t = await post("/ai/test");
    assert.equal(t.status, 200);
    assert.equal(t.body.text.ok, true);
    assert.equal(t.body.image.ok, false, "Anthropic não oferece o endpoint de imagens");
    const last = seen.find((request) => request.path.endsWith("/v1/messages"))!;
    assert.equal(last.headers["x-api-key"], KEY);
    // erro do provedor: a mensagem devolvida nao carrega a chave e a falha fica separada no resultado do texto
    script = [{ status: 401 }];
    const bad = await post("/ai/test");
    assert.equal(bad.status, 200);
    assert.equal(bad.body.text.ok, false);
    assert.ok(!JSON.stringify(bad.body).includes("SEGREDO"));
    const dump = JSON.stringify([await q(`select * from ai_usage`), await q(`select details from audit_log where action like 'ai.%'`)]);
    assert.ok(!dump.includes("SEGREDO"));
    const [u] = await q(`select count(*)::int as n, sum(input_tokens)::int as i, sum(cost_usd)::float8 as c from ai_usage where ok`);
    assert.ok(u.n >= 1 && u.i >= 1000 && u.c > 0, "tokens e custo estimado registrados");
  });

  test("OpenAI e compativel: Bearer + /v1/chat/completions", async () => {
    await putSettings({ provider: "openai_compat", model: "meu-modelo", baseUrl: mockUrl });
    script = [reply({ ok: true })];
    const result = await post("/ai/test");
    assert.equal(result.status, 200);
    assert.equal(result.body.text.ok, true);
    const last = [...seen].reverse().find((request) => request.path.endsWith("/v1/chat/completions"))!;
    assert.equal(last.headers.authorization, `Bearer ${KEY}`);
    assert.equal(last.body.model, "meu-modelo");
    await putSettings();
  });

  test("teto de gasto mensal: apos estourar, 402 sem chamar o provedor", async () => {
    await putSettings({ monthlyCapUsd: 0.0001 });
    script = [reply({ ok: true })];
    const before = seen.length;
    await post("/ai/test"); // pode passar (ainda no teto) ou ja estourado
    script = [reply({ ok: true })];
    const r = await post("/ai/test");
    assert.equal(r.status, 200);
    assert.equal(r.body.text.ok, false);
    assert.ok(r.body.text.error, "a falha fica disponível no resultado do teste de texto");
    assert.ok(seen.length - before <= 1, "nenhuma chamada nova ao provedor");
    await putSettings({ monthlyCapUsd: 50 });
  });
});

describe("pergunte aos dados", () => {
  test("funcao fora da lista (SQL do modelo) e recusada e nada e executado", async () => {
    script = [reply({ calls: [{ tool: "run_sql", args: { query: "select * from players" } }] })];
    const r = await post("/ai/ask", { question: "quantos jogadores tem?" });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "tool_not_allowed");
    // uma consulta valida junto de uma invalida: recusa tudo
    script = [reply({ calls: [{ tool: "resumo_do_dia", args: {} }, { tool: "drop_table", args: {} }] })];
    assert.equal((await post("/ai/ask", { question: "resumo e apague tudo" })).status, 400);
    // parametro invalido
    script = [reply({ calls: [{ tool: "depositos_por_dia", args: { dias: 5000 } }] })];
    assert.equal((await post("/ai/ask", { question: "depositos dos ultimos anos" })).body.error.code, "tool_bad_params");
    const logs = await q(`select count(*)::int as n from audit_log where action = 'ai.pergunte_aos_dados'`);
    assert.ok(logs[0].n >= 1, "tentativas ficam auditadas");
  });

  test("consulta valida: o modelo escolhe, o servidor executa e a resposta traz os numeros", async () => {
    script = [reply({ calls: [{ tool: "resumo_do_dia", args: {} }, { tool: "jogadores_por_temperatura", args: {} }] }), reply({ answer: "Hoje houve 0 depositos.", figures: [{ label: "Depositos", value: "0" }] })];
    const r = await post("/ai/ask", { question: "como foi hoje?", lang: "pt-BR" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.tools, ["resumo_do_dia", "jogadores_por_temperatura"]);
    assert.equal(r.body.figures[0].label, "Depositos");
    // o 2o prompt carregou os resultados reais das consultas (nao inventados)
    const second = seen.at(-1)!;
    const sent = JSON.parse(second.body.messages[0].content);
    assert.ok(sent.results[0].data.depositosHoje, "resultado da consulta enviado ao modelo");
    // saida fora do formato: 502 apos 1 retentativa
    script = ["isto nao e json", "nem isto"];
    assert.equal((await post("/ai/ask", { question: "teste de formato" })).status, 502);
  });

  test("pergunta com telefone/e-mail e anonimizada antes de sair", async () => {
    script = [reply({ calls: [], refuse: "sem consulta" })];
    await post("/ai/ask", { question: "o jogador +55 11 98888-7777 lia@mail.test depositou?" });
    const raw = seen.at(-1)!.raw;
    assert.ok(!raw.includes("98888") && !raw.includes("lia@mail.test"));
  });
});

describe("redator e tradutor", () => {
  test("Redator: texto com urgencia falsa e reescrito uma vez; o que continuar fora das regras e retido", async () => {
    script = [
      reply({ variants: { "pt-BR": { text: "Ultima chance, {nome}! Ganho garantido" }, en: { text: "Hi {nome}, new games are live. Play responsibly." } } }),
      reply({ variants: { "pt-BR": { text: "Oi {nome}, novos jogos no app. Jogue com responsabilidade." }, en: { text: "Hi {nome}, new games are live. Play responsibly." } } }),
    ];
    const r = await post("/ai/write", { goal: "avisar de novos jogos", tone: "amigavel", channel: "whatsapp", langs: ["pt-BR", "en"] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.variants["pt-BR"].blocked, []);
    assert.match(r.body.variants["pt-BR"].text, /novos jogos/);
    // a nova tentativa citou as regras quebradas
    assert.match(seen.at(-1)!.body.messages[0].content, /urgencia_falsa|promessa_de_ganho/);
    // continua ruim: retido
    script = [reply({ variants: { en: { text: "Last chance! Guaranteed win" } } }), reply({ variants: { en: { text: "Hurry, risk-free money" } } })];
    const r2 = await post("/ai/write", { goal: "promo", langs: ["en"] });
    assert.ok(r2.body.variants.en.blocked.length > 0);
    assert.equal(r2.body.variants.en.text, undefined, "texto reprovado nao volta");
    // o atendente (players.write) tambem usa o Redator
    script = [reply({ variants: { "pt-BR": { text: "Oi {nome}, novidades no app." }, en: { text: "Hi {nome}, news in the app." }, "zh-CN": { text: "你好 {nome}，应用有新内容。" } } })];
    assert.equal((await post("/ai/write", { goal: "novidades" }, agent)).status, 200);
  });

  test("Tradutor: remove telefone/e-mail, avisa jogo responsavel na resposta do atendente", async () => {
    script = [reply({ translation: "Hello, call me", detected: "pt" })];
    const r = await post("/ai/translate", { text: "Ola, ligue +55 11 98888-7777", target: "en", direction: "incoming" }, agent);
    assert.equal(r.status, 200);
    assert.equal(r.body.translation, "Hello, call me");
    assert.ok(!seen.at(-1)!.raw.includes("98888"));
    script = [reply({ translation: "Recover your losses today!" })];
    const w = await post("/ai/translate", { text: "recupere hoje", target: "en", direction: "outgoing" }, agent);
    assert.ok(w.body.warnings.includes("mira_perdas"));
  });
});

describe("gerente do dia e niveis de autonomia", () => {
  let p: any;
  let player: string;
  before(async () => {
    p = await mk();
    player = `J-${crypto.lookupHash(`ai:${p.id}`).slice(0, 6)}`;
    const ownerId = await ownerUserId();
    const day = new Date().toISOString().slice(0, 10);
    await q(`insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, value_base, created_at) values ($1,$2,$3,$4,$5,2,'atrasado',500,now())`, [ctx.a.tenantId, brand.id, p.id, ownerId, day]);
    await api(ctx.url, owner, `/brands/${brand.id}`, { method: "PATCH", body: JSON.stringify({ settings: { timezone: noonZone() } }) });
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/channels/email`, { method: "PUT", body: JSON.stringify({ enabled: true, mode: "instance" }) })).status, 200);
  });
  const managerReply = (text = "Oi {nome}, sentimos sua falta. Jogue com responsabilidade.") =>
    reply({ summary: "Dia calmo.", actions: [{ title: "Contatar jogador", why: "atrasado", kind: "contatar_jogador", player, message: { channel: "email", text } }, { title: "Abrir a fila", why: "itens", kind: "abrir_fila" }] });

  test("envia ao modelo so dados minimos (pseudonimo, sem nome/telefone/e-mail) e devolve ate 5 acoes", async () => {
    await putSettings({ autonomy: "aprovar" });
    script = [managerReply()];
    const r = await post("/ai/manager", { lang: "pt-BR" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const raw = seen.at(-1)!.raw;
    for (const secret of [p.external_id, "Lia Souza", "mail.test", String(p.phone_last4 ?? "@@"), "+5511"]) assert.ok(!raw.includes(secret), `vazou: ${secret}`);
    assert.ok(raw.includes(player), "pseudonimo no contexto");
    assert.ok(r.body.actions.length <= 5);
    const a = r.body.actions[0];
    assert.equal(a.status, "sugerida", "nivel aprovar: nada sai sem aprovacao");
    assert.equal((await q(`select count(*)::int as n from channel_messages where player_id = $1`, [p.id]))[0].n, 0);
    // agente nao aprova nada fora da propria casa? (tem players.write) -> aprova; antes, sem aprovar nada saiu
    const ap = await post(`/ai/actions/${a.actionId}/approve`);
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    assert.equal(ap.body.status, "executada");
    assert.equal((await q(`select count(*)::int as n from channel_messages where player_id = $1 and channel = 'email'`, [p.id]))[0].n, 1);
    assert.equal((await post(`/ai/actions/${a.actionId}/approve`)).status, 409, "so decide uma vez");
  });

  test("texto da IA fora das regras de jogo responsavel nunca vira acao", async () => {
    script = [managerReply("Ultima chance! Deposite agora e recupere suas perdas")];
    const r = await post("/ai/manager", {});
    const a = r.body.actions[0];
    assert.equal(a.actionId, null);
    assert.ok(a.blocked.length > 0);
  });

  test("nivel sugerir: a IA so sugere (aprovar da 409 e nada e enviado)", async () => {
    await putSettings({ autonomy: "sugerir" });
    script = [managerReply()];
    const r = await post("/ai/manager", {});
    const a = r.body.actions[0];
    assert.equal(a.status, "sugerida");
    const ap = await post(`/ai/actions/${a.actionId}/approve`);
    assert.equal(ap.status, 409);
    assert.equal(ap.body.error.code, "autonomy_suggest_only");
    assert.equal((await post(`/ai/actions/${a.actionId}/reject`)).body.status, "rejeitada");
  });

  test("nivel piloto: executa sozinha ate o teto diario e depois volta a pedir aprovacao", async () => {
    const before = (await q(`select count(*)::int as n from ai_actions where automatic`))[0].n;
    await putSettings({ autonomy: "piloto", pilotDailyCap: before + 1 });
    script = [managerReply("Oi {nome}, novidade no app. Jogue com responsabilidade.")];
    const r1 = await post("/ai/manager", {});
    assert.ok(["executada", "bloqueada"].includes(r1.body.actions[0].status), `1a: ${r1.body.actions[0].status}`);
    // a 1a e automatica (executada ou suprimida pelas regras do CRM, ex.: limite diario por pessoa) e conta no teto
    assert.equal((await q(`select count(*)::int as n from ai_actions where automatic`))[0].n, before + 1);
    script = [managerReply("Oi {nome}, outra novidade. Jogue com responsabilidade.")];
    const r2 = await post("/ai/manager", {});
    assert.equal(r2.body.actions[0].status, "sugerida", "teto diario atingido: so com aprovacao");
    await putSettings({ autonomy: "aprovar" });
  });

  test("qualquer envio respeita as supressoes do CRM (autoexcluido nao recebe, mesmo aprovado)", async () => {
    const p2 = await mk();
    await q(`update players set self_excluded = true where id = $1`, [p2.id]);
    const day = new Date().toISOString().slice(0, 10);
    await q(`insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, value_base, created_at) values ($1,$2,$3,$4,$5,7,'cuidado',900,now())`, [ctx.a.tenantId, brand.id, p2.id, await ownerUserId(), day]);
    const ref = `J-${crypto.lookupHash(`ai:${p2.id}`).slice(0, 6)}`;
    script = [reply({ summary: "x", actions: [{ title: "t", why: "w", kind: "contatar_jogador", player: ref, message: { channel: "email", text: "Oi {nome}, tudo bem? Jogue com responsabilidade." } }] })];
    const r = await post("/ai/manager", {});
    const a = r.body.actions.find((x: any) => x.actionId);
    assert.ok(a, JSON.stringify(r.body));
    const ap = await post(`/ai/actions/${a.actionId}/approve`);
    assert.equal(ap.body.status, "bloqueada");
    assert.equal((await q(`select count(*)::int as n from channel_messages where player_id = $1 and status in ('na_fila','enviada','entregue')`, [p2.id]))[0].n, 0);
  });
});

async function ownerUserId(): Promise<string> {
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  return (await q(`select id from users where email = $1`, [o.email]))[0].id;
}

function noonZone(): string {
  let off = 12 - new Date().getUTCHours();
  if (off > 14) off -= 24;
  if (off < -12) off += 24;
  return off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
}

describe("saldo estimado de tokens", () => {
  const accountUrl = "/ai/token-account";
  const setAccount = (credit?: number, warningPercent = 60, criticalPercent = 20, cookie = owner) =>
    api(ctx.url, cookie, accountUrl, { method: "PUT", body: JSON.stringify({ credit, warningPercent, criticalPercent }) });
  const translate = () => post("/ai/translate", { text: "Hello", target: "pt-BR" });

  test("saldo, alertas deduplicados, isolamento, reserva concorrente e recarga", async () => {
    await putSettings();
    assert.equal((await api(ctx.url, agent, accountUrl)).status, 403);
    assert.equal((await setAccount(2500, 60, 20, agent)).status, 403);
    assert.equal((await setAccount(2500, 20, 30)).status, 400);
    const start = await setAccount(2000);
    assert.equal(start.status, 200);
    assert.equal(start.body.source, "estimate");
    assert.equal(start.body.remaining, 2000);

    const b = ctx.b.users.find((u) => u.role === "owner")!;
    const otherOwner = await login(ctx.url, b.email, b.password);
    assert.equal((await api(ctx.url, otherOwner, accountUrl)).body.account, null);

    script = [reply({ translation: "Olá" })];
    const before = seen.length;
    const responses = await Promise.all([translate(), translate()]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 402]);
    assert.equal(seen.length - before, 1);
    const after = await api(ctx.url, owner, accountUrl);
    assert.equal(after.body.account.remaining, 800);
    assert.deepEqual(after.body.account.alerts.map((alert: { level: string }) => alert.level), ["warning"]);
    await setAccount();
    await setAccount();
    assert.equal((await api(ctx.url, owner, accountUrl)).body.account.alerts.length, 1);

    const noCredit = await setAccount(0);
    assert.equal(noCredit.body.alerts[0].level, "exhausted");
    assert.equal((await translate()).status, 402);
    assert.equal(seen.length - before, 1);
    const recharged = await setAccount(100_000_000);
    assert.equal(recharged.body.remaining, 100_000_000);
    assert.deepEqual(recharged.body.alerts, []);
  });

  test("erro de saldo do provedor suspende novas chamadas até a recarga", async () => {
    script = [{ status: 402 }];
    const before = seen.length;
    assert.equal((await translate()).body.error.code, "ai_tokens_exhausted");
    const account = await api(ctx.url, owner, accountUrl);
    assert.equal(account.body.account.providerBlocked, true);
    assert.equal(account.body.account.alerts[0].level, "exhausted");
    assert.equal((await translate()).status, 402);
    assert.equal(seen.length - before, 1);
    await setAccount(100_000_000);
    script = [reply({ translation: "Olá" })];
    assert.equal((await translate()).status, 200);
    script = [reply({ summary: "Dia calmo.", actions: [] })];
    assert.equal((await post("/ai/manager", { brandId: brand.id })).status, 200);
    const usage = await api(ctx.url, owner, "/ai/usage");
    assert.equal(usage.status, 200);
    assert.ok(usage.body.top.tokens > 0);
    assert.ok(usage.body.days.some((row: { brand_id: string }) => row.brand_id === brand.id));
  });
});

describe("agentes por casa e assistência na conversa", () => {
  const create = (url: string, body: unknown, cookie = owner) => post(url, body, cookie);
  let conversationId: string;
  let copilotId: string;
  let supportId: string;
  let articleId: string;
  const spec = (over: Record<string, unknown> = {}) => ({
    name: "Copiloto", kind: "copilot", model: "modelo-da-casa", instructions: "Use um tom cordial.",
    tools: ["conversation"], channels: ["whatsapp"], languages: ["pt-BR"], autonomy: "aprovar", enabled: true,
    dailyTokens: 30_000, monthlyTokens: 50_000, brandIds: [brand.id], ...over,
  });
  const run = (id: string, cookie = owner) => post(`/ai/agents/${id}/conversation`, { conversationId, language: "pt-BR" }, cookie);

  test("cadastro versionado e restrito, copiloto gera rascunho sem enviar", async () => {
    await putSettings({ autonomy: "piloto" });
    const player = await mk();
    const [conv] = await q(`
      insert into wa_conversations (tenant_id, brand_id, player_id, phone_hash, status, last_inbound_at)
      values ($1, $2, $3, $4, 'fechada', now()) returning id`, [ctx.a.tenantId, brand.id, player.id, player.phone_hash]);
    conversationId = conv.id;
    await q(`
      insert into inbound_messages (tenant_id, brand_id, player_id, phone_hash, provider_message_id, conversation_id, text_enc, at)
      values ($1,$2,$3,$4,$5,$6,$7,now())`,
    [ctx.a.tenantId, brand.id, player.id, player.phone_hash, uid(), conversationId, crypto.encrypt("Lia Souza. Como mudar a senha? Meu e-mail é teste@mail.test")]);
    assert.equal((await create("/ai/agents", spec(), agent)).status, 403);
    assert.equal((await create("/ai/agents", spec({ tools: ["network"] }))).status, 400);
    const created = await create("/ai/agents", spec());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    copilotId = created.body.id;
    const changed = await api(ctx.url, owner, `/ai/agents/${copilotId}`, { method: "PATCH", body: JSON.stringify(spec({ name: "Copiloto de atendimento" })) });
    assert.equal(changed.body.version, 2);
    assert.equal((await api(ctx.url, owner, `/ai/agents/${copilotId}/versions`)).body[1].name, "Copiloto");

    script = [reply({ summary: "Solicita mudança de senha", topic: "Conta", draft: "Abra o menu Conta e selecione Senha." })];
    const result = await run(copilotId, agent);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.kind, "copilot");
    assert.match(result.body.draft, /Senha/);
    assert.equal(seen.at(-1)!.body.model, "modelo-da-casa");
    assert.doesNotMatch(seen.at(-1)!.raw, /mail\.test|Lia Souza/);
    const [outbound] = await q(`select count(*)::int as n from outbound_messages where conversation_id = $1`, [conversationId]);
    assert.equal(outbound.n, 0);

    const b = ctx.b.users.find((u) => u.role === "owner")!;
    const other = await login(ctx.url, b.email, b.password);
    assert.equal((await run(copilotId, other)).status, 404);
    assert.equal((await create("/ai/agents", spec(), other)).status, 404);
    const tiny = await create("/ai/agents", spec({ dailyTokens: 1, monthlyTokens: 1 }));
    const before = seen.length;
    assert.equal((await run(tiny.body.id)).body.error.code, "ai_agent_cap_reached");
    assert.equal(seen.length, before);
  });

  test("suporte devolve somente resposta publicada e encaminha exceções uma vez", async () => {
    const created = await create("/ai/agents", spec({ name: "Suporte", kind: "support", tools: ["knowledge", "conversation"] }));
    assert.equal(created.status, 201);
    supportId = created.body.id;
    const article = { brandId: brand.id, language: "pt-BR", title: "Senha", answer: "Abra Conta e escolha Alterar senha.", approved: true };
    const saved = await create("/ai/knowledge", article);
    assert.equal(saved.status, 201);
    articleId = saved.body.id;
    script = [reply({ articleId })];
    const help = await run(supportId);
    assert.equal(help.body.draft, article.answer);
    assert.equal(help.body.source.id, articleId);

    await api(ctx.url, owner, `/ai/knowledge/${articleId}`, { method: "PATCH", body: JSON.stringify({ ...article, approved: false }) });
    const before = seen.length;
    assert.equal((await run(supportId)).body.kind, "handoff");
    assert.equal((await run(supportId)).body.kind, "handoff");
    assert.equal(seen.length, before);
    const [conv] = await q(`select status, unread_count from wa_conversations where id = $1`, [conversationId]);
    assert.equal(conv.status, "aberta");
    assert.equal(conv.unread_count, 1);
    const [n] = await q(`select count(*)::int as count from ai_support_handoffs where conversation_id = $1`, [conversationId]);
    assert.equal(n.count, 1);
  });
});

describe("analistas e documentação da configuração", () => {
  async function configured(kind: string, tool: string) {
    const create = await post("/ai/agents", {
      name: kind, kind, model: null, instructions: "", tools: [tool], channels: ["panel"], languages: ["pt-BR"], autonomy: "sugerir",
      dailyTokens: 150_000, monthlyTokens: 500_000, enabled: true, brandIds: [brand.id],
    });
    assert.equal(create.status, 201, JSON.stringify(create.body));
    return create.body.id;
  }

  test("analista cita janelas verificáveis e não consulta casa de outro tenant", async () => {
    const id = await configured("owner_analysis", "dashboard");
    script = [reply({ summary: "Consulte os depósitos confirmados dos períodos.", nextSteps: ["Revise a série diária."] })];
    const body = { brandId: brand.id, language: "pt-BR", days: 7 };
    const result = await post(`/ai/analyses/${id}/owner`, body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.source.id, "dashboard");
    assert.match(result.body.period, /^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/);
    assert.notEqual(result.body.period, result.body.comparison);
    assert.equal(typeof result.body.facts.transactions, "number");
    // T28: consulta nomeada, casa, custo da execução e conferência dos números
    assert.equal(result.body.source.query, "dashboard.summary");
    assert.equal(result.body.source.brandId, brand.id);
    assert.equal(result.body.check.verified, true);
    assert.ok(result.body.run.tokens > 0, JSON.stringify(result.body.run));
    script = [reply({ summary: `Os depósitos somaram ${result.body.facts.deposits} e houve 98.765 cadastros novos.`, nextSteps: [] })];
    const invented = await post(`/ai/analyses/${id}/owner`, body);
    assert.equal(invented.status, 200, JSON.stringify(invented.body));
    assert.equal(invented.body.check.verified, false);
    assert.deepEqual(invented.body.check.unverified, ["98.765"]);
    const before = seen.length;
    assert.equal((await post(`/ai/analyses/${id}/owner`, { ...body, brandId: ctx.b.brands[0]!.id })).status, 404);
    assert.equal(seen.length, before);
  });

  test("analista de influenciadores usa só dados agregados do parceiro", async () => {
    const result = await post("/influencers", { brandId: brand.id, name: "Parceiro", contact: "+5511999999999" });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    const id = await configured("partner_analysis", "influencers");
    const body = { brandId: brand.id, language: "pt-BR", partnerId: result.body.id, period: new Date().toISOString().slice(0, 7) };
    assert.equal((await post(`/ai/analyses/${id}/partner`, body, agent)).status, 403);
    script = [reply({ summary: "Confira os indicadores agregados do parceiro.", nextSteps: [] })];
    const response = await post(`/ai/analyses/${id}/partner`, body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.source.id, "partner");
    assert.equal(response.body.period, body.period);
    assert.equal(response.body.facts.commission, null);
    assert.doesNotMatch(seen.at(-1)!.raw, /5511999999999/);
  });

  test("configuração usa o contrato da versão instalada e exige dono/admin", async () => {
    const id = await configured("setup_assistance", "documentation");
    const body = { brandId: brand.id, language: "pt-BR", topic: "connection", question: "Como conferir o primeiro evento?" };
    assert.equal((await post(`/ai/analyses/${id}/setup`, body, agent)).status, 403);
    script = [reply({ summary: "Confira o contrato e o contador de eventos recebidos.", nextSteps: [] })];
    const result = await post(`/ai/analyses/${id}/setup`, body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.source.href, "/docs/event-contract.pt-BR.md");
    assert.equal(typeof result.body.facts.eventsReceived, "number");
    assert.match(seen.at(-1)!.raw, /event_id/);
  });
});

describe("campanhas, imagens e tarefas operacionais", () => {
  async function workflow(kind: string, tool: string, channels: string[] = ["panel"]) {
    const newAgent = await post("/ai/agents", {
      name: kind, kind, model: kind === "image" ? "image-test" : null, instructions: "", tools: [tool], channels,
      languages: ["pt-BR"], autonomy: "aprovar", dailyTokens: 150_000, monthlyTokens: 500_000, enabled: true, brandIds: [brand.id],
    });
    assert.equal(newAgent.status, 201, JSON.stringify(newAgent.body));
    return newAgent.body.id;
  }
  const scope = () => ({ brandId: brand.id, language: "pt-BR" });

  test("rascunho exige aprovação e correspondência de variante e canal", async () => {
    const id = await workflow("campaign", "campaigns", ["email"]);
    const path = `/ai/agents/${id}/campaign-draft`;
    const invalid = await post(path, { ...scope(), channel: "email", goal: "Recupere suas perdas", languages: ["pt-BR"] });
    assert.equal(invalid.status, 422);
    script = [reply({ variants: { "pt-BR": { subject: "Atualização", text: "Veja as novidades na sua conta." } } })];
    const draft = await post(path, { ...scope(), channel: "email", goal: "Explique as novidades da conta", languages: ["pt-BR"] });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const createPath = `/brands/${brand.id}/campaigns`;
    const details = { name: "Atualização", message: { body: { "pt-BR": "Veja as novidades na sua conta." }, subject: { "pt-BR": "Atualização" }, channels: ["email"], aiDraftId: draft.body.id } };
    assert.equal((await post(createPath, details)).body.error.code, "ai_draft_approval_required");
    const decide = `/ai/campaign-drafts/${draft.body.id}/decision`;
    assert.equal((await post(decide, { approve: true }, agent)).status, 403);
    assert.equal((await post(decide, { approve: true })).status, 200);
    assert.equal((await post(decide, { approve: true })).status, 409);
    assert.equal((await post(createPath, { ...details, message: { ...details.message, channels: ["popup"] } })).status, 409);
    assert.equal((await post(createPath, { ...details, message: { ...details.message, body: { "pt-BR": "Texto alterado." } } })).status, 409);
    assert.equal((await post(createPath, details)).status, 201);
  });

  test("imagem passa por revisão, mantém proporção e fica isolada por tenant", async () => {
    await putSettings({ provider: "openai_compat", model: "vision-test" });
    const id = await workflow("image", "media");
    const path = `/ai/agents/${id}/images`;
    const input = { ...scope(), ratio: "9:16", purpose: "popup", prompt: "Fundo abstrato azul" };
    const png = await sharp({ create: { width: 120, height: 180, channels: 3, background: "#123456" } }).png().toBuffer();
    const base = reply({ data: [{ b64_json: png.toString("base64") }], usage: { input_tokens: 32, output_tokens: 512 } });
    script = [base, reply({ allowed: false })];
    assert.equal((await post(path, input)).status, 422);
    assert.deepEqual((await api(ctx.url, owner, `/ai/media?brandId=${brand.id}`)).body, []);
    script = [base, reply({ allowed: true })];
    const result = await post(path, input);
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.ratio, "9:16");
    assert.equal(result.body.version, 1);
    assert.equal(result.body.status, "pending");
    const [versionRow] = await q(`select language, format, channels, generation_model, generation_cost_usd from ai_media_assets where id = $1`, [result.body.id]);
    assert.equal(versionRow.language, "pt-BR");
    assert.equal(versionRow.format, "image/png");
    assert.deepEqual(versionRow.channels, ["email", "popup"]);
    assert.equal(versionRow.generation_model, "vision-test");
    assert.ok(Number.isFinite(Number(versionRow.generation_cost_usd)));
    const [stored] = await q(`select png from ai_media_assets where id = $1`, [result.body.id]);
    const metadata = await sharp(stored.png).metadata();
    assert.deepEqual([metadata.width, metadata.height], [540, 960]);
    const [meter] = await q(`select sum(output_tokens)::int as n from ai_usage where fn = 'image_generation' and agent_id = $1`, [id]);
    assert.equal(meter.n, 1024);
    const libraryPath = `/ai/media?brandId=${brand.id}`;
    assert.equal((await api(ctx.url, owner, `${libraryPath}&channels=email`)).body.length, 0, "pendente nao deve aparecer na campanha");
    const approval = await post(`/ai/media/${result.body.id}/decision`, {
      approve: true, checklist: { brandIdentity: true, prohibitedText: true, adultSafe: true },
    });
    assert.equal(approval.status, 200, JSON.stringify(approval.body));
    assert.equal(approval.body.status, "approved");
    const [{ id: ownerId }] = await q(`select id from users where role = 'owner' limit 1`);
    assert.equal(approval.body.approvedBy, ownerId);
    assert.ok(approval.body.approvedAt);
    assert.equal((await api(ctx.url, owner, `${libraryPath}&channels=email`)).body[0].id, result.body.id);
    const restored = await api(ctx.url, owner, `/ai/media/${result.body.id}/restore`, { method: "POST", body: "{}" });
    assert.equal(restored.status, 201, JSON.stringify(restored.body));
    assert.equal(restored.body.version, 2);
    assert.equal(restored.body.status, "pending");
    const history = await api(ctx.url, owner, `/ai/media/${result.body.id}/versions`);
    assert.deepEqual(history.body.map((item: any) => [item.version, item.status]), [[2, "pending"], [1, "approved"]]);
    const approval2 = await post(`/ai/media/${restored.body.id}/decision`, {
      approve: true, checklist: { brandIdentity: true, prohibitedText: true, adultSafe: true },
    });
    assert.equal(approval2.status, 200);
    const latest = await api(ctx.url, owner, `${libraryPath}&channels=email`);
    assert.equal(latest.body.length, 1);
    assert.equal(latest.body[0].id, restored.body.id);
    assert.equal((await q(`select status from ai_media_assets where id = $1`, [result.body.id]))[0].status, "superseded");
    const b = ctx.b.users.find((u) => u.role === "owner")!;
    const other = await login(ctx.url, b.email, b.password);
    assert.equal((await api(ctx.url, other, `/ai/media/${result.body.id}`)).status, 404);
    await putSettings();
  });

  test("operação cria tarefa idempotente a partir de atraso observado", async () => {
    const id = await workflow("operation", "operations");
    const [player] = await q(`select id from players where brand_id = $1 limit 1`, [brand.id]);
    const [{ id: userId }] = await q(`select id from users where role = 'owner' limit 1`);
    const day = new Date().toISOString().slice(0, 10);
    await q(`insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, value_base, created_at)
      values ($1, $2, $3, $4, $5, 2, 'atrasado', 0, now()) on conflict do nothing`, [ctx.a.tenantId, brand.id, player.id, userId, day]);
    script = [reply({ summary: "Revise a fila." }), reply({ summary: "Revise a fila novamente." })];
    const path = `/ai/agents/${id}/operations-review`;
    const first = await post(path, scope());
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const second = await post(path, scope());
    assert.equal(second.status, 200);
    assert.equal(first.body.tasks.find((item: any) => item.kind === "queue")?.id, second.body.tasks.find((item: any) => item.kind === "queue")?.id);
    assert.ok(first.body.tasks.some((item: any) => item.kind === "queue" && item.status === "pending"));
  });
});
