/** Assistente de primeira configuracao: progresso por tenant, empresa, conexao ao vivo, permissoes e versao. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, uid, ago, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
before(async () => { ctx = await setup(); });
after(async () => ctx?.close());

const j = (b: unknown) => JSON.stringify(b);

describe("onboarding", () => {
  test("GET inicial, PUT de etapas, pular so opcionais, empresa e conclusao", async () => {
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const g = await api(ctx.url, c, "/onboarding");
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.equal(g.body.completed, false);
    assert.equal(g.body.progress.total, 10);
    assert.equal(g.body.steps.connection, undefined);

    const p1 = await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ steps: { language: "done" }, current: "company" }) });
    assert.equal(p1.status, 200, JSON.stringify(p1.body));
    assert.equal(p1.body.steps.language, "done");
    assert.equal(p1.body.current, "company");

    // etapa obrigatoria nao pode ser pulada; opcional pode
    assert.equal((await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ steps: { language: "skipped" } }) })).status, 403);
    const sk = await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ steps: { whatsapp: "skipped", channels: "skipped" } }) });
    assert.equal(sk.body.steps.whatsapp, "skipped");

    // empresa: grava nome e moeda base do tenant e marca a etapa
    const co = await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ company: { name: "Casa Dourada Ltda", baseCurrency: "BRL" } }) });
    assert.equal(co.status, 200, JSON.stringify(co.body));
    assert.equal(co.body.company.name, "Casa Dourada Ltda");
    assert.equal(co.body.company.baseCurrency, "BRL");
    assert.equal(co.body.steps.company, "done");
    assert.equal((await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ company: { name: "x", baseCurrency: "br" } }) })).status, 400);

    // persiste: nova sessao ve o mesmo progresso; "pending" desmarca
    const c2 = await login(ctx.url, owner.email, owner.password);
    const again = await api(ctx.url, c2, "/onboarding");
    assert.equal(again.body.steps.language, "done");
    assert.equal(again.body.steps.whatsapp, "skipped");
    const un = await api(ctx.url, c2, "/onboarding", { method: "PUT", body: j({ steps: { whatsapp: "pending" } }) });
    assert.equal(un.body.steps.whatsapp, undefined);

    const done = await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ complete: true }) });
    assert.equal(done.body.completed, true);
    assert.ok(done.body.completedAt);
    const reopen = await api(ctx.url, c, "/onboarding", { method: "PUT", body: j({ complete: false }) });
    assert.equal(reopen.body.completed, false);
    // a configuracao de seguranca (tenants.settings) nao e perdida ao gravar o onboarding
    const s = await api(ctx.url, c, "/tenant/settings");
    assert.equal(s.status, 200);
    assert.equal(s.body.messaging.dailyLimitPerPerson, 2);
  });

  test("casa de demonstracao tambem conclui a etapa de primeira casa", async () => {
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const created = await api(ctx.url, c, "/brands", { method: "POST", body: j({ name: "Casa Demo Onboarding" }) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.isDemo, true);

    const state = await api(ctx.url, c, "/onboarding");
    assert.equal(state.status, 200, JSON.stringify(state.body));
    assert.equal(state.body.facts.brands, 4, "casas demo devem contar como casa criada no assistente");
    assert.equal(state.body.steps.brand, "done");
  });

  test("isolamento por tenant e permissao (so dono/admin)", async () => {
    const ob = ctx.b.users.find((u) => u.role === "owner")!;
    const cb = await login(ctx.url, ob.email, ob.password);
    const g = await api(ctx.url, cb, "/onboarding");
    assert.equal(g.body.steps.language, undefined, "progresso do tenant A nao vaza para o B");
    assert.notEqual(g.body.company.name, "Casa Dourada Ltda");
    const viewer = ctx.a.users.find((u) => u.role === "viewer" || u.role === "agent" || u.role === "manager");
    if (viewer) {
      const cv = await login(ctx.url, viewer.email, viewer.password);
      assert.equal((await api(ctx.url, cv, "/onboarding")).status, 403);
      assert.equal((await api(ctx.url, cv, "/onboarding", { method: "PUT", body: j({ complete: true }) })).status, 403);
    }
  });

  test("teste de conexao: o primeiro evento recebido marca a etapa 'connection'", async () => {
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const before = await api(ctx.url, c, "/onboarding");
    assert.equal(before.body.facts.eventsReceived, 0);
    assert.equal(before.body.steps.connection, undefined);
    const key = ctx.a.brands[0]!;
    const r = await sendEvents(ctx.url, key, { events: [{ event_id: uid(), type: "cadastro", occurred_at: ago(5), player_id: uid("u"), name: "Teste", country: "BR" }] });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const after = await api(ctx.url, c, "/onboarding");
    assert.equal(after.body.facts.eventsReceived, 1);
    assert.ok(after.body.facts.firstEventAt);
    assert.equal(after.body.steps.connection, "done");
    assert.equal(after.body.facts.apiKeys >= 1, true);
    // outro tenant continua sem eventos
    const ob = ctx.b.users.find((u) => u.role === "owner")!;
    const cb = await login(ctx.url, ob.email, ob.password);
    assert.equal((await api(ctx.url, cb, "/onboarding")).body.facts.eventsReceived, 0);
  });

  test("versao instalada aparece em /plan/status e /health", async () => {
    const owner = ctx.a.users.find((u) => u.role === "owner")!;
    const c = await login(ctx.url, owner.email, owner.password);
    const st = await api(ctx.url, c, "/plan/status");
    assert.match(st.body.version, /^\d+\.\d+\.\d+/);
    const h = await api(ctx.url, "", "/health");
    assert.equal(h.body.version, st.body.version);
  });
});
