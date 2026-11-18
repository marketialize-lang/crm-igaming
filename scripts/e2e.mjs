#!/usr/bin/env node
/**
 * Teste de ponta a ponta da Fase 1 (roteiro do A2):
 *   1. entra no painel (login), cria uma casa nova so para o teste e gera uma chave de API
 *   2. roda o simulador (historico) com fora de ordem + duplicados e grava o gabarito
 *   3. espera o CRM processar e compara jogador a jogador: cadastro, nº de depositos, total e temperatura
 *   4. confere o dashboard (funil) e o Kanban (contagem por coluna)
 *   5. reenvia tudo de novo: nada pode mudar (idempotencia)
 *
 * Uso:  E2E_EMAIL=... E2E_PASSWORD=... node scripts/e2e.mjs
 * Variaveis: E2E_API (padrao http://localhost:4000), E2E_PLAYERS (300), E2E_DAYS (30), E2E_COUNTRY (BR),
 *            E2E_CHAOS (1 = fora de ordem + 5% duplicados), E2E_TIMEOUT_S (300)
 */
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = process.env.E2E_API ?? "http://localhost:4000";
const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;
const PLAYERS = Number(process.env.E2E_PLAYERS ?? 300);
const DAYS = Number(process.env.E2E_DAYS ?? 30);
const COUNTRY = process.env.E2E_COUNTRY ?? "BR";
const CHAOS = process.env.E2E_CHAOS !== "0";
const TIMEOUT_S = Number(process.env.E2E_TIMEOUT_S ?? 300);
const SEED = Number(process.env.E2E_SEED ?? Math.floor(Math.random() * 1e6));

const failures = [];
const check = (cond, msg) => {
  console.log(`${cond ? "  ✔" : "  ✖"} ${msg}`);
  if (!cond) failures.push(msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = "";
/** fetch com nova tentativa em erro de rede (a API pode estar reiniciando). */
async function fetchRetry(url, init, tries = 15) {
  for (let i = 0; ; i++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(2000);
    }
  }
}
async function api(method, path, body) {
  const res = await fetchRetry(`${API}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

function runSim(args) {
  const out = execFileSync("node", [join(ROOT, "apps/simulator/dist/cli.js"), ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  process.stdout.write(out.split("\n").map((l) => "    " + l).join("\n") + "\n");
  return out;
}

async function allPlayers(brandId) {
  const items = [];
  let cursor = null;
  for (let page = 0; page < 1000; page++) {
    const qs = new URLSearchParams({ brandId, limit: "200", ...(cursor ? { cursor } : {}) });
    const r = await api("GET", `/players?${qs}`);
    items.push(...r.items);
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return items;
}

async function main() {
  if (!EMAIL || !PASSWORD) {
    console.error("Defina E2E_EMAIL e E2E_PASSWORD (usuario admin criado pelo seed da API).");
    process.exit(2);
  }
  console.log(`● E2E contra ${API} · ${PLAYERS} jogadores · ${DAYS} dias · ${COUNTRY} · semente ${SEED} · caos ${CHAOS ? "ligado" : "desligado"}`);

  const health = await api("GET", "/health");
  check(health?.ok === true, "API saudavel (/health)");

  await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });
  const me = await api("GET", "/auth/me");
  check(Boolean(me?.id), `login ok (${me?.email}, papel ${me?.role})`);

  // A casa de teste usa a moeda e o fuso do pais simulado (como uma casa real configuraria).
  const { getCountry } = await import(join(ROOT, "apps/simulator/dist/countries.js"));
  const cp = getCountry(COUNTRY);
  const brand = await api("POST", "/brands", { name: `E2E ${COUNTRY} ${SEED}`, settings: { currency: cp.currency, timezone: cp.timezone } });
  check(brand?.settings?.currency === cp.currency, `casa na moeda ${cp.currency} e fuso ${cp.timezone} (API: ${brand?.settings?.currency} / ${brand?.settings?.timezone})`);
  check(Boolean(brand?.id), `casa de teste criada (${brand?.id})`);
  const key = await api("POST", `/brands/${brand.id}/api-keys`, { name: "e2e" });
  check(typeof key?.secret === "string" && key.publicKey?.startsWith("brk_"), "chave de API criada (segredo exibido uma vez)");
  const keys = await api("GET", `/brands/${brand.id}/api-keys`);
  check(Array.isArray(keys) && keys.every((k) => !("secret" in k)), "listagem de chaves NAO devolve o segredo");

  const dir = mkdtempSync(join(tmpdir(), "crm-e2e-"));
  const gabPath = join(dir, "gabarito.json");
  const base = ["--api", API, "--brand-key", key.publicKey, "--secret", key.secret, "--players", String(PLAYERS), "--seed-days", String(DAYS), "--country", COUNTRY, "--seed", String(SEED), "--prefix", `e2e${SEED}`];
  console.log("● enviando historico pelo simulador");
  runSim([...base, "--check", gabPath, ...(CHAOS ? ["--out-of-order", "--duplicates", "0.05"] : [])]);
  const gab = JSON.parse(readFileSync(gabPath, "utf8"));

  // Assinatura errada precisa ser recusada
  const bad = await fetchRetry(`${API}/api/v1/events`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-brand-key": key.publicKey, "x-timestamp": String(Math.floor(Date.now() / 1000)), "x-signature": "sha256=" + "0".repeat(64) },
    body: JSON.stringify({ events: [] }),
  });
  check(bad.status === 401 || bad.status === 403, `assinatura invalida recusada (HTTP ${bad.status})`);

  console.log(`● aguardando o CRM processar (ate ${TIMEOUT_S}s)`);
  let players = [];
  const t0 = Date.now();
  while (Date.now() - t0 < TIMEOUT_S * 1000) {
    players = await allPlayers(brand.id);
    const deposits = players.reduce((s, p) => s + p.depositCount, 0);
    if (players.length >= gab.totals.registrations && deposits >= gab.totals.deposits) break;
    await sleep(3000);
  }
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);

  // ---- Jogador a jogador ----
  const byExt = new Map(players.map((p) => [p.externalId, p]));
  check(players.length === gab.totals.registrations, `jogadores: CRM ${players.length} × gabarito ${gab.totals.registrations}`);
  let wrongCount = 0, wrongSum = 0, wrongTemp = 0, missing = 0, incomplete = 0;
  const samples = [];
  for (const e of gab.players) {
    const p = byExt.get(e.playerId);
    if (!p) {
      missing++;
      continue;
    }
    if (p.incomplete) incomplete++;
    if (p.depositCount !== e.depositCount) {
      wrongCount++;
      if (samples.length < 5) samples.push(`${e.playerId}: depositos ${p.depositCount} × ${e.depositCount}`);
    }
    if (Number(p.totalDeposited?.amount ?? 0).toFixed(2) !== Number(e.totalDeposited).toFixed(2)) {
      wrongSum++;
      if (samples.length < 5) samples.push(`${e.playerId}: total ${p.totalDeposited?.amount} × ${e.totalDeposited}`);
    }
    if (!e.borderline && p.temperature !== e.temperature) {
      wrongTemp++;
      if (samples.length < 5) samples.push(`${e.playerId} (${e.profile}): temperatura ${p.temperature} × ${e.temperature}`);
    }
  }
  check(missing === 0, `nenhum jogador faltando (${missing})`);
  check(incomplete === 0, `nenhum jogador "incompleto" depois do cadastro chegar (${incomplete})`);
  check(wrongCount === 0, `nº de depositos por jogador (${wrongCount} divergentes)`);
  check(wrongSum === 0, `total depositado por jogador (${wrongSum} divergentes)`);
  check(wrongTemp === 0, `temperatura por jogador, fora das fronteiras (${wrongTemp} divergentes)`);
  if (samples.length) console.log("    exemplos:", samples);

  const selfExcl = players.filter((p) => p.selfExcluded).length;
  check(selfExcl === gab.totals.selfExcluded, `autoexcluidos: CRM ${selfExcl} × gabarito ${gab.totals.selfExcluded}`);
  const masked = players.filter((p) => p.phoneMasked && !p.phoneMasked.includes("•"));
  check(masked.length === 0, "celulares sempre mascarados na listagem");

  // ---- Kanban ----
  const board = await api("GET", `/board?brandId=${brand.id}&perColumn=5`);
  const borderline = gab.players.filter((p) => p.borderline).length;
  for (const col of board.columns) {
    const exp = gab.byTemperature[col.temperature] ?? 0;
    const ok = Math.abs(col.count - exp) <= borderline;
    check(ok, `Kanban coluna ${col.temperature}: CRM ${col.count} × gabarito ${exp} (tolerancia ${borderline})`);
  }

  // ---- Dashboard ----
  const dash = await api("GET", `/dashboard/summary?brandId=${brand.id}&from=${new Date(Date.now() - (DAYS + 1) * 86400000).toISOString()}&to=${new Date().toISOString()}`);
  check(dash.funnel?.registered === gab.totals.registrations, `funil: cadastros ${dash.funnel?.registered} × ${gab.totals.registrations}`);
  check(dash.funnel?.ftd === gab.totals.ftd, `funil: FTD ${dash.funnel?.ftd} × ${gab.totals.ftd}`);
  check(dash.funnel?.second === gab.totals.secondDepositors, `funil: 2º deposito ${dash.funnel?.second} × ${gab.totals.secondDepositors}`);

  // ---- Idempotencia: reenviar tudo nao muda nada ----
  console.log("● reenviando tudo (idempotencia)");
  const out = runSim([...base, "--duplicates", "0.1", "--out-of-order"]);
  const acc = Number(/aceitos (\d+)/.exec(out)?.[1] ?? -1);
  check(acc === 0, `reenvio: 0 eventos aceitos de novo (aceitos ${acc})`);
  await sleep(5000);
  const after = await allPlayers(brand.id);
  const depAfter = after.reduce((s, p) => s + p.depositCount, 0);
  check(after.length === gab.totals.registrations && depAfter === gab.totals.deposits, `apos reenvio: ${after.length} jogadores, ${depAfter} depositos (inalterado)`);

  console.log(failures.length ? `\n✖ ${failures.length} verificacao(oes) falharam` : "\n✔ ponta a ponta OK");
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error("✖ erro:", e.message);
  process.exit(1);
});
