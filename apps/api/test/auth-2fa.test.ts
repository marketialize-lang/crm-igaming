/** A1 / M-5: verificacao em duas etapas (TOTP) para dono/admin. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
before(async () => { ctx = await setup(); });
after(async () => ctx?.close());

async function rawLogin(email: string, password: string, totp?: string) {
  const r = await fetch(`${ctx.url}/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" }, body: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }) });
  return { status: r.status, body: (await r.json()) as any };
}

test("2FA: liga com codigo, exige no login, nao aceita reuso, recuperacao vale uma vez, desliga com senha+codigo", async () => {
  const { totpAt, currentStep } = await import("../src/auth/totp.js");
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const c = await login(ctx.url, o.email, o.password);
  const s = await api(ctx.url, c, `/auth/2fa/setup`, { method: "POST" });
  assert.equal(s.status, 200);
  assert.match(s.body.otpauthUrl, /^otpauth:\/\/totp\//);
  assert.equal((await api(ctx.url, c, `/auth/2fa/enable`, { method: "POST", body: JSON.stringify({ code: "000000" }) })).status, 400);
  const en = await api(ctx.url, c, `/auth/2fa/enable`, { method: "POST", body: JSON.stringify({ code: totpAt(s.body.secret, currentStep()) }) });
  assert.equal(en.status, 200);
  assert.equal(en.body.recoveryCodes.length, 8);
  assert.equal((await api(ctx.url, c, `/auth/me`)).body.twoFactorEnabled, true);

  assert.equal((await rawLogin(o.email, o.password)).body.error.code, "totp_required");
  assert.equal((await rawLogin(o.email, o.password, "123456")).body.error.code, "invalid_totp");
  const next = totpAt(s.body.secret, currentStep() + 1);
  assert.equal((await rawLogin(o.email, o.password, next)).status, 200);
  assert.equal((await rawLogin(o.email, o.password, next)).status, 401, "mesmo codigo nao vale duas vezes");
  const rc = en.body.recoveryCodes[0];
  assert.equal((await rawLogin(o.email, o.password, rc)).status, 200);
  assert.equal((await rawLogin(o.email, o.password, rc)).status, 401);

  assert.equal((await api(ctx.url, c, `/auth/2fa/disable`, { method: "POST", body: JSON.stringify({ password: "errada", code: en.body.recoveryCodes[1] }) })).status, 401);
  assert.equal((await api(ctx.url, c, `/auth/2fa/disable`, { method: "POST", body: JSON.stringify({ password: o.password, code: en.body.recoveryCodes[1] }) })).status, 204);
  assert.equal((await rawLogin(o.email, o.password)).status, 200);
});

test("politica do tenant: 2FA obrigatorio para dono e admin (outros papeis seguem livres)", async () => {
  const { totpAt, currentStep } = await import("../src/auth/totp.js");
  const { hashPassword } = await import("../src/auth/auth.service.js");
  const { ownerQuery } = await import("./helpers.js");
  const o = ctx.b.users.find((u) => u.role === "owner")!;
  const ag = ctx.b.users.find((u) => u.role === "agent")!;
  await ownerQuery(ctx.b.tenantId, `update users set role = 'admin' where email = $1`, [ag.email]);
  await ownerQuery(ctx.b.tenantId, `insert into users (tenant_id, name, email, password_hash, role, locale) values ($1, 'Leitor', 'viewer@b.test', $2, 'viewer', 'pt-BR')`, [ctx.b.tenantId, await hashPassword("senha-do-leitor-123")]);
  const c = await login(ctx.url, o.email, o.password);
  // Quem liga a politica precisa ja usar 2FA (nao se tranca para fora).
  const early = await api(ctx.url, c, `/tenant/settings`, { method: "PATCH", body: JSON.stringify({ security: { require2faForAdmins: true } }) });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, "2fa_required_first");
  const s = await api(ctx.url, c, `/auth/2fa/setup`, { method: "POST" });
  assert.equal((await api(ctx.url, c, `/auth/2fa/enable`, { method: "POST", body: JSON.stringify({ code: totpAt(s.body.secret, currentStep()) }) })).status, 200);
  const on = await api(ctx.url, c, `/tenant/settings`, { method: "PATCH", body: JSON.stringify({ security: { require2faForAdmins: true } }) });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.equal(on.body.security.require2faForAdmins, true);
  assert.equal((await api(ctx.url, c, `/tenant/settings`)).body.security.require2faForAdmins, true);
  const [audit] = await ownerQuery(ctx.b.tenantId, `select count(*)::int as n from audit_log where action = 'tenant.settings_update'`);
  assert.equal(audit.n, 1);

  // Admin sem 2FA: entra, mas so consegue configurar o 2FA.
  const adm = await login(ctx.url, ag.email, ag.password);
  const me = await api(ctx.url, adm, `/auth/me`);
  assert.equal(me.status, 200);
  assert.equal(me.body.twoFactorSetupRequired, true);
  const blocked = await api(ctx.url, adm, `/players`);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, "2fa_setup_required");
  const s2 = await api(ctx.url, adm, `/auth/2fa/setup`, { method: "POST" });
  assert.equal(s2.status, 200);
  assert.equal((await api(ctx.url, adm, `/auth/2fa/enable`, { method: "POST", body: JSON.stringify({ code: totpAt(s2.body.secret, currentStep()) }) })).status, 200);
  assert.equal((await api(ctx.url, adm, `/players`)).status, 200);

  // Leitor: a politica nao se aplica.
  const v = await login(ctx.url, "viewer@b.test", "senha-do-leitor-123");
  assert.equal((await api(ctx.url, v, `/players`)).status, 200);
  // Com a politica ligada, dono/admin nao desligam o proprio 2FA.
  const off = await api(ctx.url, c, `/auth/2fa/disable`, { method: "POST", body: JSON.stringify({ password: o.password, code: totpAt(s.body.secret, currentStep() + 1) }) });
  assert.equal(off.status, 403);
  assert.equal(off.body.error.code, "2fa_required_by_policy");
});
