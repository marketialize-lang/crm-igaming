/**
 * Teste gratis de 2 dias na instancia hospedada (DEPLOYMENT_MODE=hosted_trial): cadastro com codigo por e-mail,
 * anti-abuso, dados de exemplo ou chave de API, somente leitura apos o fim e exclusao automatica apos a carencia.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";

process.env.DEPLOYMENT_MODE = "hosted_trial";
process.env.MAIL_TRANSPORT = "memory";
process.env.SIGNUP_PER_IP_PER_DAY = "3";
process.env.SIGNUP_RATE_PER_MINUTE = "100";

let ctx: TestCtx;
let Mail: typeof import("../src/common/mail.service.js").MailService;

const form = (email: string, over: Record<string, unknown> = {}) => ({
  companyName: "Dragon Bet Ltd", name: "Chen Wei", email, password: "senha-do-teste-123", country: "PH", currency: "PHP",
  timezone: "Asia/Manila", locale: "zh-CN", starter: "sample", acceptTerms: true, acknowledgeHostedData: true, ...over,
});

async function post(path: string, body: unknown) {
  const r = await fetch(`${ctx.url}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}

function lastCode(email: string): string {
  const m = [...Mail.outbox].reverse().find((x) => x.to === email);
  const c = m?.text.match(/\d{6}/)?.[0];
  if (!c) throw new Error("codigo nao enviado");
  return c;
}

before(async () => {
  ctx = await setup();
  Mail = (await import("../src/common/mail.service.js")).MailService;
});
after(async () => ctx?.close());

describe("teste gratis hospedado", () => {
  test("aviso do cadastro e validacoes (aceites obrigatorios, e-mail descartavel)", async () => {
    const n = await fetch(`${ctx.url}/signup/notice`);
    const nb = (await n.json()) as any;
    assert.equal(nb.enabled, true);
    assert.equal(nb.trialDays, 2);
    assert.match(nb.notice["pt-BR"], /servidor do fornecedor/);
    assert.match(nb.notice.en, /lasts 2 days.*for 7 more days/);
    assert.equal((await post(`/signup`, form("a@empresa1.com", { acknowledgeHostedData: false }))).status, 400);
    assert.equal((await post(`/signup`, form("a@empresa1.com", { acceptTerms: false }))).status, 400);
    const disp = await post(`/signup`, form("x@mailinator.com"));
    assert.equal(disp.status, 400);
    assert.equal(disp.body.error.code, "disposable_email");
  });

  test("aviso usa o prazo configurado do teste e da carência", async () => {
    const { config } = await import("../src/config.js");
    const { trialDays, trialGraceDays } = config;
    config.trialDays = 9;
    config.trialGraceDays = 4;
    try {
      const r = await fetch(`${ctx.url}/signup/notice`);
      const notice = (await r.json()) as any;
      assert.equal(notice.trialDays, 9);
      assert.equal(notice.graceDays, 4);
      assert.match(notice.notice.en, /lasts 9 days.*for 4 more days/);
    } finally {
      config.trialDays = trialDays;
      config.trialGraceDays = trialGraceDays;
    }
  });

  test("codigo errado 5x bloqueia; codigo certo cria o teste com dados de exemplo", async () => {
    const email = "dono@dragonbet.example";
    const s = await post(`/signup`, form(email));
    assert.equal(s.status, 202);
    assert.equal(s.body.status, "code_sent");
    assert.match(s.body.notice, /供应商的服务器/);
    const code = lastCode(email);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) assert.equal((await post(`/signup/verify`, { email, code: wrong })).status, 400);
    const blocked = await post(`/signup/verify`, { email, code });
    assert.equal(blocked.status, 429);
  });

  test("cadastro com dados de exemplo: plano de 2 dias, casa com jogadores", async () => {
    const email = "chen@goldenpanda.example";
    assert.equal((await post(`/signup`, form(email))).status, 202);
    const v = await post(`/signup/verify`, { email, code: lastCode(email) });
    assert.equal(v.status, 201, JSON.stringify(v.body));
    assert.ok(v.body.sampleEvents > 100);
    const c = await login(ctx.url, email, "senha-do-teste-123");
    const st = await api(ctx.url, c, `/plan/status`);
    assert.equal(st.body.mode, "hosted_trial");
    assert.equal(st.body.plan, "trial");
    assert.equal(st.body.daysLeft, 2);
    assert.equal(st.body.readOnly, false);
    assert.equal(st.body.maxBrands, 3);
    assert.equal(st.body.installationId, undefined);
    const board = await api(ctx.url, c, `/board?brandId=${v.body.brandId}`);
    const total = board.body.columns.reduce((s: number, col: any) => s + col.count, 0);
    assert.equal(total, 150);
    const brand = (await api(ctx.url, c, `/brands`)).body[0];
    assert.equal(brand.settings.currency, "PHP");
    assert.equal(brand.settings.chineseMetricsMode, true);
    // Instalar licenca nao existe na instancia hospedada
    assert.equal((await api(ctx.url, c, `/license`, { method: "POST", body: JSON.stringify({ key: "x".repeat(40) }) })).status, 403);
  });

  test("cadastro 'conectar minha casa' devolve chave de API que funciona", async () => {
    const email = "ops@silvermoon.example";
    assert.equal((await post(`/signup`, form(email, { starter: "connect", locale: "en", currency: "USD", country: "US", timezone: "America/New_York" }))).status, 202);
    const v = await post(`/signup/verify`, { email, code: lastCode(email) });
    assert.equal(v.status, 201);
    assert.ok(v.body.apiKey.secret);
    const r = await sendEvents(ctx.url, v.body.apiKey, { event_id: uid(), type: "cadastro", occurred_at: ago(2), player_id: uid("p"), name: "Real" });
    assert.equal(r.status, 202);
    assert.equal(r.body.results[0].status, "accepted");
  });

  test("anti-abuso: limite por IP; e-mail ja cadastrado nao e revelado", async () => {
    // 3 cadastros deste IP hoje -> o 4o e barrado
    const r = await post(`/signup`, form("quarto@outra.example"));
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, "signup_ip_limit");
    // De outro IP, com e-mail que ja tem conta: mesma resposta (sem enumeracao); o e-mail avisa que a conta existe
    const res = await fetch(`${ctx.url}/signup`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-crm-request": "1", "x-forwarded-for": "198.51.100.7" },
      body: JSON.stringify(form("chen@goldenpanda.example")),
    });
    assert.equal(res.status, 202);
    const last = [...Mail.outbox].reverse().find((m) => m.to === "chen@goldenpanda.example")!;
    assert.ok(!/\d{6}/.test(last.text));
    assert.match(last.text, /已使用过免费试用/);
  });

  test("fim do teste: somente leitura + exportacao; depois da carencia, tudo apagado", async () => {
    const email = "chen@goldenpanda.example";
    const c = await login(ctx.url, email, "senha-do-teste-123");
    const me = (await api(ctx.url, c, `/auth/me`)).body;
    const brandId = (await api(ctx.url, c, `/brands`)).body[0].id;
    await ownerQuery(me.tenantId, `update tenants set trial_ends_at = now() - interval '1 hour', purge_after = now() + interval '6 days' where id = $1`, [me.tenantId]);
    const st = await api(ctx.url, c, `/plan/status`);
    assert.equal(st.body.readOnly, true);
    assert.equal(st.body.daysLeft, 0);
    const patch = await api(ctx.url, c, `/brands/${brandId}`, { method: "PATCH", body: JSON.stringify({ name: "x" }) });
    assert.equal(patch.status, 403);
    assert.equal(patch.body.error.code, "plan_read_only");
    const csv = await api(ctx.url, c, `/exports/players.csv?brandId=${brandId}`);
    assert.equal(csv.status, 200);
    // Carencia acabou: a varredura apaga o tenant
    await ownerQuery(me.tenantId, `update tenants set purge_after = now() - interval '1 minute' where id = $1`, [me.tenantId]);
    const { QueueService } = await import("../src/queue/queue.service.js");
    await ctx.app.get(QueueService).sweep();
    const gone = await ownerQuery(me.tenantId, `select count(*)::int as n from players`);
    assert.equal(gone[0].n, 0);
    const relog = await fetch(`${ctx.url}/auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" }, body: JSON.stringify({ email, password: "senha-do-teste-123" }) });
    assert.equal(relog.status, 401);
    // Tenants licenciados (seed) nao sao tocados
    assert.equal((await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from tenants where id = $1`, [ctx.a.tenantId]))[0].n, 1);
  });
});
