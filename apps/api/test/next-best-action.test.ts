import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { allActiveChannelCostsKnown, chooseNextBestAction, convertChannelCostsToBase, hasValidSmsRate, validSmsCostRecord } from "../src/next-best-action/next-best-action.service.js";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { campaignWhere } from "../src/forecast/audience.js";
import { campaignFiltersSchema } from "../src/automation/campaigns.service.js";

const today = "2026-12-01";
const proof = (overrides: Record<string, unknown> = {}) => ({
  automation_id: "automation-1", automation_kind: "campaign", name: "Oferta A", state: "provado_lucro", n_treated: 120, n_control: 30,
  diff: "11.00", incremental_total: "1440.00", bonus_cost: "240.00", channel_cost: "120.00", cost_known: true, days_observed: 14, ci_low: "1.00", day: today,
  ...overrides,
}) as any;

describe("T42 next best action proof gating", () => {
  test("campaign evidence reuses the campaign audience filters for player eligibility", () => {
    const user = { id: "user", tenantId: "tenant", brandIds: "all", permissions: [], role: "owner" } as any;
    const filters = campaignFiltersSchema.parse({ temperature: ["morno"], country: "BR", minDeposits: 2 });
    const where = campaignWhere(user, "brand", filters, [sql`p.id=${"player"}`]);
    const text = new PgDialect().sqlToQuery(where).sql;
    assert.match(text, /p\.temperature = any/);
    assert.match(text, /p\.country =/);
    assert.match(text, /p\.deposit_count >=/);
    assert.match(text, /p\.id=/);
  });

  test("requires known prices for every active channel, including SMS", () => {
    const active = ["whatsapp", "sms"];
    assert.equal(allActiveChannelCostsKnown(active, [
      { channel: "whatsapp", amount: "0.02", currency: "USD", day: today },
      { channel: "sms", amount: "0.04", currency: "BRL", day: today },
    ]), true);
    assert.equal(allActiveChannelCostsKnown(active, [
      { channel: "whatsapp", amount: "0.02", currency: "USD", day: today },
    ]), false);
    assert.equal(allActiveChannelCostsKnown(active, [
      { channel: "whatsapp", amount: "0.02", currency: "USD", day: today },
      { channel: "sms", amount: "0.00", currency: null, day: today, unpriced: true },
    ]), false);
    const known = [
      { channel: "whatsapp", amount: "0.02", currency: "USD", day: today },
      { channel: "sms", amount: "0.04", currency: "BRL", day: today },
    ];
    const fx = { convert: (amount: string, from: string, to: string) => Number(amount) * (from === to ? 1 : 0.2) } as any;
    assert.equal(convertChannelCostsToBase(active, known, "USD", fx), 0.028);
    assert.equal(convertChannelCostsToBase(active, [known[0]!], "USD", fx), null);
    assert.equal(hasValidSmsRate({ BR: { currency: "BRL", pricePerSegment: 0.04 } }, "BR"), true);
    assert.equal(hasValidSmsRate({ "*": { currency: "BRL", pricePerSegment: 0.04 } }, "BR"), true);
    assert.equal(hasValidSmsRate({}, "BR"), false);
    assert.equal(hasValidSmsRate({ BR: { currency: "", pricePerSegment: 0.04 } }, "BR"), false);
    const smsLine = { channel: "sms", amount: "0.04", currency: "BRL", day: today, status: "entregue", segments: 1 };
    assert.equal(validSmsCostRecord(smsLine), true);
    assert.equal(validSmsCostRecord({ ...smsLine, status: "suprimida" }), false);
    assert.equal(validSmsCostRecord({ ...smsLine, currency: null }), false);
    assert.equal(validSmsCostRecord({ ...smsLine, segments: null }), false);
  });

  test("offers only a recent proven action with a positive control comparison and reports total per-player cost", () => {
    const r = chooseNextBestAction([proof()], new Date(`${today}T12:00:00Z`));
    assert.equal(r.action, "offer");
    assert.equal(r.expectedIncrementalProfit, "11.00");
    assert.equal(r.cost, "3.00");
    assert.equal(r.reasonCode, "positive_proof");
    assert.deepEqual(r.reasonParams, { actionName: "Oferta A", diff: "11.00", treated: 120, control: 30, computedDay: today });
  });

  test("does nothing when proof is missing, uncertain, stale, or cost data is incomplete", () => {
    for (const p of [
      proof({ state: "aprendendo" }), proof({ ci_low: null }), proof({ n_control: 0 }),
      proof({ day: "2026-10-01" }), proof({ cost_known: false }),
    ]) assert.equal(chooseNextBestAction([p], new Date(`${today}T12:00:00Z`)).action, "none");
  });

  test("does nothing when action and channel costs erase incremental profit", () => {
    const r = chooseNextBestAction([proof({ diff: "-0.50", ci_low: "-1.00" })], new Date(`${today}T12:00:00Z`));
    assert.equal(r.action, "none");
    assert.equal(r.reasonCode, "negative_incremental");
    assert.equal(r.expectedIncrementalProfit, "-0.50");
  });

  test("does nothing for a proved negative increment", () => {
    const r = chooseNextBestAction([proof({ state: "prejuizo_provado", ci_low: "-8.00", diff: "-5.00" })], new Date(`${today}T12:00:00Z`));
    assert.equal(r.action, "none");
    assert.equal(r.reasonCode, "negative_incremental");
    assert.equal(r.expectedIncrementalProfit, "-5.00");
  });
});
