import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, api, login, sendEvents, setup, uid } from "./helpers.js";

test("fila de exceções: SLA, resolução humana e isolamento entre tenants", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const home = ctx.a.brands[0]!;
  const foreign = ctx.b.brands[0]!;
  // Use a fixed player id across each transaction's lifecycle.
  const p1 = uid("deposit"), p2 = uid("withdraw"), p3 = uid("chargeback");
  for (const [brand, player] of [[home, p1], [foreign, uid("other-deposit")]] as const) {
    await sendEvents(ctx.url, brand, { event_id: uid(), player_id: player, occurred_at: ago(40), type: "cadastro", utm_source: "affiliate" });
    await sendEvents(ctx.url, brand, { event_id: uid(), player_id: player, occurred_at: ago(30), type: "deposito_iniciado", transaction_id: uid("pending"), amount: "50", currency: brand.currency, gateway: "gw-test", method: "pix" });
  }
  await sendEvents(ctx.url, home, { event_id: uid(), player_id: p2, occurred_at: ago(40), type: "cadastro" });
  await sendEvents(ctx.url, home, { event_id: uid(), player_id: p2, occurred_at: ago(120), type: "saque_solicitado", transaction_id: "withdraw-old", amount: "20", currency: home.currency, gateway: "gw-test" });
  await sendEvents(ctx.url, home, { event_id: uid(), player_id: p3, occurred_at: ago(40), type: "cadastro" });
  await sendEvents(ctx.url, home, { event_id: uid(), player_id: p3, occurred_at: ago(30), type: "chargeback", transaction_id: "chargeback-1", amount: "10", currency: home.currency });

  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const initial = await api(ctx.url, cookie, `/money/payment-exceptions?brandId=${home.id}`);
  assert.equal(initial.status, 200, JSON.stringify(initial.body));
  assert.equal(initial.body.items.length, 2, JSON.stringify(initial.body.items)); // pending deposit + chargeback; 24h SLA hides the new withdrawal.
  assert.deepEqual(new Set(initial.body.items.map((x: { kind: string }) => x.kind)), new Set(["deposit_pending", "chargeback"]));

  const sla = await api(ctx.url, cookie, `/money/payment-exceptions/${home.id}/settings`, { method: "PUT", body: JSON.stringify({ withdrawalHours: 1 }) });
  assert.equal(sla.status, 200, JSON.stringify(sla.body));
  const afterSla = await api(ctx.url, cookie, `/money/payment-exceptions?brandId=${home.id}`);
  assert.equal(afterSla.body.items.length, 3);
  const withdrawal = afterSla.body.items.find((x: { kind: string }) => x.kind === "withdrawal_delayed");
  const filtered = await api(ctx.url, cookie, `/money/payment-exceptions?brandId=${home.id}&gateway=gw-test`);
  assert.ok(filtered.body.items.length >= 1);
  assert.ok(filtered.body.items.every((x: { gateway: string }) => x.gateway === "gw-test"));
  const resolved = await api(ctx.url, cookie, `/money/payment-exceptions/${home.id}/withdrawal_delayed/${withdrawal.transactionId}`, { method: "PATCH", body: JSON.stringify({ status: "resolved", resolution: "Conferido no gateway" }) });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  const open = await api(ctx.url, cookie, `/money/payment-exceptions?brandId=${home.id}`);
  assert.equal(open.body.items.some((x: { transactionId: string }) => x.transactionId === withdrawal.transactionId), false);
  const foreignRows = await api(ctx.url, cookie, `/money/payment-exceptions?brandId=${foreign.id}`);
  assert.equal(foreignRows.status, 200, JSON.stringify(foreignRows.body));
  assert.deepEqual(foreignRows.body.items, []);
});
