import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, api, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";

test("fila VIP: prazos por nível, situação e espera, atendimento humano e isolamento", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const brand = ctx.a.brands[0]!;
  const playerA = uid("vip-open");
  const playerB = uid("vip-risk");
  for (const playerId of [playerA, playerB]) await sendEvents(ctx.url, brand, { event_id: uid(), player_id: playerId, occurred_at: ago(60), type: "cadastro", marketing_consent: { whatsapp: true } });
  const [a] = await ownerQuery(ctx.a.tenantId, `select id, external_id from players where external_id = $1`, [playerA]);
  const [b] = await ownerQuery(ctx.a.tenantId, `select id, external_id from players where external_id = $1`, [playerB]);
  await ownerQuery(ctx.a.tenantId, `update players set value_tier='ouro', revenue_at_risk_base=900000 where id=$1`, [a.id]);
  await ownerQuery(ctx.a.tenantId, `update players set value_tier='diamante', self_excluded=true, rg_level=3, revenue_at_risk_base=0 where id=$1`, [b.id]);
  await sendEvents(ctx.url, brand, { event_id: uid(), player_id: playerA, occurred_at: ago(90), type: "deposito_iniciado", transaction_id: "vip-deposit", amount: "10", currency: brand.currency });

  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const settings = await api(ctx.url, cookie, `/money/vip-service-queue/${brand.id}/settings`);
  assert.deepEqual(settings.body, { ouro: 1, diamante: 1 });
  const updateSla = await api(ctx.url, cookie, `/money/vip-service-queue/${brand.id}/settings`, { method: "PATCH", body: JSON.stringify({ ouro: 2, diamante: 3 }) });
  assert.equal(updateSla.status, 200, JSON.stringify(updateSla.body));

  const ticket = await api(ctx.url, cookie, "/money/vip-service-queue", { method: "POST", body: JSON.stringify({ brandId: brand.id, playerId: a.id, title: "Dúvida sobre pagamento" }) });
  assert.equal(ticket.status, 201, JSON.stringify(ticket.body));
  const riskTicket = await api(ctx.url, cookie, "/money/vip-service-queue", { method: "POST", body: JSON.stringify({ brandId: brand.id, playerId: b.id, title: "Pedido de suporte" }) });
  assert.equal(riskTicket.status, 201, JSON.stringify(riskTicket.body));
  const list = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${brand.id}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.items.length, 3); // 2 tickets + pendência de depósito
  assert.equal(list.body.items[0].playerId, b.id, "situação de autoexclusão vem antes; valor de perda não é consultado");
  const payment = list.body.items.find((x: any) => x.kind === "payment");
  assert.ok(payment);
  assert.equal(Math.round((new Date(payment.dueAt).getTime() - new Date(payment.createdAt).getTime()) / 3_600_000), 2);
  assert.equal(payment.whatsappConsent, true);
  assert.equal(payment.offerBlockedByResponsibleGaming, false);
  const risk = list.body.items.find((x: any) => x.playerId === b.id);
  assert.equal(risk.offerBlockedByResponsibleGaming, true);
  assert.equal(Math.round((new Date(risk.dueAt).getTime() - new Date(risk.createdAt).getTime()) / 3_600_000), 3);
  const foreign = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${ctx.b.brands[0]!.id}`);
  assert.equal(foreign.status, 200);
  assert.deepEqual(foreign.body.items, []);

  const item = list.body.items.find((x: any) => x.id === ticket.body.id);
  const resolve = await api(ctx.url, cookie, `/money/vip-service-queue/${item.id}`, { method: "PATCH", body: JSON.stringify({ status: "resolved", resolution: "Orientação registrada" }) });
  assert.equal(resolve.status, 200, JSON.stringify(resolve.body));
  const open = await api(ctx.url, cookie, `/money/vip-service-queue?brandId=${brand.id}`);
  assert.equal(open.body.items.some((x: any) => x.id === item.id), false);
});
