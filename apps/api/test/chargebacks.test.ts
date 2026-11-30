import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, api, daysAgo, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";

test("chargebacks por casa, meio e origem, com recorrência e acesso restrito", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const [first, second] = ctx.a.brands;
  const [external] = ctx.b.brands;
  const player = uid("player");
  for (const brand of [first!, second!, external!]) {
    const send = async (event: Record<string, unknown>) => {
      const r = await sendEvents(ctx.url, brand, { event_id: uid(), player_id: player, occurred_at: ago(60), ...event });
      assert.ok(r.status === 200 || r.status === 202, JSON.stringify(r.body));
    };
    const transactionId = uid("tx");
    await send({ type: "cadastro", utm_source: "campaign", occurred_at: daysAgo(45) });
    await send({ type: "deposito", transaction_id: transactionId, amount: "100.00", currency: brand.currency, method: "card", gateway: "gateway-a" });
    await send({ type: "chargeback", transaction_id: transactionId, amount: "25.00", currency: brand.currency, reason: "duplicate", occurred_at: ago(30) });
    if (brand === first) {
      await send({ type: "chargeback", transaction_id: uid("old"), amount: "10.00", currency: brand.currency, occurred_at: daysAgo(40) });
    }
  }

  const agent = ctx.a.users.find((u) => u.role === "agent")!;
  await ownerQuery(ctx.a.tenantId, "update users set role = 'manager', brand_ids = array[$1::uuid] where email = $2", [first!.id, agent.email]);
  const managerCookie = await login(ctx.url, agent.email, agent.password);
  const report = await api(ctx.url, managerCookie, "/money/chargebacks?days=30");
  assert.equal(report.status, 200, JSON.stringify(report.body));
  assert.deepEqual(report.body.brands.map((b: { id: string }) => b.id), [first!.id]);
  assert.deepEqual(report.body.brands[0].byPayment, [
    { method: "card", gateway: "gateway-a", chargebacks: 1, deposits: 1, rate: 1 },
  ]);
  assert.deepEqual(report.body.brands[0].bySource, [{ source: "ad", chargebacks: 1, deposits: 1, rate: 1 }]);
  assert.equal(report.body.recent.length, 1);
  assert.equal(report.body.recent[0].brandId, first!.id);
  assert.equal(Number(report.body.recent[0].amount), 25);
  assert.equal(report.body.recent[0].reason, "duplicate");
  assert.equal(report.body.recent[0].repeated, true);
  assert.equal((await api(ctx.url, managerCookie, `/money/chargebacks?brandId=${second!.id}`)).status, 403);

  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const ownerCookie = await login(ctx.url, owner.email, owner.password);
  const all = await api(ctx.url, ownerCookie, "/money/chargebacks");
  assert.equal(all.status, 200);
  assert.deepEqual(new Set(all.body.brands.map((b: { id: string }) => b.id)), new Set(ctx.a.brands.map((b) => b.id)));
  assert.equal(all.body.recent.length, 2);
  assert.equal((await api(ctx.url, ownerCookie, `/money/chargebacks?brandId=${external!.id}`)).status, 403);

  await ownerQuery(ctx.a.tenantId, "update users set role = 'agent' where email = $1", [agent.email]);
  const agentCookie = await login(ctx.url, agent.email, agent.password);
  assert.equal((await api(ctx.url, agentCookie, "/money/chargebacks")).status, 403);
});
