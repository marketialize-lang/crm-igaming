/** Agentes de fábrica: cria os 8 agentes da casa + respostas-modelo do Suporte (não aprovadas), sem duplicar e sem vazar entre clientes. */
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
  test("cria os 8 agentes em 'aprovar' e as respostas-modelo não aprovadas, nos 4 idiomas", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerA, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.created.length, 8);
    assert.equal(r.body.knowledgeTemplates, 24);
    const list = (await api(ctx.url, ownerA, "/ai/agents")).body as any[];
    const mine = list.filter((x) => x.brandIds.includes(brandId));
    assert.equal(mine.length, 8);
    assert.ok(mine.every((x) => x.autonomy === "aprovar" && x.enabled));
    assert.ok(mine.some((x) => x.name === "Suporte"), "nome no idioma da casa");
    const kb = await ownerQuery(ctx.a.tenantId, "select language, approved from ai_knowledge_entries where brand_id = $1", [brandId]);
    assert.equal(kb.length, 24);
    assert.ok(kb.every((k) => k.approved === false), "modelo entra sem aprovação");
    assert.deepEqual([...new Set(kb.map((k) => k.language))].sort(), ["en", "es", "pt-BR", "zh-CN"]);
  });

  test("rodar de novo não duplica nada", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerA, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 201);
    assert.equal(r.body.created.length, 0);
    assert.equal(r.body.knowledgeTemplates, 0);
    const kb = await ownerQuery(ctx.a.tenantId, "select count(*)::int as n from ai_knowledge_entries where brand_id = $1", [brandId]);
    assert.equal(kb[0].n, 24);
  });

  test("outro cliente não instala nem enxerga agentes de uma casa que não é dele", async () => {
    const brandId = ctx.a.brands[0]!.id;
    const r = await api(ctx.url, ownerB, "/ai/agents/factory", { method: "POST", body: JSON.stringify({ brandId }) });
    assert.equal(r.status, 404);
    const list = (await api(ctx.url, ownerB, "/ai/agents")).body as any[];
    assert.ok(!list.some((x) => x.brandIds.includes(brandId)));
  });
});
