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
