/**
 * Operacao do teste gratis (docs/OPERACAO-TRIAL.md §8): /trial/signup + /trial/verify (sessao), rotas internas do
 * trial-feeder, janitor (lembretes, expiracao, exclusao), painel do vendedor, limites e 1 teste por e-mail.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, uid, ownerQuery, type TestCtx } from "./helpers.js";

process.env.DEPLOYMENT_MODE = "hosted_trial";
process.env.MAIL_TRANSPORT = "memory";
process.env.SIGNUP_PER_IP_PER_DAY = "50";
process.env.SIGNUP_RATE_PER_MINUTE = "100";
process.env.TRIAL_MAX_SIGNUPS_PER_DAY = "2";
process.env.TRIAL_FEEDER_TOKEN = "token-do-alimentador-123456";
process.env.TRIAL_MAX_USERS = "3";

let ctx: TestCtx;
let Mail: typeof import("../src/common/mail.service.js").MailService;
let vendor: string;
const FEED = { authorization: `Bearer ${process.env.TRIAL_FEEDER_TOKEN}` };

async function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const r = await fetch(`${ctx.url}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1", ...headers }, body: JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? null };
}
const lastMail = (to: string) => [...Mail.outbox].reverse().find((m) => m.to === to);
const code = (to: string) => lastMail(to)!.text.match(/\d{6}/)![0];
const form = (email: string, over: Record<string, unknown> = {}) => ({
  name: "Maria Reyes", email, company: "Lucky Star PH", country: "PH", locale: "en", password: "senha-forte-12345", acceptTerms: true, ...over,
});

let trialA: { tenantId: string; brandId: string; cookie: string };

before(async () => {
  ctx = await setup();
  Mail = (await import("../src/common/mail.service.js")).MailService;
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  vendor = await login(ctx.url, o.email, o.password);
});
after(async () => ctx?.close());

describe("operacao do teste gratis", () => {
  test("F3-10: TRIAL_MODE e SMTP_HOST/PORT/USER/PASS sao aceitos; producao hosted_trial exige vendedor e SMTP", async () => {
    const c = await import("../src/config.js");
    assert.equal(c.deploymentModeFromEnv({ TRIAL_MODE: "1" }), "hosted_trial");
    assert.equal(c.deploymentModeFromEnv({ TRIAL_MODE: "true" }), "hosted_trial");
    assert.equal(c.deploymentModeFromEnv({}), "self_hosted");
    assert.equal(c.deploymentModeFromEnv({ DEPLOYMENT_MODE: "self_hosted", TRIAL_MODE: "1" }), "self_hosted");
    assert.equal(c.smtpUrlFromEnv({ SMTP_HOST: "smtp.example", SMTP_PORT: "465", SMTP_USER: "u@x", SMTP_PASS: "p:w" }), "smtps://u%40x:p%3Aw@smtp.example:465");
    assert.equal(c.smtpUrlFromEnv({ SMTP_HOST: "smtp.example", SMTP_USER: "u", SMTP_PASSWORD: "s" }), "smtp://u:s@smtp.example:587");
    assert.equal(c.smtpUrlFromEnv({ SMTP_URL: "smtp://a@b:25", SMTP_HOST: "x" }), "smtp://a@b:25");
    const prod = { ...c.config, isProd: true, deploymentMode: "hosted_trial" as const, mailTransport: "smtp" as const };
    assert.throws(() => c.assertDeploymentConfig({ ...prod, trialVendorTenantId: "", smtpUrl: "smtp://x:25" }), /TRIAL_VENDOR_TENANT_ID/);
    assert.throws(() => c.assertDeploymentConfig({ ...prod, trialVendorTenantId: ctx.a.tenantId, smtpUrl: "" }), /SMTP/);
    c.assertDeploymentConfig({ ...prod, trialVendorTenantId: ctx.a.tenantId, smtpUrl: "smtp://x:25" });
  });

  test("/trial/signup (formato curto) + /trial/verify: casa com moeda/fuso do pais e sessao iniciada", async () => {
    const email = "maria@luckystar.example";
    const s = await post(`/trial/signup`, form(email));
    assert.equal(s.status, 202);
    const v = await post(`/trial/verify`, { email, code: code(email) });
    assert.equal(v.status, 201);
    assert.ok(v.cookie, "verify inicia a sessao");
    const me = await api(ctx.url, v.cookie!, `/auth/me`);
    assert.equal(me.body.email, email);
    const brands = (await api(ctx.url, v.cookie!, `/brands`)).body;
    assert.equal(brands[0].settings.currency, "PHP");
    assert.equal(brands[0].settings.timezone, "Asia/Manila");
    const st = (await api(ctx.url, v.cookie!, `/plan/status`)).body;
    assert.equal(st.plan, "trial");
    assert.equal(st.trialStatus, "active");
    assert.equal(st.daysLeft, 2);
    // Com o alimentador configurado, o historico fica com ele (sem dados gerados aqui).
    const [b] = await ownerQuery(v.body.tenantId, `select sample_data, sample_seeded from brands where id = $1`, [v.body.brandId]);
    assert.deepEqual(b, { sample_data: true, sample_seeded: false });
    trialA = { tenantId: v.body.tenantId, brandId: v.body.brandId, cookie: v.cookie! };
  });

  test("rotas internas do alimentador: token obrigatorio; lista a casa com a chave de ingestao; marca seeded", async () => {
    assert.equal((await fetch(`${ctx.url}/internal/trial/brands`)).status, 401);
    assert.equal((await fetch(`${ctx.url}/internal/trial/brands`, { headers: { authorization: "Bearer errado-errado-errado" } })).status, 401);
    const r = await fetch(`${ctx.url}/internal/trial/brands`, { headers: FEED });
    assert.equal(r.status, 200);
    const { brands } = (await r.json()) as any;
    const b = brands.find((x: any) => x.brandId === trialA.brandId);
    assert.equal(b.currency, "PHP");
    assert.equal(b.seeded, false);
    assert.ok(b.ingest.publicKey.startsWith("brk_live_"));
    const ev = await sendEvents(ctx.url, b.ingest, { event_id: uid(), type: "cadastro", occurred_at: ago(5), player_id: uid("p"), name: "Exemplo" });
    assert.equal(ev.body.results[0].status, "accepted");
    // Sem X-CRM-Request (servico interno): aceito
    const s = await fetch(`${ctx.url}/internal/trial/brands/${trialA.brandId}/seeded`, { method: "POST", headers: { ...FEED, "content-type": "application/json" }, body: "{}" });
    assert.equal(s.status, 200);
    const again = (await (await fetch(`${ctx.url}/internal/trial/brands`, { headers: FEED })).json()) as any;
    assert.equal(again.brands.find((x: any) => x.brandId === trialA.brandId).seeded, true);
  });

  test("limite diario de eventos do teste gratis (200 mil/dia por tenant, UTC)", async () => {
    const { config } = await import("../src/config.js");
    assert.equal(config.trialMaxEventsPerDay, 200_000);
    const r = await fetch(`${ctx.url}/internal/trial/brands`, { headers: FEED });
    const b = ((await r.json()) as any).brands.find((x: any) => x.brandId === trialA.brandId);
    // Uso de hoje ja perto do teto: do lote de 3, so 1 entra.
    await ownerQuery(trialA.tenantId, `update tenant_event_usage set events = $1 where tenant_id = $2 and day = (now() at time zone 'utc')::date`, [config.trialMaxEventsPerDay - 1, trialA.tenantId]);
    const before = await ownerQuery(trialA.tenantId, `select events from tenant_event_usage where tenant_id = $1`, [trialA.tenantId]);
    assert.equal(before.length, 1, "o evento do teste anterior ja abriu o contador do dia");
    const p = uid("p");
    const ev = await sendEvents(ctx.url, b.ingest, { events: [0, 1, 2].map((i) => ({ event_id: uid(), type: "login", occurred_at: ago(3 - i), player_id: p })) });
    assert.deepEqual(ev.body.results.map((x: any) => x.status), ["accepted", "rejected", "rejected"]);
    assert.match(ev.body.results[1].reason, /^trial_daily_limit/);
    const [u] = await ownerQuery(trialA.tenantId, `select events from tenant_event_usage where tenant_id = $1`, [trialA.tenantId]);
    assert.equal(u.events, config.trialMaxEventsPerDay);
    // Tenant fora do teste (licenca propria / vendedor) nao tem contador.
    const vb = ctx.a.brands[0]!;
    assert.equal((await sendEvents(ctx.url, vb, { event_id: uid(), type: "login", occurred_at: ago(1), player_id: uid("v") })).body.results[0].status, "accepted");
    assert.equal((await ownerQuery(ctx.a.tenantId, `select * from tenant_event_usage`)).length, 0);
    await ownerQuery(trialA.tenantId, `update tenant_event_usage set events = 0 where tenant_id = $1`, [trialA.tenantId]);
  });

  test("limite de usuarios do teste", async () => {
    for (let i = 0; i < 2; i++) {
      const r = await api(ctx.url, trialA.cookie, `/users`, { method: "POST", body: JSON.stringify({ name: `U${i}`, email: `u${i}@luckystar.example`, role: "agent", brandIds: "all" }) });
      assert.equal(r.status, 201);
    }
    const r = await api(ctx.url, trialA.cookie, `/users`, { method: "POST", body: JSON.stringify({ name: "U9", email: "u9@luckystar.example", role: "agent", brandIds: "all" }) });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, "plan_user_limit");
  });

  test("teto diario de testes novos na instancia", async () => {
    const email = "b@segundo.example";
    await post(`/trial/signup`, form(email, { country: "BR", locale: "pt-BR", company: "Segunda" }));
    assert.equal((await post(`/trial/verify`, { email, code: code(email) })).status, 201);
    const r = await post(`/trial/signup`, form("c@terceiro.example", { company: "Terceira" }));
    assert.equal(r.status, 429);
    assert.equal(r.body.error.code, "signup_daily_limit");
    // libera o teto para os proximos testes
    await ownerQuery(trialA.tenantId, `update signups set verified_at = verified_at - interval '2 days'`);
  });

  test("janitor: lembretes a 24 h e 3 h do fim uma vez cada, expira (chaves e regua param), +7 dias reativa", async () => {
    const { TrialService } = await import("../src/license/trial.service.js");
    const trial = ctx.app.get(TrialService);
    const key = (await (await fetch(`${ctx.url}/internal/trial/brands`, { headers: FEED })).json() as any).brands.find((x: any) => x.brandId === trialA.brandId).ingest;
    const setEnd = (sqlInterval: string) => ownerQuery(trialA.tenantId, `update tenants set trial_ends_at = now() + interval '${sqlInterval}', purge_after = now() + interval '${sqlInterval}' + interval '7 days' where id = $1`, [trialA.tenantId]);
    const email = "maria@luckystar.example";

    await setEnd("36 hours");
    assert.equal((await trial.runJanitor()).reminders5, 0, "fora da janela de 24 h");
    await setEnd("24 hours");
    assert.equal((await trial.runJanitor()).reminders5, 1);
    assert.match(lastMail(email)!.subject, /24 hours/);
    assert.equal((await trial.runJanitor()).reminders5, 0, "idempotente");
    await setEnd("4 hours");
    assert.equal((await trial.runJanitor()).reminders6, 0, "fora da janela de 3 h");
    await setEnd("3 hours");
    assert.equal((await trial.runJanitor()).reminders6, 1);
    assert.match(lastMail(email)!.subject, /3 hours/);
    assert.equal((await trial.runJanitor()).reminders6, 0);

    await setEnd("-1 hour");
    const s = await trial.runJanitor();
    assert.equal(s.expired, 1);
    assert.match(lastMail(email)!.subject, /ended/);
    assert.equal((await trial.runJanitor()).expired, 0);
    assert.equal((await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: uid("p") })).status, 401);
    const [b] = await ownerQuery(trialA.tenantId, `select settings->'automation'->>'paused' as paused from brands where id = $1`, [trialA.brandId]);
    assert.equal(b.paused, "true");
    assert.equal((await api(ctx.url, trialA.cookie, `/plan/status`)).body.trialStatus, "expired");
    // Fora da lista do alimentador
    const feed = (await (await fetch(`${ctx.url}/internal/trial/brands`, { headers: FEED })).json()) as any;
    assert.ok(!feed.brands.some((x: any) => x.brandId === trialA.brandId));

    // F3-1: sem TRIAL_VENDOR_TENANT_ID o painel fica DESLIGADO para todos (falha fechada).
    const { config } = await import("../src/config.js");
    config.trialVendorTenantId = "";
    const off = await api(ctx.url, vendor, `/vendor/trials`);
    assert.equal(off.status, 404);
    assert.equal(off.body.error.code, "vendor_panel_disabled");
    assert.equal((await api(ctx.url, vendor, `/vendor/trials/leads.csv`)).status, 404);
    // Tenant licenciado comum (Tenant B) nao e o vendedor: 403 em todas as rotas do painel.
    config.trialVendorTenantId = ctx.a.tenantId;
    const ob = ctx.b.users.find((u) => u.role === "owner")!;
    const other = await login(ctx.url, ob.email, ob.password);
    assert.equal((await api(ctx.url, other, `/vendor/trials`)).status, 403);
    assert.equal((await api(ctx.url, other, `/vendor/trials/leads.csv`)).status, 403);
    assert.equal((await api(ctx.url, other, `/vendor/trials/${trialA.tenantId}/extend`, { method: "POST", body: JSON.stringify({ days: 60 }) })).status, 403);
    assert.equal((await api(ctx.url, other, `/vendor/trials/${trialA.tenantId}`, { method: "DELETE" })).status, 403);
    // Vendedor: so o dono do tenant configurado
    assert.equal((await api(ctx.url, trialA.cookie, `/vendor/trials`)).status, 403);
    const list = (await api(ctx.url, vendor, `/vendor/trials`)).body;
    const row = list.find((x: any) => x.tenantId === trialA.tenantId);
    assert.equal(row.status, "expired");
    assert.equal(row.email, email);
    assert.equal(row.realBrandConnected, false);
    const ext = await api(ctx.url, vendor, `/vendor/trials/${trialA.tenantId}/extend`, { method: "POST", body: JSON.stringify({ days: 7 }) });
    assert.equal(ext.status, 200);
    assert.equal((await api(ctx.url, trialA.cookie, `/plan/status`)).body.trialStatus, "active");
    assert.equal((await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: uid("p") })).status, 202);
    const [b2] = await ownerQuery(trialA.tenantId, `select settings->'automation'->>'paused' as paused from brands where id = $1`, [trialA.brandId]);
    assert.equal(b2.paused, "false");
  });

  test("apagar agora + leads CSV + 1 teste por e-mail (mesmo depois de apagado)", async () => {
    assert.equal((await api(ctx.url, vendor, `/vendor/trials/${trialA.tenantId}`, { method: "DELETE" })).status, 204);
    const [n] = await ownerQuery(trialA.tenantId, `select count(*)::int as n from tenants where id = $1`, [trialA.tenantId]);
    assert.equal(n.n, 0);
    const csv = await api(ctx.url, vendor, `/vendor/trials/leads.csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.body, /maria@luckystar\.example/);
    assert.match(csv.body, /Lucky Star PH/);
    const email = "maria@luckystar.example";
    const before = Mail.outbox.length;
    const r = await post(`/trial/signup`, form(email));
    assert.equal(r.status, 202, "mesma resposta (sem enumeracao)");
    assert.equal(Mail.outbox.length, before + 1);
    assert.ok(!/\d{6}/.test(lastMail(email)!.text));
    assert.match(lastMail(email)!.text, /already used/);
  });

  test("exclusao automatica pelo janitor apos a carencia", async () => {
    const email = "d@quarto.example";
    await post(`/trial/signup`, form(email, { company: "Quarta" }));
    const v = await post(`/trial/verify`, { email, code: code(email) });
    assert.equal(v.status, 201);
    await ownerQuery(v.body.tenantId, `update tenants set trial_ends_at = now() - interval '8 days', purge_after = now() - interval '1 hour' where id = $1`, [v.body.tenantId]);
    const { TrialService } = await import("../src/license/trial.service.js");
    const s = await ctx.app.get(TrialService).runJanitor();
    assert.ok(s.purged >= 1);
    const [lead] = await ownerQuery(v.body.tenantId, `select purged_at from signups where tenant_id = $1`, [v.body.tenantId]);
    assert.ok(lead.purged_at);
  });
});
