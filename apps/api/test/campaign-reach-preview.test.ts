import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, setup } from "./helpers.js";

test("prévia da campanha e da régua mostra bloqueios sem cruzar tenants", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  const cookie = await login(ctx.url, owner.email, owner.password);
  const ownerB = ctx.b.users.find((u) => u.role === "owner")!;
  const cookieB = await login(ctx.url, ownerB.email, ownerB.password);
  const brand = ctx.a.brands[0]!;
  const created = await api(ctx.url, cookie, `/brands/${brand.id}/campaigns`, {
    method: "POST",
    body: JSON.stringify({ name: "Prévia segura", filters: {}, message: { body: { "pt-BR": "Olá" }, channels: ["whatsapp"] }, controlPct: 10 }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const campaign = await api(ctx.url, cookie, `/campaigns/${created.body.id}/preview`, { method: "POST" });
  assert.equal(campaign.status, 200, JSON.stringify(campaign.body));
  assert.equal(campaign.body.test, campaign.body.eligible + Object.values(campaign.body.blocked as Record<string, number>).reduce((a, b) => a + b, 0));
  assert.equal((await api(ctx.url, cookie, `/campaigns/${created.body.id}/preview`, { method: "POST" })).body.channel, "whatsapp");
  assert.equal((await api(ctx.url, cookie, `/campaigns/${created.body.id}/send`, { method: "POST" })).status, 200);
  const campaignB = await api(ctx.url, cookieB, `/brands/${ctx.b.brands[0]!.id}/campaigns`, {
    method: "POST", body: JSON.stringify({ name: "Tenant B", filters: {}, message: { body: { "pt-BR": "Oi" } } }),
  });
  assert.equal(campaignB.status, 201, JSON.stringify(campaignB.body));
  assert.equal((await api(ctx.url, cookie, `/campaigns/${campaignB.body.id}/preview`, { method: "POST" })).status, 404);

  const journey = await api(ctx.url, cookie, `/brands/${brand.id}/journeys`, {
    method: "POST", body: JSON.stringify({ libraryKey: "boas_vindas_sem_deposito" }),
  });
  assert.equal(journey.status, 201, JSON.stringify(journey.body));
  const preview = await api(ctx.url, cookie, `/journeys/${journey.body.id}/preview`, { method: "POST" });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.candidates, preview.body.eligible + Object.values(preview.body.blocked as Record<string, number>).reduce((a, b) => a + b, 0));
  assert.equal((await api(ctx.url, cookie, `/journeys/${journey.body.id}/preview`, { method: "POST" })).body.lookbackHours, 2);
  const journeyB = await api(ctx.url, cookieB, `/brands/${ctx.b.brands[0]!.id}/journeys`, {
    method: "POST", body: JSON.stringify({ libraryKey: "boas_vindas_sem_deposito" }),
  });
  assert.equal(journeyB.status, 201, JSON.stringify(journeyB.body));
  assert.equal((await api(ctx.url, cookie, `/journeys/${journeyB.body.id}/preview`, { method: "POST" })).status, 404);
});
