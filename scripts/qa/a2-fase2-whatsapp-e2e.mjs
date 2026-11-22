/**
 * A2 (QA) — e2e do whatsapp-gateway: sobe o processo REAL (dist/main.js) com o provedor simulado e um db Redis
 * separado (padrao redis://localhost:6379/7), injeta pedidos em wa-send / comandos em wa-control / webhooks da Meta
 * e confere os eventos em wa-events. Mata SO o PID que subiu.
 *
 * Uso: node scripts/qa/a2-fase2-whatsapp-e2e.mjs [redisUrl]
 * Pre: pnpm --filter @crm/whatsapp-gateway build ; Redis local.
 * ATENCAO: o script APAGA o db Redis informado (FLUSHDB) antes de rodar — nunca aponte para o db da API.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createHmac, randomUUID } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url).pathname;
const req = createRequire(ROOT + "apps/whatsapp-gateway/package.json");
const { Queue, Worker } = req("bullmq");
const { Redis } = req("ioredis");

const REDIS_URL = process.argv[2] ?? "redis://localhost:6379/7";
if (/\/0$|:6379$/.test(REDIS_URL)) throw new Error("use um db separado (ex.: /7)");
const PORT = 4177;
const SECRET = "a2-meta-app-secret";
const VERIFY = "a2-verify-token";
const INTERNAL = "a2-internal-token-0123456789-abcdef-XYZ";
const T1 = "aaaaaaaa-0000-4000-8000-000000000001";
const T2 = "aaaaaaaa-0000-4000-8000-000000000002";
const B1 = "bbbbbbbb-0000-4000-8000-000000000001";
const B2 = "bbbbbbbb-0000-4000-8000-000000000002";
const B3 = "bbbbbbbb-0000-4000-8000-000000000003"; // tenant T2
const PHONE_ID = "1098765432";

const results = [];
function check(id, desc, got, exp) {
  const ok = typeof exp === "function" ? Boolean(exp(got)) : String(got) === String(exp);
  results.push({ id, desc, ok, got: String(got), exp: typeof exp === "function" ? "(predicado)" : String(exp) });
  console.log(`${ok ? "OK   " : "FALHA"} ${id} ${desc} — obtido ${got}${typeof exp === "function" ? "" : `, esperado ${exp}`}`);
}
function obs(id, desc, got) {
  results.push({ id, desc, ok: null, got: String(got) });
  console.log(`OBS   ${id} ${desc} — ${got}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ infra
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
await redis.flushdb();
const connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const sendQ = new Queue("wa-send", { connection });
const controlQ = new Queue("wa-control", { connection });
const events = [];
const evWorker = new Worker("wa-events", async (job) => { events.push(job.data); }, { connection, concurrency: 20 });

const logs = [];
const gw = spawn(process.execPath, [ROOT + "apps/whatsapp-gateway/dist/main.js"], {
  env: {
    PATH: process.env.PATH, REDIS_URL, APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"), GATEWAY_PORT: String(PORT),
    META_APP_SECRET: SECRET, META_VERIFY_TOKEN: VERIFY, GATEWAY_INTERNAL_TOKEN: INTERNAL, WA_ENABLE_SIMULATED: "1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
console.log(`gateway PID ${gw.pid}`);
gw.stdout.on("data", (d) => logs.push(String(d)));
gw.stderr.on("data", (d) => logs.push(String(d)));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(base + "/health")).ok) break; } catch { /* sobe */ }
  await sleep(250);
}

async function waitFor(pred, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const e = events.find(pred);
    if (e) return e;
    await sleep(100);
  }
  return null;
}
const statusOf = async (requestId, ms) => {
  const e = await waitFor((x) => x.type === "message.status" && x.requestId === requestId && ["accepted", "blocked", "deferred", "failed"].includes(x.status), ms);
  return e ? `${e.status}${e.reason ? ":" + e.reason : ""}` : "sem-evento";
};

// ------------------------------------------------------------------ contas e politicas
const sim = (id, tenantId, brandId, phone) => ({ id, tenantId, brandId, provider: "simulated", label: id, phoneNumber: phone, enabled: true, dailyLimit: 250, agentIds: [], simulated: { deliverRate: 1, readRate: 0, replyRate: 0, optOutRate: 0, failRate: 0, latencyMs: 30, seed: 7 } });
await controlQ.add("c", { type: "account.upsert", account: sim("sim-b1", T1, B1, "+5511900000001") });
await controlQ.add("c", { type: "account.upsert", account: sim("sim-b2", T1, B2, "+5511900000002") });
await controlQ.add("c", { type: "account.upsert", account: sim("sim-b3", T2, B3, "+5511900000003") });
// Conta Cloud DESLIGADA so para o webhook da Meta mapear phone_number_id -> conta da casa B1 (sem chamada de rede).
await controlQ.add("c", { type: "account.upsert", account: { id: "cloud-b1", tenantId: T1, brandId: B1, provider: "cloud", label: "cloud", phoneNumber: "+5511900000009", enabled: false, dailyLimit: 250, agentIds: [], cloud: { phoneNumberId: PHONE_ID, wabaId: "555000111", accessTokenEnc: "v1.x.y.z", apiVersion: "v23.0" } } });
for (let i = 0; i < 40; i++) {
  const st = await Promise.all(["sim-b1", "sim-b2", "sim-b3"].map(async (a) => JSON.parse((await redis.get(`wa:runtime:${a}`)) ?? "{}").status));
  if (st.every((s) => s === "connected")) break;
  await sleep(250);
}

let nPhone = 0;
const newPhone = () => `+55119${String(70000000 + ++nPhone)}`;
const ACC = { [B1]: "sim-b1", [B2]: "sim-b2", [B3]: "sim-b3" };
function sendReq(over = {}) {
  const { recipient, ...rest } = over;
  // service = atendente respondendo pelo proprio numero (accountId explicito). Isola o teste do "sticky" (ver W8).
  if (rest.category === "service" && !rest.accountId) rest.accountId = ACC[rest.brandId ?? B1];
  return {
    requestId: `a2-${randomUUID()}`, tenantId: T1, brandId: B1, playerId: "p-" + nPhone, category: "marketing",
    message: { kind: "text", text: "Oferta de teste" }, createdAt: new Date().toISOString(), ...rest,
    recipient: { phone: newPhone(), timezone: DAY_TZ, optInWhatsapp: true, selfExcluded: false, riskLocked: false, isMinor: false, ageVerified: true, optedOutAt: null, assignedAccountId: null, ...(recipient ?? {}) },
  };
}
async function send(r, jobId) {
  await sendQ.add("send", r, { jobId: jobId ?? r.requestId.replace(/[^A-Za-z0-9_.-]/g, "-") });
  return statusOf(r.requestId);
}

// fusos: escolhe dinamicamente um fuso "de dia" e confere o silencio em varios fusos reais
const hourIn = (tz, d = new Date()) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit" }).format(d));
const ZONES = ["America/Sao_Paulo", "America/Mexico_City", "America/New_York", "Europe/Lisbon", "Africa/Lagos", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Manila", "Asia/Shanghai", "Asia/Tokyo", "Pacific/Auckland", "Pacific/Honolulu", "Pacific/Chatham", "Asia/Tehran", "Australia/Adelaide"];
const DAY_TZ = ["Etc/GMT+12", "Etc/GMT+11", "Etc/GMT+10", "Etc/GMT+9", "Etc/GMT+8", "Etc/GMT+7", "Etc/GMT+6", "Etc/GMT+5", "Etc/GMT+4", "Etc/GMT+3", "Etc/GMT+2", "Etc/GMT+1", "Etc/GMT", "Etc/GMT-1", "Etc/GMT-2", "Etc/GMT-3", "Etc/GMT-4", "Etc/GMT-5", "Etc/GMT-6", "Etc/GMT-7", "Etc/GMT-8", "Etc/GMT-9", "Etc/GMT-10", "Etc/GMT-11", "Etc/GMT-12"].find((z) => hourIn(z) >= 11 && hourIn(z) <= 18);
console.log(`fuso diurno escolhido: ${DAY_TZ} (hora local ${hourIn(DAY_TZ)})`);

// ------------------------------------------------------------------ webhook da Meta
const metaBody = (messages = [], statuses = []) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "555000111", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "5511900000009", phone_number_id: PHONE_ID }, ...(messages.length ? { messages } : {}), ...(statuses.length ? { statuses } : {}) } }] }] });
const sig = (body, secret = SECRET) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
async function postMeta(body, signature = sig(body)) {
  const res = await fetch(base + "/webhooks/meta", { method: "POST", headers: { "content-type": "application/json", ...(signature ? { "x-hub-signature-256": signature } : {}) }, body });
  return res.status;
}
let nMsg = 0;
const inbound = (phone, text, tsSec = Math.floor(Date.now() / 1000)) => ({ from: phone.replace("+", ""), id: `wamid.A2.${++nMsg}.${randomUUID().slice(0, 8)}`, timestamp: String(tsSec), type: "text", text: { body: text } });
async function playerWrites(phone, text, tsSec) {
  const m = inbound(phone, text, tsSec);
  const st = await postMeta(metaBody([m]));
  const ev = await waitFor((e) => e.type === "message.inbound" && e.providerMessageId === m.id);
  return { st, m, ev };
}

try {
  // ================================================================ W0 webhook: verificacao, assinatura, replay
  {
    const ok = await fetch(`${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=abc123`);
    check("W0a", "GET verify com token certo devolve so o challenge", `${ok.status} ${await ok.text()}`, "200 abc123");
    const bad = await fetch(`${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=abc123`);
    check("W0b", "GET verify com token errado", bad.status, 403);
    const phone = newPhone();
    const m = inbound(phone, "Oi, tudo bem?");
    const body = metaBody([m]);
    check("W0c", "POST sem assinatura", await postMeta(body, null), 401);
    check("W0d", "POST com assinatura de outro segredo", await postMeta(body, sig(body, "outro")), 401);
    check("W0e", "POST com corpo alterado apos assinar", await postMeta(body.replace("Oi", "Oi!"), sig(body)), 401);
    check("W0f", "POST com assinatura valida", await postMeta(body), 200);
    const first = await waitFor((e) => e.type === "message.inbound" && e.providerMessageId === m.id);
    check("W0g", "inbound valido vira message.inbound", first ? "sim" : "nao", "sim");
    check("W0h", "replay identico (assinatura valida) aceito com 200", await postMeta(body), 200);
    // replay com outro jobId no wa-events nao seria deduplicado pela fila; o gateway deduplica antes (markSeen)
    await sleep(1500);
    check("W0i", "replay nao gera 2o message.inbound", events.filter((e) => e.type === "message.inbound" && e.providerMessageId === m.id).length, 1);
    check("W0j", "chave de deduplicacao gravada (wa:seen:in:...)", await redis.exists(`wa:seen:in:cloud-b1:${m.id}`), 1);
    const big = "x".repeat(1024 * 1024 + 10);
    const rb = await fetch(base + "/webhooks/meta", { method: "POST", headers: { "x-hub-signature-256": sig(big) }, body: big }).then((r) => r.status).catch(() => "conexao cortada");
    check("W0k", "corpo > 1 MiB recusado", rb, (g) => g === 413 || g === "conexao cortada");
    // status replay: status de mensagem desconhecida e ignorado; status duplicado nao duplica evento
    const r = sendReq();
    const s1 = await send(r);
    const acc = events.find((e) => e.requestId === r.requestId && e.status === "accepted");
    const st = { id: acc?.providerMessageId ?? "x", status: "read", timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: "1" };
    // a mensagem saiu pelo simulado (sim-b1), nao pela cloud -> status via webhook de outra conta nao deve ser aceito para ela
    await postMeta(metaBody([], [st])); await postMeta(metaBody([], [st]));
    await sleep(1200);
    obs("W0l", `status 'read' via webhook Cloud para mensagem enviada pelo simulado (${s1})`, `${events.filter((e) => e.requestId === r.requestId && e.status === "read").length} evento(s) 'read' emitidos`);
  }

  // ================================================================ W1 opt-out / opt-in por palavra (pt/en/zh)
  const kw = [
    ["SAIR", true, false], ["sair.", true, false], ["Stop", true, false], ["please stop", true, false], ["UNSUBSCRIBE", true, false],
    ["退订", true, false], ["取消订阅", true, false], ["停止发送", true, false], ["TD", true, false], ["Não quero", true, false],
    ["não quero parar de jogar", false, false], ["Qual o código do bônus?", false, false], ["我想退订这个服务的所有消息谢谢", true, false],
    ["td bem?", false, false], ["som alto", false, false], ["VOLTAR", false, true], ["start", false, true], ["订阅", false, true], ["Cancelar", true, false], ["parar", true, false],
  ];
  for (const [text, expOut, expIn] of kw) {
    const phone = newPhone();
    const { st, ev } = await playerWrites(phone, text);
    const optEv = await waitFor((e) => e.type === "contact.opt_out" && e.phone === phone, expOut ? 4000 : 600);
    check("W1", `"${text}" -> optOut=${expOut} optIn=${expIn}`, `http${st} out=${Boolean(ev?.isOptOut)}/${Boolean(optEv)} in=${Boolean(ev?.isOptIn)}`, `http200 out=${expOut}/${expOut} in=${expIn}`);
  }
  {
    // depois do SAIR: marketing bloqueado (cache), service bloqueado ate ele escrever de novo; opt-in por palavra NAO reativa
    const phone = newPhone();
    await playerWrites(phone, "SAIR");
    check("W1b", "marketing apos SAIR", await send(sendReq({ recipient: { phone } })), "blocked:opted_out");
    check("W1c", "service apos SAIR (ultima msg dele = SAIR)", await send(sendReq({ category: "service", recipient: { phone } })), "blocked:opted_out");
    await playerWrites(phone, "VOLTAR", Math.floor(Date.now() / 1000) + 2); // 2 s depois (timestamp da Meta e em segundos)
    check("W1d", "palavra VOLTAR nao reativa marketing", await send(sendReq({ recipient: { phone } })), "blocked:opted_out");
    check("W1e", "service depois de ele escrever de novo", await send(sendReq({ category: "service", recipient: { phone } })), "accepted");
    // opt-out vale para todas as casas do dono (B2, mesmo tenant) e nao vaza para outro dono (T2)
    check("W1f", "opt-out vale na casa B2 do mesmo dono", await send(sendReq({ brandId: B2, recipient: { phone } })), "blocked:opted_out");
    check("W1g", "opt-out NAO vale para outro dono (T2)", await send(sendReq({ tenantId: T2, brandId: B3, recipient: { phone } })), "accepted");
    await controlQ.add("c", { type: "contact.optin", tenantId: T1, phone, source: "painel" });
    await sleep(800);
    check("W1h", "contact.optin (novo consentimento) libera marketing", await send(sendReq({ accountId: "sim-b1", recipient: { phone } })), "accepted");
    // opt-out vindo da API (Postgres) mesmo com o cache do gateway limpo (G-3)
    check("W1i", "optedOutAt da API bloqueia", await send(sendReq({ recipient: { optedOutAt: new Date(Date.now() - 3600e3).toISOString() } })), "blocked:opted_out");
    check("W1j", "sem opt-in -> marketing bloqueado", await send(sendReq({ recipient: { optInWhatsapp: false } })), "blocked:no_opt_in");
    check("W1k", "sem opt-in -> utility bloqueado", await send(sendReq({ category: "utility", recipient: { optInWhatsapp: false } })), "blocked:no_opt_in");
    // palavra extra da casa (so acrescenta) e tentativa de esvaziar a lista obrigatoria
    await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { extraOptOutKeywords: ["CHEGA"] } });
    await sleep(500);
    const p2 = newPhone();
    const w = await playerWrites(p2, "chega!");
    check("W1l", "palavra extra da casa (CHEGA) vira opt-out", Boolean(w.ev?.isOptOut), true);
    const pol = JSON.parse((await redis.get(`wa:policy:${B1}`)) ?? "{}");
    check("W1m", "palavras obrigatorias nao ficam na politica (nao removiveis)", JSON.stringify(pol.extraOptOutKeywords), '["CHEGA"]');
  }

  // ================================================================ W2 silencio 22h-8h em varios fusos
  for (const tz of ZONES) {
    const h = hourIn(tz);
    const quiet = h >= 22 || h < 8;
    const r = sendReq({ recipient: { timezone: tz } });
    const s = await send(r);
    let detail = "";
    if (quiet) {
      const ev = events.find((e) => e.requestId === r.requestId && e.status === "deferred");
      const at = ev ? new Date(ev.retryAt) : null;
      const lp = at ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(at) : "?";
      const delayed = (await sendQ.getDelayed()).some((j) => j.data.requestId === r.requestId);
      detail = ` retryAt local ${lp} reagendado=${delayed}`;
      check("W2", `${tz} (hora local ${h}h) silencio`, `${s}${detail}`, (g) => g.startsWith("deferred:quiet_hours") && g.includes("08:00") && g.includes("reagendado=true"));
    } else check("W2", `${tz} (hora local ${h}h) fora do silencio`, s, "accepted");
  }
  {
    // politica: tentar desligar o silencio (start=end) ou campo desconhecido -> comando rejeitado
    const j1 = await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { quietStartHour: 0, quietEndHour: 0 } });
    const j2 = await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { pauseMarketingOnRestriction: false } });
    const j3 = await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { dailyCapPerPerson: 50 } });
    const j4 = await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { foo: 1 } });
    await sleep(1500);
    const states = await Promise.all([j1, j2, j3, j4].map(async (j) => (await controlQ.getJob(j.id))?.getState()));
    check("W2b", "brand.policy invalida (silencio 0-0, pauseOnRestriction=false, cap 50, campo extra) -> jobs falham", states.join(","), "failed,failed,failed,failed");
    const pol = JSON.parse((await redis.get(`wa:policy:${B1}`)) ?? "{}");
    check("W2c", "politica continua 22h-8h, cap 2", `${pol.quietStartHour}-${pol.quietEndHour} cap ${pol.dailyCapPerPerson}`, "22-8 cap 2");
    // acao "drop": casa B2 descarta no silencio
    const quietTz = ZONES.find((z) => hourIn(z) >= 22 || hourIn(z) < 8);
    if (quietTz) {
      await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B2, policy: { quietHoursAction: "drop" } });
      await sleep(500);
      check("W2d", `quietHoursAction=drop (${quietTz})`, await send(sendReq({ brandId: B2, recipient: { timezone: quietTz } })), "blocked:quiet_hours");
      // service ignora silencio (o jogador acabou de escrever)
      const ph = newPhone();
      await playerWrites(ph, "Oi, preciso de ajuda");
      check("W2e", `service no silencio (${quietTz}) dentro da janela`, await send(sendReq({ category: "service", recipient: { phone: ph, timezone: quietTz } })), "accepted");
    }
    // fuso invalido
    const rtz = sendReq({ recipient: { timezone: "Mars/Olympus" } });
    check("W2f", "fuso invalido (Mars/Olympus) gera status para a API", await send(rtz), (g) => g.startsWith("blocked") || g.startsWith("failed"));
    obs("W2g", "estado do requestId no Redis apos o fuso invalido", await redis.get(`wa:req:${rtz.requestId}`));
  }

  // ================================================================ W3 limite diario por pessoa
  {
    const phone = newPhone();
    const a = await send(sendReq({ recipient: { phone } }));
    const b = await send(sendReq({ category: "utility", recipient: { phone } }));
    const c = await send(sendReq({ recipient: { phone } }));
    check("W3a", "cap 2: 1o, 2o (utility), 3o", `${a},${b},${c}`, "accepted,accepted,blocked:daily_cap");
    check("W3b", "mesma pessoa na casa B2 do mesmo dono (soma)", await send(sendReq({ brandId: B2, recipient: { phone } })), "blocked:daily_cap");
    check("W3c", "mesma pessoa em outro dono (T2) nao soma", await send(sendReq({ tenantId: T2, brandId: B3, recipient: { phone } })), "accepted");
    await playerWrites(phone, "Oi");
    check("W3d", "service nao conta no limite", await send(sendReq({ category: "service", recipient: { phone } })), "accepted");
    // casa B2 com cap 5: a contagem e por pessoa, mas o teto e o da casa do pedido
    await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B2, policy: { dailyCapPerPerson: 5, quietHoursAction: "defer" } });
    await sleep(500);
    obs("W3e", "pessoa ja com 2 envios (cap B1=2); pedido pela casa B2 com cap 5", await send(sendReq({ brandId: B2, recipient: { phone } })));
    // dia local do jogador: chave do contador
    const keys = await redis.keys("wa:cap:*");
    obs("W3f", "chaves do limite (pessoa = HMAC, dia local)", keys.slice(0, 2).join(" "));
  }

  // ================================================================ W4 autoexclusao, menor, trava de risco, idade
  for (const cat of ["marketing", "utility", "service"]) {
    const phone = newPhone();
    if (cat === "service") await playerWrites(phone, "Oi");
    check("W4", `${cat}: autoexcluido`, await send(sendReq({ category: cat, recipient: { phone, selfExcluded: true } })), "blocked:self_excluded");
    check("W4", `${cat}: menor`, await send(sendReq({ category: cat, recipient: { phone, isMinor: true } })), "blocked:minor");
    check("W4", `${cat}: trava de risco`, await send(sendReq({ category: cat, recipient: { phone, riskLocked: true } })), "blocked:risk_locked");
  }
  {
    await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { requireAgeVerified: true } });
    await sleep(500);
    check("W4b", "requireAgeVerified + ageVerified=false", await send(sendReq({ recipient: { ageVerified: false } })), "blocked:age_unverified");
    const r = sendReq(); delete r.recipient.ageVerified;
    check("W4c", "ageVerified ausente (padrao false) com a exigencia ligada", await send(r), "blocked:age_unverified");
    const r2 = sendReq(); delete r2.recipient.isMinor;
    obs("W4d", "isMinor ausente no pedido (padrao do schema = false) -> resultado", await send(r2));
    await controlQ.add("c", { type: "brand.policy", tenantId: T1, brandId: B1, policy: { requireAgeVerified: false } });
    await sleep(300);
  }

  // ================================================================ W5 janela de 24h do service
  {
    const now = Math.floor(Date.now() / 1000);
    const p1 = newPhone();
    check("W5a", "service sem nenhuma mensagem do jogador", await send(sendReq({ category: "service", recipient: { phone: p1 } })), "blocked:outside_service_window");
    const r = sendReq({ category: "service", recipient: { phone: p1, lastInboundAt: new Date().toISOString() } });
    check("W5b", "service com lastInboundAt FORJADO no pedido (ignorado)", await send(r), "blocked:outside_service_window");
    const p2 = newPhone(); await playerWrites(p2, "Oi", now - 23 * 3600);
    check("W5c", "service: jogador escreveu ha 23h", await send(sendReq({ category: "service", recipient: { phone: p2 } })), "accepted");
    const p3 = newPhone(); await playerWrites(p3, "Oi", now - 25 * 3600);
    check("W5d", "service: jogador escreveu ha 25h", await send(sendReq({ category: "service", recipient: { phone: p3 } })), "blocked:outside_service_window");
    // mensagem antiga chegando DEPOIS de uma recente (fora de ordem) encurta a janela?
    const p4 = newPhone(); await playerWrites(p4, "Oi", now - 60); await playerWrites(p4, "msg antiga", now - 25 * 3600);
    obs("W5e", "inbound recente seguido de inbound antigo (fora de ordem) -> service", await send(sendReq({ category: "service", recipient: { phone: p4 } })));
    // a janela e por dono, nao por casa: o jogador escreveu para a casa B1; o atendente da casa B2 pode responder?
    obs("W5f", "jogador escreveu so para B1; service pela casa B2 do mesmo dono", await send(sendReq({ brandId: B2, category: "service", recipient: { phone: p2 } })));
    // service com cara de campanha (template + campaignId) dentro da janela: passa por cima de silencio e limite
    const p5 = newPhone(); await playerWrites(p5, "Oi");
    for (let i = 0; i < 3; i++) await send(sendReq({ recipient: { phone: p5 } }));
    const camp = sendReq({ category: "service", campaignId: "camp-1", journeyRunId: "jr-1", message: { kind: "text", text: "Bonus 200% so hoje" }, recipient: { phone: p5 } });
    check("W5g", "service com campaignId/journeyRunId (campanha disfarcada) apos estourar o limite", await send(camp), "blocked:invalid_request");
  }

  // ================================================================ W6 idempotencia, validade, pausa
  {
    const r = sendReq();
    const s1 = await send(r);
    await sendQ.add("send", r, { jobId: "outro-job-" + randomUUID() });
    await sleep(1500);
    check("W6a", "mesmo requestId com outro jobId -> 1 so 'accepted'", `${s1} x${events.filter((e) => e.requestId === r.requestId && e.status === "accepted").length}`, "accepted x1");
    check("W6b", "expiresAt no passado", await send(sendReq({ expiresAt: new Date(Date.now() - 1000).toISOString() })), "blocked:expired");
    await controlQ.add("c", { type: "brand.pause", tenantId: T1, brandId: B1, reason: "teste A2" });
    await sleep(500);
    check("W6c", "casa pausada: marketing", await send(sendReq()), "blocked:brand_paused");
    const ph = newPhone(); await playerWrites(ph, "Oi");
    check("W6d", "casa pausada: service continua", await send(sendReq({ category: "service", recipient: { phone: ph } })), "accepted");
    await controlQ.add("c", { type: "brand.resume", tenantId: T1, brandId: B1 });
    await sleep(500);
    check("W6e", "casa retomada: marketing", await send(sendReq()), "accepted");
    check("W6f", "pedido invalido (celular sem +)", await send(sendReq({ recipient: { phone: "5511999990000" } })), "blocked:invalid_request");
    check("W6g", "template sem fallbackText em casa so com simulado", await send(sendReq({ message: { kind: "template", name: "x", language: "pt_BR" } })), (g) => g.startsWith("blocked"));
  }

  // ================================================================ W8 numero "sticky" desligado
  {
    const phone = newPhone();
    await playerWrites(phone, "Oi"); // chegou pela conta cloud-b1 (DESLIGADA) -> vira o sticky da pessoa na casa B1
    check("W8a", "marketing para quem escreveu a um numero DESLIGADO (casa tem outro numero conectado)", await send(sendReq({ recipient: { phone } })), "accepted");
    const st = await redis.ttl((await redis.keys(`wa:sticky:${T1}:${B1}:*`))[0]);
    obs("W8b", "TTL do sticky (s)", st);
  }

  // ================================================================ W9 webhook assinado com o segredo de OUTRO dono
  {
    const shared = await import(ROOT + "packages/shared/dist/index.js");
    const enc = shared.deriveKey(shared.masterKeyFromBase64(Buffer.alloc(32, 9).toString("base64")), shared.KEY_INFO.enc);
    await controlQ.add("c", { type: "account.upsert", account: { id: "cloud-t2", tenantId: T2, brandId: B3, provider: "cloud", label: "cloud T2", phoneNumber: "+5511900000077", enabled: false, dailyLimit: 250, agentIds: [], cloud: { phoneNumberId: "2223334445", wabaId: "777000111", accessTokenEnc: "v1.x.y.z", appSecretEnc: shared.encryptV1("segredo-do-app-do-dono-T2", enc), apiVersion: "v23.0" } } });
    await sleep(800);
    const victim = newPhone();
    const okBefore = await send(sendReq({ recipient: { phone: victim } }));
    const forged = metaBody([inbound(victim, "SAIR")]); // phone_number_id da conta do dono T1
    const st = await postMeta(forged, sig(forged, "segredo-do-app-do-dono-T2"));
    check("W9a", "webhook p/ numero do dono T1 assinado com o segredo do app do dono T2", st, 401);
    await sleep(1500);
    check("W9b", "opt-out forjado NAO afeta o jogador do dono T1", await send(sendReq({ accountId: "sim-b1", recipient: { phone: victim } })), okBefore);
    const restr = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "555000111", changes: [{ field: "account_update", value: { event: "ACCOUNT_RESTRICTION" } }] }] });
    const st2 = await postMeta(restr, sig(restr, "segredo-do-app-do-dono-T2"));
    await sleep(1500);
    check("W9c", "account_update forjado (restricao da WABA do dono T1) com segredo do T2", `${st2} pausa=${Boolean(await redis.get(`wa:paused:${B1}`))}`, (g) => g.startsWith("401") && g.endsWith("pausa=false"));
    await controlQ.add("c", { type: "brand.resume", tenantId: T1, brandId: B1 });
    await sleep(500);
  }

  // ================================================================ W7 privacidade dos logs
  {
    await sleep(500);
    const all = logs.join("");
    const leaks = [...all.matchAll(/\+?55119\d{8}/g)].length + (/(SAIR|退订|Oferta de teste|Oi, tudo bem)/.test(all) ? 1 : 0);
    check("W7a", "log do gateway sem celular nem texto", leaks, 0);
    const health = await fetch(base + "/internal/health", { headers: { authorization: `Bearer ${INTERNAL}` } });
    check("W7b", "/internal/health com token", health.status, 200);
    check("W7c", "/internal/health sem token", (await fetch(base + "/internal/health")).status, 401);
    const raw = JSON.stringify(await redis.keys("*"));
    check("W7d", "nenhuma chave Redis contem celular em claro", /55119\d{8}/.test(raw), false);
  }
} catch (e) {
  console.error("ERRO NO SCRIPT", e);
} finally {
  gw.kill("SIGTERM");
  await sleep(800);
  try { process.kill(gw.pid, 0); gw.kill("SIGKILL"); } catch { /* ja saiu */ }
  await evWorker.close(); await sendQ.close(); await controlQ.close();
  connection.disconnect(); redis.disconnect();
  mkdirSync(ROOT + "scripts/qa/out", { recursive: true });
  writeFileSync(ROOT + "scripts/qa/out/a2-fase2-whatsapp-e2e.json", JSON.stringify({ results, gatewayLog: logs.join("").slice(-20000) }, null, 2));
  console.log(`\n${results.filter((x) => x.ok).length} OK, ${results.filter((x) => x.ok === false).length} FALHA, ${results.filter((x) => x.ok === null).length} OBS`);
}
