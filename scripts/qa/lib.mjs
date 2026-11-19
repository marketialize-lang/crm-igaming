/**
 * Utilitarios do QA (A2): login, chamadas a API, envio assinado, espera do processamento e consultas diretas ao banco.
 * Consulta ao banco usa `sudo -u postgres psql` (superusuario, ignora RLS) — so leitura, so para conferencia.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { signPayload } from "../../packages/shared/dist/index.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
// Ambiente isolado recomendado (nao atrapalha quem desenvolve na :4000 / banco crm):
//   QA_API=http://localhost:4100 QA_DB=crm_qa QA_CREDS=scripts/qa/out/qa-credentials.json
export const API = process.env.QA_API ?? "http://localhost:4000";
export const DB = process.env.QA_DB ?? "crm";
export const creds = JSON.parse(readFileSync(process.env.QA_CREDS ? join(ROOT, process.env.QA_CREDS) : join(ROOT, "apps/api/.demo-credentials.json"), "utf8"));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeClient() {
  let cookie = "";
  async function call(method, path, body, { raw = false, expectOk = true } = {}) {
    let res;
    for (let i = 0; ; i++) {
      try {
        res = await fetch(`${API}/api/v1${path}`, {
          method,
          // X-CRM-Request: protecao CSRF das mutacoes (A1 / W-2)
          headers: { "content-type": "application/json", "x-crm-request": "1", ...(cookie ? { cookie } : {}) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        break;
      } catch (e) {
        if (i > 20) throw e;
        await sleep(2000);
      }
    }
    const sc = res.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
    const buf = Buffer.from(await res.arrayBuffer());
    if (raw) return { status: res.status, headers: res.headers, buf };
    const text = buf.toString("utf8");
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (expectOk && !res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
    return expectOk ? json : { status: res.status, json };
  }
  return {
    call,
    get: (p, o) => call("GET", p, undefined, o),
    post: (p, b, o) => call("POST", p, b, o),
    put: (p, b, o) => call("PUT", p, b, o),
    patch: (p, b, o) => call("PATCH", p, b, o),
    del: (p, o) => call("DELETE", p, undefined, o),
    async login(email, password) {
      for (let i = 0; ; i++) {
        const r = await call("POST", "/auth/login", { email, password }, { expectOk: false });
        if (r.status < 300) {
          // Senha temporaria: troca obrigatoria no 1o acesso (A1 / M-5)
          if (r.json?.mustChangePassword) {
            const np = `Qa-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
            const ch = await call("POST", "/auth/password", { currentPassword: password, newPassword: np }, { expectOk: false });
            if (ch.status >= 300) throw new Error(`troca de senha ${ch.status}: ${JSON.stringify(ch.json)}`);
            const r2 = await call("POST", "/auth/login", { email, password: np }, { expectOk: false });
            if (r2.status >= 300) throw new Error(`login apos troca ${r2.status}`);
            r2.json.__passwordChanged = true;
            return r2.json;
          }
          return r.json;
        }
        if (r.status !== 429 || i > 12) throw new Error(`login ${r.status}: ${JSON.stringify(r.json)}`);
        await sleep(10000);
      }
    },
  };
}

export async function ownerClient() {
  const c = makeClient();
  const o = creds.users.find((u) => u.role === "owner");
  await c.login(o.email, o.password);
  return c;
}

/** Envia corpo assinado para /events. Retorna {status, json}. */
export async function sendSigned(key, body, { tsOffset = 0, rawBody } = {}) {
  const raw = rawBody ?? JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000) + tsOffset;
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`${API}/api/v1/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-brand-key": key.publicKey,
          "x-timestamp": String(ts),
          "x-signature": signPayload(key.secret, ts, raw),
        },
        body: raw,
      });
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { json = text; }
      if (res.status === 429 && i < 10) { await sleep(1100); continue; }
      return { status: res.status, json };
    } catch (e) {
      if (i > 20) throw e;
      await sleep(2000);
    }
  }
}

export function sql(q, db = DB) {
  const out = execFileSync("sudo", ["-u", "postgres", "psql", "-d", db, "-At", "-F", "\t", "-c", q], { encoding: "utf8", cwd: "/tmp" });
  return out.trim() ? out.trim().split("\n").map((l) => l.split("\t")) : [];
}
export const sql1 = (q) => sql(q)[0]?.[0];

/** Espera ate nao haver eventos pendentes na casa. */
export async function waitProcessed(brandId, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    const pending = Number(sql1(`select count(*) from events_raw where brand_id='${brandId}' and status='pending'`));
    if (pending === 0) return Date.now() - t0;
    if (Date.now() - t0 > timeoutMs) return -pending;
    await sleep(500);
  }
}

export const iso = (d) => new Date(d).toISOString();
export const hoursAgo = (h) => iso(Date.now() - h * 3600_000);
export const daysAgo = (d) => hoursAgo(d * 24);
let seq = 0;
export const uid = (p = "qa") => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export async function newBrand(c, name, settings) {
  const brand = await c.post("/brands", { name, settings });
  const key = await c.post(`/brands/${brand.id}/api-keys`, { name: "qa" });
  return { brand, key };
}

/** Resultado de um caso de teste. */
export const results = [];
export function record(id, area, ok, detail, severity = "media") {
  results.push({ id, area, ok, detail, severity: ok ? null : severity });
  console.log(`${ok ? "  ✔" : "  ✖"} [${id}] ${area}: ${detail}`);
}
