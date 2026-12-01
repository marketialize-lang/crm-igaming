/** T36: agentes treinados, base de conhecimento revisável e regras isoladas por casa. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let ownerA: string;
let ownerB: string;

before(async () => {
  ctx = await setup();
  const a = ctx.a.users.find((u) => u.role === "owner")!;
  const b = ctx.b.users.find((u) => u.role === "owner")!;
  ownerA = await login(ctx.url, a.email, a.password);
  ownerB = await login(ctx.url, b.email, b.password);
});
after(() => ctx.close());

describe("agentes de fábrica", () => {
  test("cria os 9 agentes e os artigos nas quatro línguas", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerA, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.created.length, 9);
    assert.equal(r.body.knowledgeTemplates, 60);
    const list = (await api(ctx.url, ownerA, "/ai/agents")).body as any[];
    const mine = list.filter((x) => x.brandIds.includes(brandId));
    assert.equal(mine.length, 9);
    assert.ok(mine.every((x) => x.autonomy === "aprovar" && x.enabled));
    assert.ok(mine.some((x) => x.name === "Suporte"), "nome no idioma da casa");
    const kb = await ownerQuery(ctx.a.tenantId, "select language, approved from ai_knowledge_entries where brand_id = $1", [brandId]);
    assert.equal(kb.length, 60);
    assert.equal(kb.filter((k) => !k.approved).length, 60, "respostas e guias entram para revisão");
    assert.equal(kb.filter((k) => k.approved).length, 0);
    assert.deepEqual([...new Set(kb.map((k) => k.language))].sort(), ["en", "es", "pt-BR", "zh-CN"]);
  });

  test("rodar de novo não duplica nada", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerA, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.created.length, 0);
    assert.equal(r.body.knowledgeTemplates, 0);
    const kb = await ownerQuery(ctx.a.tenantId, "select count(*)::int as n from ai_knowledge_entries where brand_id = $1", [brandId]);
    assert.equal(kb[0].n, 60);
  });

  test("outro cliente não instala nem enxerga agentes de uma casa que não é dele", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerB, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 404);
    const list = (await api(ctx.url, ownerB, "/ai/agents")).body as any[];
    assert.ok(!list.some((x) => x.brandIds.includes(brandId)));
  });

  test("regras da casa ficam isoladas por tenant", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const saved = await api(ctx.url, ownerA, "/ai/agents/house-rules", { method: "PUT", body: JSON.stringify({ brandId, tone: "calmo", brandName: "Casa Exemplo", supportHours: "09:00-18:00", withdrawalPolicy: "Prazo conforme método cadastrado", bonusPolicy: "Consulte os termos da promoção" }) });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const read = await api(ctx.url, ownerA, `/ai/agents/house-rules?brandId=${brandId}`);
    assert.equal(read.body.brandName, "Casa Exemplo");
    const forbidden = await api(ctx.url, ownerB, `/ai/agents/house-rules?brandId=${brandId}`);
    assert.equal(forbidden.status, 404);
  });

  test("manuais têm seis exemplos por idioma e avaliação usa provedor simulado", async () => {
    const guides = await api(ctx.url, ownerA, "/ai/agents/guides");
    assert.equal(guides.status, 200);
    assert.equal(Object.keys(guides.body.manuals).length, 9);
    for (const examples of Object.values(guides.body.examples) as any[]) for (const lang of ["pt-BR", "en", "zh-CN", "es"]) assert.equal(examples[lang].length, 6);
    const health = await api(ctx.url, ownerA, "/ai/agents/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.provider, "simulated");
    assert.ok(health.body.agents.every((agent: any) => agent.approved && agent.total === 6 && agent.guardCasesPassed === 6 && agent.guardCasesTotal === 6));
  });
});
