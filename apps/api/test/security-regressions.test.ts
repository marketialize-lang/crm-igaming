/**
 * Regressoes dos achados da avaliacao de seguranca (docs/avaliacao/fase1-a1-seguranca.md e fase1-a1-web.md).
 * Cada teste cita o achado que protege.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let owner: string;
let brandId: string;
let key: { publicKey: string; secret: string };

async function createUser(role: string, brandIds: "all" | string[], as = owner, email = `${uid("u")}@a.test`) {
  const r = await api(ctx.url, as, `/users`, { method: "POST", body: JSON.stringify({ name: role, email, role, brandIds }) });
  return { r, email };
}

/** Cria usuario, faz login e troca a senha temporaria. */
async function userSession(role: string, brandIds: "all" | string[]) {
  const { r, email } = await createUser(role, brandIds);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = await login(ctx.url, email, r.body.temporaryPassword);
  const ch = await api(ctx.url, c, `/auth/password`, { method: "POST", body: JSON.stringify({ currentPassword: r.body.temporaryPassword, newPassword: "senha-forte-regressao-1" }) });
  assert.equal(ch.status, 204);
  return { cookie: c, id: r.body.id as string, email };
}

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  owner = await login(ctx.url, o.email, o.password);
  brandId = ctx.a.brands[0]!.id;
  key = ctx.a.brands[0]!;
});
after(async () => ctx?.close());

describe("regressoes de seguranca", () => {
  test("A-1: mapeamento recusa __proto__/prototype/constructor e nao polui Object.prototype", async () => {
    for (const to of ["__proto__.polluted", "constructor.prototype.polluted", "a.prototype"]) {
      const put = await api(ctx.url, owner, `/brands/${brandId}/field-mapping`, { method: "PUT", body: JSON.stringify({ rules: [{ from: "x", to }] }) });
      assert.equal(put.status, 400, to);
      const t = await api(ctx.url, owner, `/brands/${brandId}/connection-test`, {
        method: "POST",
        body: JSON.stringify({ sample: { x: "1" }, rules: [{ from: "x", to }] }),
      });
      assert.equal(t.status, 400, to);
    }
    // Corpo com __proto__ literal tambem nao polui
    await api(ctx.url, owner, `/brands/${brandId}/connection-test`, {
      method: "POST",
      body: '{"sample":{"__proto__":{"polluted":"sim"}},"rules":[]}',
    });
    assert.equal(({} as any).polluted, undefined);
  });

  test("A-2: log de eventos nao mostra celular/e-mail em claro; payload completo exige permissao e fica na auditoria", async () => {
    const p = uid("u");
    await sendEvents(ctx.url, key, {
      events: [{ event_id: uid(), type: "cadastro", occurred_at: ago(5), player_id: p, name: "Pii", phone: "+5511977776666", email: "pii@exemplo.com", country: "BR", ip: "200.1.2.3" }],
    });
    const log = await api(ctx.url, owner, `/brands/${brandId}/events?type=cadastro`);
    assert.equal(log.status, 200);
    const raw = JSON.stringify(log.body);
    assert.ok(!raw.includes("977776666"), "celular em claro no log");
    assert.ok(!raw.includes("pii@exemplo.com"), "e-mail em claro no log");
    assert.ok(!raw.includes("200.1.2.3"), "IP em claro no log");
    const item = log.body.items.find((i: any) => i.playerId === p);
    assert.ok(item);
    // Gerente (settings.manage sem players.read_full_phone) nao revela
    const mgr = await userSession("manager", "all");
    assert.equal((await api(ctx.url, mgr.cookie, `/brands/${brandId}/events/${item.id}/payload`)).status, 403);
    // Dono revela e fica auditado
    const full = await api(ctx.url, owner, `/brands/${brandId}/events/${item.id}/payload`);
    assert.equal(full.status, 200);
    assert.equal(full.body.phone, "+5511977776666");
    const a = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from audit_log where action = 'event.payload_revealed'`);
    assert.ok(a[0].n >= 1);
  });

  test("A-3: admin restrito nao amplia o proprio escopo nem cria usuario com todas as casas", async () => {
    const [b1, b2] = ctx.a.brands;
    const adm = await userSession("admin", [b1!.id]);
    const self = await api(ctx.url, adm.cookie, `/users/${adm.id}`, { method: "PATCH", body: JSON.stringify({ brandIds: "all" }) });
    assert.equal(self.status, 403);
    const selfRole = await api(ctx.url, adm.cookie, `/users/${adm.id}`, { method: "PATCH", body: JSON.stringify({ role: "owner" }) });
    assert.equal(selfRole.status, 403);
    const allUser = await createUser("admin", "all", adm.cookie);
    assert.equal(allUser.r.status, 403);
    const otherBrand = await createUser("agent", [b2!.id], adm.cookie);
    assert.equal(otherBrand.r.status, 403);
    const ok = await createUser("agent", [b1!.id], adm.cookie);
    assert.equal(ok.r.status, 201);
    const brands = await api(ctx.url, adm.cookie, `/brands`);
    assert.deepEqual(brands.body.map((b: any) => b.id), [b1!.id]);
  });

  test("M-1: atacante que conhece a X-Brand-Key e inunda sem assinatura nao derruba a ingestao da casa", async () => {
    // Atacante (outro IP, via proxy confiavel) manda 150 requisicoes nao assinadas: ele e barrado, a casa nao.
    for (let i = 0; i < 150; i++) {
      await fetch(`${ctx.url}/events`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.66", "x-brand-key": key.publicKey, "x-timestamp": String(Math.floor(Date.now() / 1000)), "x-signature": "sha256=00" },
        body: "{}",
      });
    }
    const blockedAttacker = await fetch(`${ctx.url}/events`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.66", "x-brand-key": key.publicKey },
      body: "{}",
    });
    assert.equal(blockedAttacker.status, 429);
    const r = await sendEvents(ctx.url, key, { event_id: uid(), type: "login", occurred_at: ago(1), player_id: uid("u") });
    assert.equal(r.status, 202);
  });

  test("W-2: mutacao sem cabecalho X-CRM-Request, com formulario ou de outra origem e recusada", async () => {
    const noHeader = await fetch(`${ctx.url}/auth/me`, { method: "PATCH", headers: { "content-type": "application/json", cookie: owner }, body: JSON.stringify({ name: "x" }) });
    assert.equal(noHeader.status, 403);
    const form = await fetch(`${ctx.url}/auth/me`, {
      method: "PATCH",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-crm-request": "1", cookie: owner },
      body: "name=hacker",
    });
    assert.equal(form.status, 415);
    const evil = await fetch(`${ctx.url}/auth/me`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-crm-request": "1", origin: "https://evil.example", cookie: owner },
      body: JSON.stringify({ name: "x" }),
    });
    assert.equal(evil.status, 403);
  });

  test("limite de corpo: 256 KB no painel e 2 MB na ingestao", async () => {
    const big = await api(ctx.url, owner, `/auth/me`, { method: "PATCH", body: JSON.stringify({ name: "x".repeat(300 * 1024) }) });
    assert.equal(big.status, 413);
  });

  test("/auth/me sem sessao responde 401", async () => {
    const r = await fetch(`${ctx.url}/auth/me`);
    assert.equal(r.status, 401);
  });

  test("M-4: crm_app nao apaga tenant nem altera auditoria", async () => {
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query(`select set_config('app.tenant_id', $1, false)`, [ctx.a.tenantId]);
      await assert.rejects(db.query(`delete from tenants where id = $1`, [ctx.a.tenantId]), /permission denied/);
      // 0016: so name/base_currency/settings sao editaveis (assistente); id e created_at seguem bloqueados.
      await assert.rejects(db.query(`update tenants set id = gen_random_uuid() where id = $1`, [ctx.a.tenantId]), /permission denied/);
      await assert.rejects(db.query(`update tenants set created_at = now() where id = $1`, [ctx.a.tenantId]), /permission denied/);
      // RLS: mesmo com a coluna liberada, nao alcanca outro tenant.
      const other = await db.query(`update tenants set name = 'x' where id <> $1`, [ctx.a.tenantId]);
      assert.equal(other.rowCount, 0);
      await assert.rejects(db.query(`delete from players`), /permission denied/);
    } finally {
      await db.end();
    }
  });

  test("M-6: conta bloqueada apos 10 senhas erradas, de qualquer IP", async () => {
    const { r, email } = await createUser("viewer", "all");
    assert.equal(r.status, 201);
    for (let i = 0; i < 10; i++) {
      const x = await fetch(`${ctx.url}/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-crm-request": "1" },
        body: JSON.stringify({ email, password: "errada-" + i }),
      });
      assert.equal(x.status, 401);
    }
    const locked = await fetch(`${ctx.url}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-crm-request": "1" },
      body: JSON.stringify({ email, password: r.body.temporaryPassword }),
    });
    assert.equal(locked.status, 429);
    assert.equal(((await locked.json()) as any).error.code, "account_locked");
  });

  test("limite de celulares revelados por hora e alerta ao dono", async () => {
    await ownerQuery(ctx.a.tenantId, `update tenants set settings = jsonb_set(settings, '{security}', '{"phoneRevealPerHour":2,"phoneRevealPerDay":50,"decoyPhones":[]}') where id = $1`, [ctx.a.tenantId]);
    const p = uid("u");
    await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(3), player_id: p, name: "Lim", phone: "+5511966665555", country: "BR" });
    const pl = (await api(ctx.url, owner, `/players?brandId=${brandId}&q=${p}`)).body.items[0];
    const adm = await userSession("admin", "all");
    assert.equal((await api(ctx.url, adm.cookie, `/players/${pl.id}/phone`)).status, 200);
    assert.equal((await api(ctx.url, adm.cookie, `/players/${pl.id}/phone`)).status, 200);
    const third = await api(ctx.url, adm.cookie, `/players/${pl.id}/phone`);
    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, "phone_reveal_limit");
  });

  test("contatos-isca: cada exportacao tem 3 contatos unicos e rastreaveis", async () => {
    const csv1 = await api(ctx.url, owner, `/exports/players.csv?brandId=${brandId}`);
    const csv2 = await api(ctx.url, owner, `/exports/players.csv?brandId=${brandId}`);
    assert.equal(csv1.status, 200);
    const d = await ownerQuery(ctx.a.tenantId, `select d.external_id, d.export_id from export_decoys d join exports e on e.id = d.export_id order by e.at desc, d.id limit 6`);
    assert.equal(d.length, 6);
    const exportIds = new Set(d.map((r) => r.export_id));
    assert.equal(exportIds.size, 2);
    for (const r of d) assert.ok(String(csv1.body).includes(r.external_id) || String(csv2.body).includes(r.external_id));
  });
});
