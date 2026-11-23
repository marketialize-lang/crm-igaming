import { test } from "node:test";
import assert from "node:assert/strict";
import type { GatewayEvent } from "../contract.js";
import { parseCloudWebhook } from "../providers/cloud.js";
import { account, harness, sleep } from "./helpers.js";

const webhook = (value: Record<string, unknown>) => ({ object: "whatsapp_business_account", entry: [{ id: "999", changes: [{ field: "messages", value: { metadata: { phone_number_id: "PN1" }, ...value } }] }] });

test("webhook: pricing do status e referral (anuncio CTWA) da mensagem recebida sao extraidos", () => {
  const body = webhook({
    statuses: [{ id: "wamid.S1", status: "sent", timestamp: "1767225600", pricing: { billable: true, pricing_model: "PMP", category: "marketing" } }],
    messages: [{ id: "wamid.M1", from: "5511988887777", type: "text", timestamp: "1767225600", text: { body: "oi" }, referral: { source_url: "https://fb.me/x", source_type: "ad", source_id: "120001", headline: "Bonus", ctwa_clid: "AfXYZ" } }],
  });
  const ev = parseCloudWebhook(body, (p) => (p === "PN1" ? "acc-cloud" : null));
  const st = ev.find((e) => e.type === "status");
  assert.deepEqual(st && st.type === "status" && st.pricing, { billable: true, category: "marketing", model: "PMP" });
  const inb = ev.find((e) => e.type === "inbound");
  assert.deepEqual(inb && inb.type === "inbound" && inb.referral, { ctwaClid: "AfXYZ", sourceId: "120001", sourceType: "ad", headline: "Bonus" });
  // sem pricing / sem referral: campos ausentes (nada inventado)
  const plain = parseCloudWebhook(webhook({ statuses: [{ id: "w2", status: "delivered", timestamp: "1767225600" }], messages: [{ id: "m2", from: "5511988887777", type: "text", timestamp: "1767225600", text: { body: "oi" } }] }), () => "acc-cloud");
  assert.ok(plain.every((e) => !("pricing" in e) && !("referral" in e)));
});

test("gateway repassa pricing no message.status e referral no message.inbound (sem celular no log)", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await h.gw.handleProviderEvent({ type: "inbound", accountId: "acc-a", providerMessageId: "wamid.R1", fromPhone: "+5511988887777", text: "quero o bonus", mediaType: null, replyToProviderMessageId: null, at: new Date(), referral: { ctwaClid: "AfXYZ", sourceId: "120001", sourceType: "ad", headline: null } });
  const inb = h.events.find((e): e is Extract<GatewayEvent, { type: "message.inbound" }> => e.type === "message.inbound");
  assert.equal(inb?.referral?.ctwaClid, "AfXYZ");
  assert.equal(inb?.referral?.sourceId, "120001");
  await sleep(5);
  await h.sim.close();
});
