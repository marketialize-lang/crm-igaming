import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, ownerQuery, sendEvents, setup } from "./helpers.js";

test("importação CSV grava pelo pipeline de eventos v1, é idempotente e tenant-scoped", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const brandId = ctx.a.brands[0]!.id;
  const csv = "player_id,name,currency,occurred_at\nspreadsheet-player-1,Teste importação,BRL,2026-12-01T12:00:00Z\n";
  const contentBase64 = Buffer.from(csv).toString("base64");
  const upload = { reportType: "players", filename: "jogadores.csv", contentBase64 };
  const suggested = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/suggest`, { method: "POST", body: JSON.stringify(upload) });
  assert.equal(suggested.status, 201, JSON.stringify(suggested.body));
  assert.equal(suggested.body.aiUsed, false);
  assert.equal(suggested.body.rules.find((r: any) => r.to === "player_id")?.from, "player_id");
  const saved = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/mapping`, { method: "POST", body: JSON.stringify({ reportType: "players", rules: suggested.body.rules, sourceHeaders: suggested.body.headers }) });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const result = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/import`, { method: "POST", body: JSON.stringify({ ...upload, confirm: true }) });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.accepted, 1);
  assert.equal(result.body.rejected, 0);
  const duplicate = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/import`, { method: "POST", body: JSON.stringify({ ...upload, confirm: true }) });
  assert.equal(duplicate.status, 201, JSON.stringify(duplicate.body));
  assert.equal(duplicate.body.duplicate, 1);
  const raw = await ownerQuery(ctx.a.tenantId, "select type,status from events_raw where brand_id=$1 and player_ext_id=$2", [brandId, "spreadsheet-player-1"]);
  assert.deepEqual(raw, [{ type: "cadastro", status: "processed" }]);
  const hidden = await api(ctx.url, cookie, `/brands/${ctx.b.brands[0]!.id}/spreadsheets/mappings`);
  assert.equal(hidden.status, 404);
});

test("fonte planilha pula transaction_id que já chegou pelo webhook v1", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const brand = ctx.a.brands[0]!;
  const externalId = `shared-tx-${Date.now()}`;
  const webhook = await sendEvents(ctx.url, brand, {
    event_id: `webhook-${externalId}`,
    type: "deposito",
    occurred_at: "2026-12-02T12:00:00.000Z",
    player_id: "shared-player-1",
    transaction_id: externalId,
    amount: "25.00",
    currency: "BRL",
  });
  assert.equal(webhook.status, 202);
  assert.equal(webhook.body.results[0].status, "accepted");

  const csv = `player_id,transaction_id,amount,currency,occurred_at,status\nshared-player-1,${externalId},25.00,BRL,2026-12-02T12:00:00.000Z,success\n`;
  const upload = { reportType: "deposits", filename: "deposits.csv", contentBase64: Buffer.from(csv).toString("base64") };
  const suggested = await api(ctx.url, cookie, `/brands/${brand.id}/spreadsheets/suggest`, { method: "POST", body: JSON.stringify(upload) });
  assert.equal(suggested.status, 201, JSON.stringify(suggested.body));
  const result = await api(ctx.url, cookie, `/brands/${brand.id}/spreadsheets/import`, { method: "POST", body: JSON.stringify({ ...upload, rules: suggested.body.rules, confirm: true }) });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  assert.equal(result.body.accepted, 0);
  assert.equal(result.body.duplicate, 1);
  const raw = await ownerQuery(ctx.a.tenantId, "select count(*)::int as n from events_raw where brand_id=$1 and payload->>'transaction_id'=$2 and status <> 'rejected'", [brand.id, externalId]);
  assert.equal(raw[0].n, 1);
});
