import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, ownerQuery, setup } from "./helpers.js";

test("pixel guarda visita e depósito sem confirmação; fonte confiável confirma e usa o mesmo evento v1", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  // Import only after helpers set test DB/inline queue env; this module also imports config.
  const { hashExternalKey } = await import("../src/integrations/external-event-keys.service.js");
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const brandId = ctx.a.brands[0]!.id;
  const config = await api(ctx.url, cookie, `/brands/${brandId}/caiyuan-pixel`, { method: "PUT", body: JSON.stringify({ origins: ["https://casino.example"], recordingMinutes: 15 }) });
  assert.equal(config.status, 200, JSON.stringify(config.body));
  assert.match(config.body.snippet, /data-key=/);
  const key = config.body.publicKey as string;

  const send = (body: Record<string, unknown>, origin = "https://casino.example") => fetch(`${ctx.url}/public/pixel/event`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ key, eventId: `pixel-event-${Date.now()}-${Math.random()}`, path: "/join", ...body }) });
  assert.equal((await send({ action: "page_view" }, "https://evil.example")).status, 403);
  assert.equal((await send({ action: "page_view" })).status, 200);
  assert.equal((await send({ action: "record_hint", selectorHint: { tag: "form", marker: "signup", fieldNames: ["username", "password", "邮箱", "account"] } })).status, 200);
  const hint = await ownerQuery(ctx.a.tenantId, "select selector_hint->'fieldNames' as fields from pixel_visits where brand_id=$1 and action='record_hint'", [brandId]);
  assert.deepEqual(hint[0]?.fields, ["username", "account"]);
  const transactionId = `pixel-deposit-${Date.now()}`;
  const pending = await send({ action: "deposit", transactionId, amount: "25.00", currency: "BRL" });
  assert.equal(pending.status, 200);
  assert.equal((await pending.json()).confirmed, false);
  assert.equal((await ownerQuery(ctx.a.tenantId, "select count(*)::int as n from events_raw where brand_id=$1 and payload->>'transaction_id'=$2", [brandId, transactionId]))[0].n, 0);

  const csv = `player_id,transaction_id,amount,currency,occurred_at,status\npixel-player-1,${transactionId},25.00,BRL,2026-12-02T12:00:00.000Z,success\n`;
  const upload = { reportType: "deposits", filename: "deposits.csv", contentBase64: Buffer.from(csv).toString("base64") };
  const suggested = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/suggest`, { method: "POST", body: JSON.stringify(upload) });
  const imported = await api(ctx.url, cookie, `/brands/${brandId}/spreadsheets/import`, { method: "POST", body: JSON.stringify({ ...upload, rules: suggested.body.rules, confirm: true }) });
  assert.equal(imported.body.accepted, 1);
  const pixel = await ownerQuery(ctx.a.tenantId, "select confirmed_at is not null as confirmed, confirmation_source from pixel_visits where brand_id=$1 and transaction_key_hash=$2", [brandId, hashExternalKey(brandId, "transaction", transactionId)]);
  assert.deepEqual(pixel, [{ confirmed: true, confirmation_source: "spreadsheet" }]);
});
