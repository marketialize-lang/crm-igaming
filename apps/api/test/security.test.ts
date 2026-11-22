import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { setup, login, api, sendEvents, ago, uid, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let ownerA: string, agentA: string, ownerB: string;
let playerA: string;

before(async () => {
  ctx = await setup();
  const u = (s: typeof ctx.a, role: string) => s.users.find((x) => x.role === role)!;
  ownerA = await login(ctx.url, u(ctx.a, "owner").email, u(ctx.a, "owner").password);
  agentA = await login(ctx.url, u(ctx.a, "agent").email, u(ctx.a, "agent").password);
  ownerB = await login(ctx.url, u(ctx.b, "owner").email, u(ctx.b, "owner").password);
  const ext = uid("u");
  await sendEvents(ctx.url, ctx.a.brands[0]!, {
    events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(60), player_id: ext, name: "Segredo A", phone: "+5511977770001", email: "segredo@a.test" },
      { event_id: uid(), type: "deposito", occurred_at: ago(30), player_id: ext, transaction_id: uid("t"), amount: "10.00", currency: "BRL" },
    ],
  });
  const list = await api(ctx.url, ownerA, `/players?q=${ext}`);
  playerA = list.body.items[0].id;
});
after(async () => ctx?.close());

describe("isolamento entre tenants", () => {
  test("via API: tenant B nao ve nada do tenant A", async () => {
    const board = await api(ctx.url, ownerB, `/board`);
    const total = board.body.columns.reduce((s: number, c: any) => s + c.count, 0);
    assert.equal(total, 0);
    assert.equal((await api(ctx.url, ownerB, `/players/${playerA}`)).status, 404);
    assert.equal((await api(ctx.url, ownerB, `/brands/${ctx.a.brands[0]!.id}/api-keys`)).status, 404);
    assert.equal((await api(ctx.url, ownerB, `/board?brandId=${ctx.a.brands[0]!.id}`)).body.columns.reduce((s: number, c: any) => s + c.count, 0), 0);
    const brands = await api(ctx.url, ownerB, `/brands`);
    assert.deepEqual(brands.body.map((b: any) => b.name), ["Casa B"]);
    const users = await api(ctx.url, ownerB, `/users`);
    assert.ok(users.body.every((u: any) => u.email.endsWith("@b.test")));
  });

  test("via banco (RLS com crm_app): sem tenant nao ve nada; com tenant B nao ve A; nao insere em outro tenant", async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const t of ["players", "brands", "events_raw", "transactions", "audit_log", "api_keys", "users", "sessions", "tenants"]) {
        const r = await c.query(`select count(*)::int as n from ${t}`);
        assert.equal(r.rows[0].n, 0, `sem app.tenant_id, ${t} deve parecer vazia`);
      }
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [ctx.b.tenantId]);
      const r = await c.query(`select count(*)::int as n from players where tenant_id = $1`, [ctx.a.tenantId]);
      assert.equal(r.rows[0].n, 0);
      await assert.rejects(
        c.query(`insert into brands (tenant_id, name, slug, settings) values ($1, 'x', 'x', '{}')`, [ctx.a.tenantId]),
        /row-level security/,
      );
      await c.query("rollback");
    } finally {
      await c.end();
    }
  });

  test("auditoria e imutavel para a aplicacao", async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [ctx.a.tenantId]);
      await assert.rejects(c.query(`update audit_log set action = 'x'`), /permission denied/);
      await c.query("rollback");
      await c.query("begin");
      await c.query(`select set_config('app.tenant_id', $1, true)`, [ctx.a.tenantId]);
      await assert.rejects(c.query(`delete from audit_log`), /permission denied/);
      await c.query("rollback");
    } finally {
      await c.end();
    }
  });
});

describe("permissoes e dados pessoais", () => {
  test("sem login -> 401", async () => {
    assert.equal((await fetch(`${ctx.url}/board`)).status, 401);
    assert.equal((await fetch(`${ctx.url}/auth/me`)).status, 401);
    const me = await api(ctx.url, ownerA, `/auth/me`);
    assert.equal(me.body.baseCurrency, "USD");
    assert.equal((await fetch(`${ctx.url}/health`)).status, 200);
  });

  test("atendente ve celular mascarado e nao pode revelar, exportar, criar chave ou usuario", async () => {
    const d = await api(ctx.url, agentA, `/players/${playerA}`);
    assert.equal(d.status, 200);
    assert.equal(d.body.phoneMasked, "+55 ••••••0001");
    assert.equal(d.body.email, "s•••@a.test");
    assert.ok(!JSON.stringify(d.body).includes("5511977770001"));
    assert.equal((await api(ctx.url, agentA, `/players/${playerA}/phone`)).status, 403);
    assert.equal((await api(ctx.url, agentA, `/exports/players.csv`)).status, 403);
    assert.equal((await api(ctx.url, agentA, `/brands/${ctx.a.brands[0]!.id}/api-keys`, { method: "POST", body: '{"name":"x"}' })).status, 403);
    assert.equal((await api(ctx.url, agentA, `/users`)).status, 403);
  });

  test("dono revela celular (fica na auditoria) e exporta CSV com marca d'agua", async () => {
    const ph = await api(ctx.url, ownerA, `/players/${playerA}/phone`);
    assert.equal(ph.body.phone, "+5511977770001");
    const csv = await api(ctx.url, ownerA, `/exports/players.csv`);
    assert.equal(csv.status, 200);
    const lines = String(csv.body).replace(/^﻿/, "").split("\n");
    assert.match(lines[0]!, /Exportado por Dono Demo/);
    assert.ok(lines.some((l) => l.includes("+5511977770001")));
    const { DbService } = await import("../src/db/db.service.js");
    const { sql } = await import("drizzle-orm");
    const db = ctx.app.get(DbService);
    const audit = await db.withTenant(ctx.a.tenantId, (tx) => tx.execute(sql`select action from audit_log where action in ('player.phone_revealed','players.export')`));
    assert.deepEqual(audit.rows.map((r) => r.action).sort(), ["player.phone_revealed", "players.export"]);
  });

  test("clonar casa copia configuracoes, nunca jogadores ou chaves", async () => {
    const src = ctx.a.brands[0]!.id;
    await api(ctx.url, ownerA, `/brands/${src}`, { method: "PATCH", body: JSON.stringify({ settings: { temperatureRules: { fireWindowHours: 12, fireMinDeposits7d: 3, hotMaxDays: 2, warmMaxDays: 6, coldMaxDays: 20 } } }) });
    const cl = await api(ctx.url, ownerA, `/brands/${src}/clone`, { method: "POST", body: JSON.stringify({ name: "Casa Clonada" }) });
    assert.equal(cl.status, 201);
    assert.equal(cl.body.settings.temperatureRules.fireMinDeposits7d, 3);
    assert.equal(cl.body.settings.currency, "BRL");
    const keys = await api(ctx.url, ownerA, `/brands/${cl.body.id}/api-keys`);
    assert.deepEqual(keys.body, []);
    const board = await api(ctx.url, ownerA, `/board?brandId=${cl.body.id}`);
    assert.equal(board.body.columns.reduce((s: number, c: any) => s + c.count, 0), 0);
  });

  test("regras de temperatura invalidas sao recusadas", async () => {
    const r = await api(ctx.url, ownerA, `/brands/${ctx.a.brands[0]!.id}`, {
      method: "PATCH",
      body: JSON.stringify({ settings: { temperatureRules: { fireWindowHours: 24, fireMinDeposits7d: 2, hotMaxDays: 10, warmMaxDays: 5, coldMaxDays: 30 } } }),
    });
    assert.equal(r.status, 400);
  });

  test("usuario restrito a uma casa so ve aquela casa", async () => {
    const [b1, b2] = ctx.a.brands;
    const created = await api(ctx.url, ownerA, `/users`, { method: "POST", body: JSON.stringify({ name: "Restrito", email: "restrito@a.test", role: "manager", brandIds: [b2!.id] }) });
    assert.equal(created.status, 201);
    const c = await login(ctx.url, "restrito@a.test", created.body.temporaryPassword);
    // Senha temporaria: tudo bloqueado ate trocar (A1 / M-5)
    const blocked = await api(ctx.url, c, `/brands`);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error.code, "password_change_required");
    assert.equal((await api(ctx.url, c, `/auth/me`)).status, 200);
    const ch = await api(ctx.url, c, `/auth/password`, { method: "POST", body: JSON.stringify({ currentPassword: created.body.temporaryPassword, newPassword: "senha-nova-forte-123" }) });
    assert.equal(ch.status, 204);
    const brands = await api(ctx.url, c, `/brands`);
    assert.deepEqual(brands.body.map((b: any) => b.id), [b2!.id]);
    assert.equal((await api(ctx.url, c, `/players/${playerA}`)).status, 404);
    assert.equal((await api(ctx.url, c, `/board?brandId=${b1!.id}`)).status, 403);
  });
});
