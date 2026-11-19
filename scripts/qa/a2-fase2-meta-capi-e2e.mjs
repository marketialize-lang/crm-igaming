/**
 * A2 (QA) — e2e do meta-capi: sobe o processo REAL (dist/main.js) com o provedor simulado e um db Redis separado
 * (padrao redis://localhost:6379/7, APAGADO no inicio), injeta pedidos em capi-send e confere capi-events, o job de
 * retentativa e /internal/health. Mata SO o PID que subiu. Uso: node scripts/qa/a2-fase2-meta-capi-e2e.mjs [redisUrl]
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
const ROOT = new URL("../../", import.meta.url).pathname;
const req = createRequire(ROOT + "apps/meta-capi/package.json");
const { Queue, Worker } = req("bullmq");
const { Redis } = req("ioredis");
const REDIS_URL = process.argv[2] ?? "redis://localhost:6379/7";
if (/\/0$|:6379$/.test(REDIS_URL)) throw new Error("use um db separado (ex.: /7)");
const PORT = 4377, TOKEN = "a2-capi-internal-token-0123456789-abcdef";
const T = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000001";
const out = [];
const check = (id, desc, got, exp) => { const ok = typeof exp === "function" ? Boolean(exp(got)) : String(got) === String(exp); out.push({ id, desc, ok, got: String(got) }); console.log(`${ok ? "OK   " : "FALHA"} ${id} ${desc} — obtido ${got}${typeof exp === "function" ? "" : `, esperado ${exp}`}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
await redis.flushdb();
const connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
const sendQ = new Queue("capi-send", { connection }), controlQ = new Queue("capi-control", { connection });
const logs = [];
const w = new Worker("capi-events", async (j) => { logs.push(j.data); }, { connection });
const plog = [];
const p = spawn(process.execPath, [ROOT + "apps/meta-capi/dist/main.js"], { env: { PATH: process.env.PATH, REDIS_URL, APP_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"), CAPI_PORT: String(PORT), CAPI_INTERNAL_TOKEN: TOKEN, CAPI_ENABLE_SIMULATED: "1", CAPI_BATCH_LINGER_MS: "200" }, stdio: ["ignore", "pipe", "pipe"] });
console.log(`meta-capi PID ${p.pid}`);
p.stdout.on("data", (d) => plog.push(String(d))); p.stderr.on("data", (d) => plog.push(String(d)));
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) { try { if ((await fetch(base + "/health")).ok) break; } catch {} await sleep(250); }

const pixel = (over = {}) => ({ type: "pixel.upsert", pixel: { tenantId: T, brandId: B, enabled: true, provider: "simulated", pixelId: "1234567890", frescorMinutos: 120, websiteUrl: "https://casa.example/", ...over } });
let n = 0;
const dep = (over = {}) => { const eid = `ev-${++n}-${Date.now()}`; const now = Date.now(); return { requestId: `${B}:${eid}`, tenantId: T, brandId: B, playerId: "pl", externalPlayerId: "P1", source: "deposito", event: { eventId: eid, occurredAt: new Date(now - 60e3).toISOString(), receivedAt: new Date(now - 30e3).toISOString(), depositSeq: 1, amount: "50.00", currency: "BRL" }, user: { email: "x@y.co", phone: "+5511988887777", userAgent: "UA", ip: "1.2.3.4" }, flags: { birthYear: 1990, consentAds: true }, teste: false, reenvio: false, createdAt: new Date(now).toISOString(), ...over }; };
const jid = (s) => s.replace(/[^A-Za-z0-9_.-]/g, "-");
const waitLogs = async (rid, k, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const l = logs.filter((x) => x.requestId === rid); if (l.length >= k) return l; await sleep(100); } return logs.filter((x) => x.requestId === rid); };

try {
  await controlQ.add("c", pixel()); await sleep(500);
  const r1 = dep();
  await sendQ.add("send", r1, { jobId: jid(r1.requestId) });
  const l1 = await waitLogs(r1.requestId, 2);
  check("E1", "FTD pela fila -> Purchase + FTD enviados", l1.map((l) => `${l.eventName}:${l.status}`).sort().join(","), "FTD:enviado,Purchase:enviado");
  await sendQ.add("send", r1, { jobId: jid(r1.requestId) + "-dup" });
  await sleep(1500);
  check("E2", "mesmo pedido em outro job -> nenhum envio novo", (await waitLogs(r1.requestId, 3, 1500)).filter((l) => l.status === "enviado").length, 2);
  // retentativa: simulado com falha 100% -> job atrasado <requestId>-retry-1 com __attempt e __firstAttemptAt
  await controlQ.add("c", pixel({ simulated: { failRate: 1, seed: 1 } })); await sleep(500);
  const r2 = dep();
  await sendQ.add("send", r2, { jobId: jid(r2.requestId) });
  const l2 = await waitLogs(r2.requestId, 2);
  const delayed = (await sendQ.getDelayed()).find((j) => j.id === jid(`${r2.requestId}-retry-1`));
  check("E3", "falha temporaria -> log 'retentando' + job atrasado -retry-1", `${l2.map((l) => l.status).join(",")} | job=${Boolean(delayed)} attempt=${delayed?.data.__attempt} first=${Boolean(delayed?.data.__firstAttemptAt)} delay>=29s=${(delayed?.opts.delay ?? 0) >= 29000}`, "retentando,retentando | job=true attempt=1 first=true delay>=29s=true");
  // simulado volta ao normal: promove o job atrasado e confere o envio
  await controlQ.add("c", pixel()); await sleep(500);
  if (delayed) await delayed.promote();
  const l3 = await waitLogs(r2.requestId, 4, 8000);
  check("E4", "retentativa promovida envia com attempts=2", l3.filter((l) => l.status === "enviado").map((l) => `${l.eventName}:${l.attempts}`).sort().join(","), "FTD:2,Purchase:2");
  // supressao via fila
  const r4 = dep({ flags: { selfExcluded: true } });
  await sendQ.add("send", r4, { jobId: jid(r4.requestId) });
  check("E5", "autoexcluido via fila -> suprimido", (await waitLogs(r4.requestId, 2)).map((l) => `${l.status}:${l.motivo}`).join(","), "suprimido:autoexclusao,suprimido:autoexclusao");
  // userEnc com chave errada
  const r5 = dep({ userEnc: "v1.aaaa.bbbb.cccc" }); delete r5.user;
  await sendQ.add("send", r5, { jobId: jid(r5.requestId) });
  check("E6", "userEnc ilegivel -> erro user_enc_invalido", (await waitLogs(r5.requestId, 1)).map((l) => `${l.status}:${l.motivo}`).join(","), "erro:user_enc_invalido");
  // saude
  const h = await fetch(`${base}/internal/health?brandId=${B}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  const hj = await h.json();
  const s = JSON.stringify(hj);
  check("E7", "/internal/health com token: enviado/retentando/suprimido", s, (g) => /"enviado":4/.test(g) && /"retentando":2/.test(g) && /autoexclusao/.test(g));
  check("E8", "/internal/health sem token", (await fetch(`${base}/internal/health`)).status, 401);
  const all = plog.join("") + JSON.stringify(logs);
  check("E9", "log do processo e capi-events sem e-mail/telefone/IP", /x@y\.co|5511988887777|1\.2\.3\.4/.test(all), false);
  check("E10", "Redis sem PII em claro fora dos jobs da fila", /x@y\.co/.test(JSON.stringify(await Promise.all((await redis.keys("capi:*")).map((k) => redis.type(k).then((t) => (t === "string" ? redis.get(k) : t)))))), false);
} catch (e) { console.error("ERRO NO SCRIPT", e); } finally {
  p.kill("SIGTERM"); await sleep(800); try { process.kill(p.pid, 0); p.kill("SIGKILL"); } catch {}
  await w.close(); await sendQ.close(); await controlQ.close(); connection.disconnect(); await redis.flushdb(); redis.disconnect();
  mkdirSync(ROOT + "scripts/qa/out", { recursive: true });
  writeFileSync(ROOT + "scripts/qa/out/a2-fase2-meta-capi-e2e.json", JSON.stringify(out, null, 2));
  console.log(`\n${out.filter((x) => x.ok).length} OK, ${out.filter((x) => !x.ok).length} FALHA`);
}
