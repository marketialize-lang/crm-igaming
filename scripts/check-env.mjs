#!/usr/bin/env node
// Confere variaveis de ambiente: codigo (process.env) x infra/docker-compose.yml x .env.example x infra/install.sh.
// Uso (da raiz): node scripts/check-env.mjs      Sai com codigo 1 se algo estiver desalinhado.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");

// ---- grupos: servicos do compose que rodam o mesmo codigo ----
const GROUPS = {
  api: { dirs: ["apps/api/src"], services: ["migrate", "api", "worker", "trial-janitor"], shared: ["x-api-env"] },
  "whatsapp-gateway": { dirs: ["apps/whatsapp-gateway/src"], services: ["whatsapp-gateway"] },
  "meta-capi": { dirs: ["apps/meta-capi/src"], services: ["meta-capi"] },
  web: { dirs: ["apps/web/src", "apps/web/next.config.mjs"], services: ["web"] },
  simulator: { dirs: ["apps/simulator/src"], services: ["simulator", "trial-feeder"] },
};

// Lidas pelo runtime sem aparecer como process.env.X literal.
const IMPLICIT = ["TZ", "NODE_ENV"];
const DYNAMIC = { "whatsapp-gateway": ["WA_PLUGIN_QR_URL", "WA_PLUGIN_QR_SECRET"] }; // providers/plugin.ts monta o nome

// Lidas pelo codigo mas deliberadamente NAO passadas pelo compose (ajuste fino/dev; o padrao do codigo vale).
// Passar vazio sobrescreveria o padrao ("" ?? padrao = ""), por isso nao entram no compose.
const OPTIONAL = {
  api: {
    "ajuste fino (padrao no codigo)": "API_BODY_LIMIT API_RATE_PER_MINUTE CAPI_EVENTS_CONCURRENCY DB_POOL_MAX EVENT_WORKER_CONCURRENCY EXPORT_MAX_ROWS FRESH_EVENT_MINUTES INGEST_BODY_LIMIT INGEST_MAX_AUTH_FAILURES_PER_MIN INGEST_RATE_PER_SECOND LOGIN_LOCK_MINUTES LOGIN_MAX_FAILURES LOGIN_RATE_PER_MINUTE SESSION_IDLE_MINUTES SESSION_TTL_HOURS SIGNUP_RATE_PER_MINUTE SPREADSHEET_BODY_LIMIT TRIAL_GRACE_DAYS WA_DISPATCH WA_DISPATCH_EVERY_MS WA_EVENTS_CONCURRENCY WS_ALLOWED_ORIGINS WS_REVALIDATE_MS",
    "somente desenvolvimento/testes/demo": "DEMO_CLOCK_START DEMO_MAX_PLAYERS LICENSE_FILE LICENSE_PUBLIC_KEY MAIL_TRANSPORT QUEUE_INLINE SEED_ALLOW SEED_WRITE_FILE",
    "ajuste fino de operacao": "AI_USER_HOURLY_CALLS CHANNELS_DISPATCH PUSH_MAX_PER_PLAYER SITE_RATE_PER_MINUTE SITE_TOKEN_TTL_SEC SKELETON_ADOPT_WINDOW_MIN SMS_TEST_PER_HOUR WA_BOT_MAX_PER_DAY WA_BOT_MAX_PER_HOUR",
    "testes e provedores locais": "ACTIONS_ALLOW_HTTP ACTIONS_ALLOW_PRIVATE_HOSTS AI_ALLOW_PRIVATE_HOSTS POCKET_GRAPH_BASE POCKET_TELEGRAM_BASE SMS_ALLOW_PRIVATE_HOSTS SMTP_ALLOW_PRIVATE",
    "ferramentas e scripts locais": "DIAGNOSTICO_CHROME_NO_SANDBOX INIT_CWD SEED_DEMO",
    "substituicoes opcionais da instalacao": "APP_VERSION FFMPEG_PATH POCKET_TTS_LOOPBACK_PORTS PUBLIC_API_URL PUSH_ALLOWED_HOSTS TOTP_ISSUER VAPID_PRIVATE_KEY VAPID_PUBLIC_KEY VAPID_SUBJECT",
    "alternativa/legado aceita pelo codigo (o compose usa SMTP_URL e DEPLOYMENT_MODE)": "SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASSWORD SMTP_PASS SMTP_FROM TRIAL_MODE",
  },
  "meta-capi": { "ajuste fino": "CAPI_CONCURRENCY" },
  web: { "build/dev (nao e do runtime do conteiner)": "CRM_SECRET NEXT_PUBLIC_USE_MOCKS NEXT_PUBLIC_WS_POLLING_ONLY NEXT_DIST_DIR" },
};
// Chaves do .env.example que nenhum compose/codigo le: so uso fora do Docker (dev local).
const EXAMPLE_ONLY = "DATABASE_URL DATABASE_OWNER_URL DEMO_CLOCK_SPEED";

const errors = [];
const fail = (m) => errors.push(m);
const words = (s) => s.split(/\s+/).filter(Boolean);

// ---- 1. variaveis lidas pelo codigo ----
function walk(p, out = []) {
  const full = join(ROOT, p);
  if (!existsSync(full)) return out;
  if (statSync(full).isFile()) { out.push(p); return out; }
  for (const n of readdirSync(full)) {
    if (["node_modules", "dist", ".next", "test", "tests", "__tests__"].includes(n)) continue;
    if (/\.(test|spec)\.[tj]sx?$/.test(n)) continue;
    walk(join(p, n), out);
  }
  return out;
}
const RE = [
  /\bprocess\.env\.([A-Z][A-Z0-9_]*)/g,
  /\bprocess\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
  /\benv\.([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g, // const env = process.env
  /\benv\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g,
];
const RE_API_HELPER = /\b(?:req|opt|str|num|bool|int)\(\s*["']([A-Z][A-Z0-9]*_[A-Z0-9_]+)["']/g; // helpers de apps/api/src/config.ts
const codeVars = {};
for (const [g, def] of Object.entries(GROUPS)) {
  const set = new Set(DYNAMIC[g] ?? []);
  for (const d of def.dirs) for (const f of walk(d)) {
    if (!/\.(m?[tj]sx?)$/.test(f)) continue;
    const src = read(f);
    for (const re of g === "api" ? [...RE, RE_API_HELPER] : RE) for (const m of src.matchAll(re)) set.add(m[1]);
  }
  codeVars[g] = set;
}

// ---- 2. compose (parser por indentacao; sem dependencias) ----
const composeText = read("infra/docker-compose.yml");
const lines = composeText.split("\n");
const indentOf = (l) => l.match(/^ */)[0].length;
function blockAfter(startIdx) { // linhas filhas (indentacao maior) do bloco que comeca em startIdx
  const base = indentOf(lines[startIdx]);
  const out = [];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || l.trim().startsWith("#")) continue;
    if (indentOf(l) <= base) break;
    out.push(l);
  }
  return out;
}
function keysOf(block) { // chaves do primeiro nivel do bloco
  if (!block.length) return [];
  const ind = Math.min(...block.map(indentOf));
  return block.filter((l) => indentOf(l) === ind).map((l) => l.trim().match(/^([A-Za-z_][A-Za-z0-9_]*):/)?.[1]).filter(Boolean);
}
const topIdx = (name) => lines.findIndex((l) => l.startsWith(name + ":"));
const svcStart = topIdx("services");
const svcBlock = blockAfter(svcStart);
function serviceKeys(name) {
  const i = lines.findIndex((l, n) => n > svcStart && l === `  ${name}:`);
  if (i < 0) { fail(`compose: servico "${name}" nao encontrado`); return new Set(); }
  const sub = blockAfter(i);
  const keys = [];
  for (const sec of ["environment", "args"]) {
    const j = sub.findIndex((l) => l.trim() === `${sec}:`);
    if (j >= 0) {
      const b = blockAfter(lines.indexOf(sub[j], i));
      keys.push(...keysOf(b.filter((l) => !l.trim().startsWith("<<"))));
    }
  }
  return new Set(keys);
}
const composeKeys = {};
for (const [g, def] of Object.entries(GROUPS)) {
  const s = new Set();
  for (const sh of def.shared ?? []) keysOf(blockAfter(topIdx(sh))).forEach((k) => s.add(k));
  for (const svc of def.services) serviceKeys(svc).forEach((k) => s.add(k));
  composeKeys[g] = s;
}
const composeRefs = new Set([...composeText.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]));
const composeAllKeys = new Set(Object.values(composeKeys).flatMap((s) => [...s]));

// ---- 3. .env.example e install.sh ----
const exampleText = read(".env.example");
const exampleActive = new Set([...exampleText.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
const exampleAny = new Set([...exampleActive, ...[...exampleText.matchAll(/^#\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1])]);
const installRaw = read("infra/install.sh");
const install = installRaw.replace(/^\s*#.*$/gm, "").replace(/\s#\s.*$/gm, "");
const heredoc = install.match(/<<ENV\n([\s\S]*?)\nENV\n/)?.[1] ?? "";
const installKeys = new Set([
  ...[...heredoc.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]),
  ...[...install.matchAll(/\b(?:setenv|ensure_secret)\s+([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]),
]);

// ---- 4. regras ----
const allCode = new Set(Object.values(codeVars).flatMap((s) => [...s]));
for (const [g, vars] of Object.entries(codeVars)) {
  const optional = new Set(Object.values(OPTIONAL[g] ?? {}).flatMap(words));
  for (const v of [...vars].sort()) {
    if (IMPLICIT.includes(v)) continue;
    const inCompose = composeKeys[g].has(v);
    if (!inCompose && !optional.has(v)) fail(`${g}: ${v} e lida pelo codigo mas o compose nao a passa (e nao esta em OPTIONAL)`);
  }
  for (const k of [...composeKeys[g]].sort()) {
    if (!vars.has(k) && !IMPLICIT.includes(k)) fail(`${g}: o compose passa ${k}, mas o codigo desse servico nao a le`);
  }
  for (const o of optional) if (!vars.has(o)) fail(`${g}: OPTIONAL lista ${o}, mas o codigo nao a le mais (limpe a lista)`);
}
// compose -> .env.example (toda ${VAR} precisa estar documentada, exceto as que o compose define para si)
for (const v of [...composeRefs].sort()) if (!exampleAny.has(v)) fail(`.env.example: falta ${v} (usada como \${${v}} no compose)`);
// .env.example -> alguem usa?
const used = new Set([...composeRefs, ...allCode]);
for (const v of [...exampleActive].sort()) {
  if (used.has(v) || words(EXAMPLE_ONLY).includes(v) || new RegExp(`\\b${v}\\b`).test(install)) continue;
  fail(`.env.example: ${v} nao e lida por nenhum servico nem referenciada no compose/install.sh`);
}
// install.sh -> alguem usa?
for (const v of [...installKeys].sort()) if (!used.has(v) && !composeAllKeys.has(v) && !new RegExp(`getenv "?${v}\\b`).test(install)) fail(`install.sh: grava ${v}, mas nenhum servico a le`);
// regra especifica do teste gratis
for (const v of ["DEPLOYMENT_MODE", "TRIAL_VENDOR_TENANT_ID", "SMTP_URL"]) {
  if (!installKeys.has(v)) fail(`install.sh: nao grava ${v}`);
  if (!composeKeys.api.has(v)) fail(`compose: a API nao recebe ${v}`);
}

if (errors.length) {
  console.error(`check-env: ${errors.length} problema(s)\n` + errors.map((e) => " - " + e).join("\n"));
  process.exit(1);
}
console.log(`check-env OK: ${Object.entries(codeVars).map(([g, s]) => `${g}=${s.size}`).join(" ")} variaveis lidas, compose/.env.example/install.sh alinhados`);
