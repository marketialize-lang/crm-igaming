/** Convites de avaliação criados pela Central do Proprietário. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";

// Convites criados pela central usam o modelo hospedado de trials, mesmo quando os demais testes simulam instalação própria.
process.env.DEPLOYMENT_MODE = "hosted_trial";
process.env.MAIL_TRANSPORT = "memory";
process.env.PRODUCT_OWNER_ADMIN_EMAIL = "owner@a.test";

let ctx: TestCtx;
let Mail: typeof import("../src/common/mail.service.js").MailService;

before(async () => {
  ctx = await setup();
  Mail = (await import("../src/common/mail.service.js")).MailService;
});
after(async () => ctx?.close());

describe("avaliações por convite", () => {
  test("reserva o e-mail da Central do Proprietário contra criação em outro tenant", async () => {
    const tenantBOwner = ctx.b.users.find((user) => user.role === "owner")!;
    const tenantBCookie = await login(ctx.url, tenantBOwner.email, tenantBOwner.password);
    const response = await api(ctx.url, tenantBCookie, "/users", {
      method: "POST",
      body: JSON.stringify({ name: "Conta falsa", email: "OWNER@A.TEST", role: "owner", brandIds: "all", locale: "pt-BR" }),
    });
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error.code, "email_unavailable");
  });

  test("nega login da identidade reservada se houver contas owner duplicadas", async () => {
    const owner = ctx.a.users.find((user) => user.role === "owner")!;
    const existingSession = await login(ctx.url, owner.email, owner.password);
    const { hash } = await import("@node-rs/argon2");
    const duplicateHash = await hash("attacker-known-password", { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    try {
      await ownerQuery(ctx.b.tenantId, `insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
        values ($1, 'Conta duplicada', 'owner@a.test', $2, 'owner', null, 'pt-BR')`, [ctx.b.tenantId, duplicateHash]);
      const response = await fetch(`${ctx.url}/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-crm-request": "1", connection: "close" },
        body: JSON.stringify({ email: owner.email, password: owner.password }),
      });
      assert.equal(response.status, 401);
      assert.match(await response.text(), /invalid_credentials/);
      const staleSession = await api(ctx.url, existingSession, "/product-owner/trials");
      assert.equal(staleSession.status, 401, JSON.stringify(staleSession.body));
    } finally {
      await ownerQuery(ctx.b.tenantId, "delete from users where tenant_id = $1 and email = 'owner@a.test' and name = 'Conta duplicada'", [ctx.b.tenantId]);
    }
  });

  test("o proprietário cria o convite, o convidado define senha e o link é de uso único", async () => {
    const owner = ctx.a.users.find((user) => user.role === "owner")!;
    const ownerCookie = await login(ctx.url, owner.email, owner.password);
    const result = await api(ctx.url, ownerCookie, "/product-owner/trials", {
      method: "POST",
      body: JSON.stringify({ email: "teste@empresa.example", company: "Empresa Teste", country: "BR", locale: "pt-BR", trialDays: 15, starter: "sample" }),
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.status, "sent");

    const message = [...Mail.outbox].reverse().find((item) => item.to === "teste@empresa.example");
    assert.ok(message, "convite enviado por e-mail");
    const token = message.text.match(/\/signup#([A-Za-z0-9_-]{40,60})/)?.[1];
    assert.ok(token, "token aparece no fragmento do link individual");
    assert.doesNotMatch(message.text, /senha:/i, "a senha não é enviada ao convidado");

    const activation = await fetch(`${ctx.url}/trial-invites/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-crm-request": "1" },
      body: JSON.stringify({ token, name: "Pessoa Teste", password: "senha-segura-dez-123", acceptHostedData: true }),
    });
    const activationBody = await activation.text();
    assert.equal(activation.status, 201, activationBody);
    const activated = JSON.parse(activationBody) as { apiKey: unknown };
    assert.equal(activated.apiKey, null, "avaliação com dados sintéticos não expõe credencial de integração");
    const inviteeCookie = activation.headers.get("set-cookie")?.split(";")[0];
    assert.ok(inviteeCookie, "ativação inicia a sessão");

    const plan = await api(ctx.url, inviteeCookie!, "/plan/status");
    assert.equal(plan.status, 200);
    assert.equal(plan.body.plan, "trial");
    assert.ok(plan.body.daysLeft <= 15 && plan.body.daysLeft >= 14);

    const list = await api(ctx.url, ownerCookie, "/product-owner/trials");
    assert.equal(list.status, 200);
    const row = list.body.find((item: { email: string }) => item.email === "teste@empresa.example");
    assert.ok(row);
    assert.equal(row.status, "active");
    assert.equal(row.trialDays, 15);
    assert.ok(row.players > 0, "o proprietário vê uma contagem agregada dos dados de exemplo");
    assert.equal("playerNames" in row, false);
    assert.equal("events" in row, false);

    const reused = await fetch(`${ctx.url}/trial-invites/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-crm-request": "1" },
      body: JSON.stringify({ token, name: "Pessoa Teste", password: "senha-segura-dez-123", acceptHostedData: true }),
    });
    assert.equal(reused.status, 400, "token já consumido não pode ser reutilizado");
  });

  test("Outro aceita convite de 7 dias sem inventar país e mantém USD/UTC ao ativar", async () => {
    const owner = ctx.a.users.find((user) => user.role === "owner")!;
    const ownerCookie = await login(ctx.url, owner.email, owner.password);
    const email = "pais-desconhecido@empresa.example";
    const result = await api(ctx.url, ownerCookie, "/product-owner/trials", {
      method: "POST",
      body: JSON.stringify({ email, company: "Operação sem país informado", country: "OTHER", locale: "en", trialDays: 7, starter: "sample" }),
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.status, "sent");

    const list = await api(ctx.url, ownerCookie, "/product-owner/trials");
    const invite = list.body.find((item: { email: string }) => item.email === email);
    assert.ok(invite);
    assert.equal(invite.country, null, "país desconhecido fica sem atribuição fictícia");
    assert.equal(invite.trialDays, 7);

    const message = [...Mail.outbox].reverse().find((item) => item.to === email);
    const token = message?.text.match(/\/signup#([A-Za-z0-9_-]{40,60})/)?.[1];
    assert.ok(token);
    const activation = await fetch(`${ctx.url}/trial-invites/accept`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-crm-request": "1" },
      body: JSON.stringify({ token, name: "Pessoa Teste", password: "senha-segura-dez-123", acceptHostedData: true }),
    });
    assert.equal(activation.status, 201, await activation.text());
    const inviteeCookie = activation.headers.get("set-cookie")?.split(";")[0];
    assert.ok(inviteeCookie);
    const brands = await api(ctx.url, inviteeCookie!, "/brands");
    assert.equal(brands.status, 200, JSON.stringify(brands.body));
    const createdBrand = brands.body.find((item: { name: string }) => item.name === "Operação sem país informado");
    assert.ok(createdBrand, JSON.stringify(brands.body));
    assert.equal(createdBrand.settings.currency, "USD");
    assert.equal(createdBrand.settings.timezone, "UTC");
    assert.deepEqual(createdBrand.settings.countries, []);
  });

  test("não há cadastro público nem exportação de leads; a central exige a conta proprietária autorizada", async () => {
    for (const [method, path] of [
      ["GET", "/signup/notice"], ["POST", "/signup"], ["POST", "/trial/signup"],
      ["GET", "/vendor/trials"], ["GET", "/vendor/trials/leads.csv"],
    ] as const) {
      const response = await fetch(`${ctx.url}${path}`, {
        method,
        headers: { "content-type": "application/json", "x-crm-request": "1" },
        ...(method === "POST" ? { body: "{}" } : {}),
      });
      assert.equal(response.status, 404, `${method} ${path}`);
    }

    const otherOwner = ctx.b.users.find((user) => user.role === "owner")!;
    const cookie = await login(ctx.url, otherOwner.email, otherOwner.password);
    const denied = await api(ctx.url, cookie, "/product-owner/trials");
    assert.equal(denied.status, 404, "outra conta owner não abre a central do produto");
  });
});
