/** T18 · Supervisor de agentes: visão por agente com escopo, pausa geral auditada que bloqueia chamadas de agentes. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { AiService } from "../src/ai/ai.service.js";

let ctx: TestCtx;
let ownerA: string;
let ownerB: string;

before(async () => {
  ctx = await setup();
  const a = ctx.a.users.find((u) => u.role === "owner")!;
  const b = ctx.b.users.find((u) => u.role === "owner")!;
  ownerA = await login(ctx.url, a.email, a.password);
  ownerB = await login(ctx.url, b.email, b.password);
  const r = await api(ctx.url, ownerA, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId: ctx.a.brands[0]!.id }) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
});
after(() => ctx.close());

describe("supervisor de agentes", () => {
  test("lista os agentes da casa com consumo e não mostra agentes de outro cliente", async () => {
    const a = (await api(ctx.url, ownerA, "/ai/supervisor")).body;
    assert.equal(a.paused, false);
    assert.equal(a.agents.length, 8);
    assert.ok(a.agents.every((x: any) => x.dayTokens === 0 && x.calls === 0 && x.lastActivityAt === null));
    const b = (await api(ctx.url, ownerB, "/ai/supervisor")).body;
    assert.equal(b.agents.length, 0);
  });

  test("pausa geral é auditada, bloqueia chamadas de agentes e pode ser desfeita", async () => {
    const p = await api(ctx.url, ownerA, "/ai/supervisor/pause", { method: "PUT", body: JSON.stringify({ paused: true }) });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal((await api(ctx.url, ownerA, "/ai/supervisor")).body.paused, true);
    // IA "configurada" para chegar até a checagem da pausa (nenhum provedor é chamado: a pausa bloqueia antes).
    await ownerQuery(ctx.a.tenantId, "update ai_settings set api_key_enc = 'x', model = 'm', enabled = true");
    const agent = (await api(ctx.url, ownerA, "/ai/supervisor")).body.agents[0];
    const user = { id: ctx.a.users[0]!.email, tenantId: ctx.a.tenantId, brandIds: "all", role: "owner", permissions: [] } as any;
    const ai = ctx.app.get(AiService);
    await assert.rejects(
      ai.complete({ user, brandId: ctx.a.brands[0]!.id, agentId: agent.id, agentVersion: agent.version, fn: "test" } as any, "s", "u", 10, async () => { throw new Error("provedor não deveria ser chamado"); }),
      (e: any) => e?.getStatus?.() === 423 || /pausad/.test(String(e?.message)),
    );
    const audit = await ownerQuery(ctx.a.tenantId, "select action from audit_log where action like 'ai.agents_%'");
    assert.ok(audit.some((r: any) => r.action === "ai.agents_paused"));
    const r = await api(ctx.url, ownerA, "/ai/supervisor/pause", { method: "PUT", body: JSON.stringify({ paused: false }) });
    assert.equal(r.status, 200);
    assert.equal((await api(ctx.url, ownerA, "/ai/supervisor")).body.paused, false);
  });

  test("outro cliente não pausa os agentes do primeiro", async () => {
    await api(ctx.url, ownerB, "/ai/supervisor/pause", { method: "PUT", body: JSON.stringify({ paused: true }) });
    assert.equal((await api(ctx.url, ownerA, "/ai/supervisor")).body.paused, false);
  });
});
