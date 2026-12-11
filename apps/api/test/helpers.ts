/**
 * Infra de testes: banco crm_test (zerado a cada arquivo), fila inline (sem Redis), API numa porta aleatoria.
 * As variaveis precisam ser definidas ANTES de importar qualquer modulo da API (config le no import).
 */
process.env.DATABASE_URL ??= "postgres://crm_app:crm_app_dev@localhost:5432/crm_test";
process.env.DATABASE_OWNER_URL ??= "postgres://crm_owner:crm_owner_dev@localhost:5432/crm_test";
process.env.QUEUE_INLINE = "1";
process.env.RUN_WORKERS = "0";
process.env.API_RATE_PER_MINUTE = "100000";
process.env.LOGIN_RATE_PER_MINUTE ??= "1000";
if (process.env.DATABASE_URL.endsWith("/crm")) throw new Error("testes nao podem rodar no banco de dev");

import type { INestApplication } from "@nestjs/common";
import { signPayload } from "@crm/shared";

export type SeedOutput = import("../src/scripts/seed.js").SeedOutput;

export interface TestCtx {
  app: INestApplication;
  url: string;
  a: SeedOutput;
  b: SeedOutput;
  close: () => Promise<void>;
}

/** `keepControlMin`: mantem o controle minimo de 2% das automacoes (os demais testes zeram para ter campanhas sem controle). */
export async function setup(opts: { keepControlMin?: boolean } = {}): Promise<TestCtx> {
  const { resetDatabase } = await import("../src/scripts/migrate.js");
  const { seed } = await import("../src/scripts/seed.js");
  const { createApp } = await import("../src/bootstrap.js");
  const owner = process.env.DATABASE_OWNER_URL!;
  await resetDatabase(owner);
  // Fixtures de integração mantém um perfil estável, separado dos dados do seed de demonstração.
  const a = await seed(owner, {
    quiet: true,
    writeFile: false,
    tenantName: "Tenant A",
    emailDomain: "a.test",
    brands: [
      { name: "Casa Teste", currency: "BRL", timezone: "America/Sao_Paulo", country: "BR", locale: "pt-BR" },
      { name: "Lucky Manila", currency: "PHP", timezone: "Asia/Manila", country: "PH", locale: "en" },
      { name: "Golden Vegas", currency: "USD", timezone: "America/New_York", country: "US", locale: "en" },
    ],
  });
  const b = await seed(owner, {
    quiet: true,
    writeFile: false,
    tenantName: "Tenant B",
    emailDomain: "b.test",
    brands: [{ name: "Casa B", currency: "PHP", timezone: "Asia/Manila", country: "PH", locale: "en" }],
  });
  if (!opts.keepControlMin) {
    for (const t of [a.tenantId, b.tenantId]) await ownerQuery(t, `insert into uplift_settings (tenant_id, min_control_pct) values ($1, 0) on conflict (tenant_id) do update set min_control_pct = 0`, [t]);
  }
  const app = await createApp({ logger: process.env.CRM_TEST_LOG === "1" });
  await app.listen(0, "127.0.0.1");
  const addr = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}/api/v1`;
  return { app, url, a, b, close: () => app.close() };
}

export async function login(url: string, email: string, password: string): Promise<string> {
  const r = await fetch(`${url}/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1", connection: "close" }, body: JSON.stringify({ email, password }) });
  if (r.status !== 200) throw new Error(`login falhou: ${r.status} ${await r.text()}`);
  const c = r.headers.get("set-cookie")!;
  return c.split(";")[0]!;
}

export async function api(url: string, cookie: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`${url}${path}`, {
    ...init,
    // Close loopback connections between tests; reusing a stale keep-alive socket can raise ECONNRESET.
    headers: { "content-type": "application/json", "x-crm-request": "1", cookie, connection: "close", ...(init.headers ?? {}) },
  });
  const text = await r.text();
  let body: any = text;
  try { body = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, body };
}

export async function sendEvents(
  url: string,
  key: { publicKey: string; secret: string },
  body: unknown,
  opts: { ts?: number; secret?: string; rawOverride?: string } = {},
) {
  const raw = JSON.stringify(body);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const r = await fetch(`${url}/events`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-brand-key": key.publicKey,
      "x-timestamp": String(ts),
      "x-signature": signPayload(opts.secret ?? key.secret, ts, raw),
    },
    body: opts.rawOverride ?? raw,
  });
  return { status: r.status, body: (await r.json()) as any };
}

/** `minutes` antes de "agora" — no relogio do motor quando um teste o congelou (configureClockForTests), senao a hora real. */
export const ago = (minutes: number) => new Date(((globalThis as { __crmTestNow?: () => Date }).__crmTestNow?.() ?? new Date()).getTime() - minutes * 60_000).toISOString();
export const daysAgo = (d: number) => ago(d * 1440);
let n = 0;
export const uid = (p = "e") => `${p}-${Date.now().toString(36)}-${++n}`;

/** Consulta como DONO do banco (RLS FORCE: precisa do tenant). Para conferir efeitos nos testes. */
export async function ownerQuery(tenantId: string, q: string, params: unknown[] = []): Promise<any[]> {
  const { default: pg } = await import("pg");
  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
  try {
    await c.query("begin");
    await c.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const r = await c.query(q, params);
    await c.query("commit");
    return r.rows;
  } finally {
    await c.end();
  }
}
