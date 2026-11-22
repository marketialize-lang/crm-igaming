/** Regressoes da avaliacao fase3-a1-seguranca: F3-5 (destino de links), F3-6 (e-mail por tenant), F3-8 (troca de 2FA), F3-9 (phoneNumberId). */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
before(async () => { ctx = await setup(); });
after(async () => ctx?.close());

const j = (b: unknown) => JSON.stringify(b);

describe("seguranca fase 3", () => {
  test("F3-5: links so para dominios permitidos da casa (sem IP, sem credenciais, sem http, sem lista = recusado)", async () => {
    const { assertAllowedTarget } = await import("../src/links/links.service.js");
    const ok = ["casa.example"];
    assert.equal(assertAllowedTarget("https://casa.example/x", ok), "https://casa.example/x");
    assert.equal(assertAllowedTarget("https://app.casa.example/x", ok), "https://app.casa.example/x");
    for (const bad of ["https://evil.example/x", "https://casa.example.evil.example/", "https://evilcasa.example/", "http://casa.example/", "https://169.254.169.254/", "https://user:pw@casa.example/", "https://evil.example\\@casa.example/", "javascript:alert(1)"]) {
      assert.throws(() => assertAllowedTarget(bad, ok), /./, bad);
    }
    assert.throws(() => assertAllowedTarget("https://casa.example/", []), /./);

    // Pela API: influenciador + link para dominio nao permitido -> 400; redirect de link antigo fora da lista nao redireciona.
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const brand = ctx.a.brands[0]!;
    const inf = await api(ctx.url, c, `/influencers`, { method: "POST", body: j({ brandId: brand.id, name: "Zed" }) });
    assert.equal(inf.status, 201, JSON.stringify(inf.body));
    const mk = (baseUrl: string) => api(ctx.url, c, `/influencers/${inf.body.id}/links`, { method: "POST", body: j({ subId: "yt", baseUrl }) });
    assert.equal((await mk("https://login-banco.evil.example/entrar")).body.error.code, "link_domain_not_allowed");
    await ownerQuery(ctx.a.tenantId, `update brands set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{links}', '{"allowedDomains":["casa.example"]}'::jsonb) where id = $1`, [brand.id]);
    const good = await mk("https://casa.example/cadastro");
    assert.equal(good.status, 201, JSON.stringify(good.body));
    const code = new URL(good.body.shortUrl).pathname.split("/").pop();
    const hit = await fetch(`${ctx.url.replace(/\/api\/v1$/, "")}/r/${code}`, { redirect: "manual" });
    assert.equal(hit.status, 302);
    await ownerQuery(ctx.a.tenantId, `update brands set settings = jsonb_set(settings, '{links}', '{"allowedDomains":[]}'::jsonb) where id = $1`, [brand.id]);
    const blocked = await fetch(`${ctx.url.replace(/\/api\/v1$/, "")}/r/${code}`, { redirect: "manual" });
    assert.notEqual(blocked.status, 302, "dominio removido da lista: nao redireciona");
  });

  test("F3-6: POST /users nao revela nem reserva e-mail de outro tenant", async () => {
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const ob = ctx.b.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const body = (email: string) => j({ name: "Novo", email, role: "viewer", brandIds: [] });
    const cross = await api(ctx.url, c, `/users`, { method: "POST", body: body(ob.email) });
    assert.equal(cross.status, 201, "e-mail de outro tenant segue livre neste tenant: resposta igual a de e-mail novo");
    const dup = await api(ctx.url, c, `/users`, { method: "POST", body: body(owner.email) });
    assert.equal(dup.status, 409);
    assert.doesNotMatch(JSON.stringify(dup.body), /ja cadastrado/);
    // O dono do outro tenant continua entrando normalmente (a senha decide a conta).
    await login(ctx.url, ob.email, ob.password);
  });

  test("F3-8: trocar o 2FA exige senha + codigo atual; ligar derruba as outras sessoes", async () => {
    const { totpAt, currentStep } = await import("../src/auth/totp.js");
    const o = ctx.a.users.find((u) => u.role === "owner")!;
    const c1 = await login(ctx.url, o.email, o.password);
    const c2 = await login(ctx.url, o.email, o.password);
    const s = await api(ctx.url, c1, `/auth/2fa/setup`, { method: "POST" });
    assert.equal((await api(ctx.url, c1, `/auth/2fa/enable`, { method: "POST", body: j({ code: totpAt(s.body.secret, currentStep()) }) })).status, 200);
    assert.equal((await api(ctx.url, c2, `/auth/me`)).status, 401, "outra sessao derrubada ao ligar o 2FA");
    assert.equal((await api(ctx.url, c1, `/auth/me`)).status, 200);
    // Cookie roubado (so a sessao): setup/enable sem senha e codigo atual sao recusados.
    assert.equal((await api(ctx.url, c1, `/auth/2fa/setup`, { method: "POST" })).status, 401);
    assert.equal((await api(ctx.url, c1, `/auth/2fa/setup`, { method: "POST", body: j({ password: "errada", code: totpAt(s.body.secret, currentStep() + 1) }) })).status, 401);
    const s2 = await api(ctx.url, c1, `/auth/2fa/setup`, { method: "POST", body: j({ password: o.password, code: totpAt(s.body.secret, currentStep() + 1) }) });
    assert.equal(s2.status, 200, JSON.stringify(s2.body));
    const noPw = await api(ctx.url, c1, `/auth/2fa/enable`, { method: "POST", body: j({ code: totpAt(s2.body.secret, currentStep()) }) });
    assert.equal(noPw.status, 401);
    const ok = await api(ctx.url, c1, `/auth/2fa/enable`, { method: "POST", body: j({ code: totpAt(s2.body.secret, currentStep()), password: o.password }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  test("F3-9: phoneNumberId unico entre contas ativas de todos os tenants (indice no banco)", async () => {
    const { default: pg } = await import("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await c.connect();
    try {
      const [idx] = (await c.query(`select indexdef from pg_indexes where indexname = 'wa_accounts_phone_number_id_uq'`)).rows;
      assert.match(idx.indexdef, /UNIQUE/);
      assert.match(idx.indexdef, /phoneNumberId/);
      assert.match(idx.indexdef, /removed_at IS NULL/);
    } finally {
      await c.end();
    }
  });
});
