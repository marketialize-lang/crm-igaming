/** Convites de avaliação criados pela Central do Proprietário. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, type TestCtx } from "./helpers.js";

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
