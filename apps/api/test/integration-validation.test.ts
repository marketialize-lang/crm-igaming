import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, api, login, sendEvents, setup, uid } from "./helpers.js";

test("validar integração: agrega qualidade, atrasos e duplicidades sem cruzar tenants", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const brand = ctx.a.brands[0]!;
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const player = "private-player-validation";
  await sendEvents(ctx.url, brand, { event_id: uid(), player_id: player, occurred_at: ago(20), type: "cadastro", utm_source: "affiliate" });
  for (const amount of ["100.00", "25.00"]) {
    await sendEvents(ctx.url, brand, {
      event_id: uid(), player_id: player, occurred_at: ago(180), type: "deposito",
      transaction_id: "duplicate-transaction-private", amount, currency: "EUR",
    });
  }

  const response = await api(ctx.url, cookie, `/brands/${brand.id}/integration-validation`, { method: "POST" });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.windowDays, 30);
  assert.ok(response.body.score < 100);
  assert.deepEqual(response.body.missingRequiredEvents, []);
  assert.ok(response.body.missingRecommendedEvents.includes("saque_solicitado"));
  assert.equal(response.body.duplicates.transactions, 1);
  assert.equal(response.body.delayedEvents, 2);
  assert.equal(response.body.currencyIssues.mismatched, 2);
  assert.doesNotMatch(JSON.stringify(response.body), /private-player-validation|duplicate-transaction-private/);
  assert.equal((await api(ctx.url, cookie, `/brands/${ctx.b.brands[0]!.id}/integration-validation`, { method: "POST" })).status, 404);
});
