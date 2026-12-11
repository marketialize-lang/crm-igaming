import { describe, test } from "node:test";
import assert from "node:assert/strict";
// Initialize the test DB URLs before any API module imports config.ts.
import { api, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";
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

test("T42 blocks recommendations and approval decisions during temporary self-exclusion or responsible pauses", async(t)=>{
  const ctx=await setup();t.after(()=>ctx.close());
  const brand=ctx.a.brands[0]!,owner=ctx.a.users.find(u=>u.role==="owner")!,agent=ctx.a.users.find(u=>u.role==="agent")!;
  const cookie=await login(ctx.url,owner.email,owner.password),externalId=uid("rg-next-best-action");
  const agentId=(await ownerQuery(ctx.a.tenantId,"select id from users where email=$1",[agent.email]))[0]!.id;
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:externalId,occurred_at:new Date().toISOString(),type:"cadastro"});
  const player=(await ownerQuery(ctx.a.tenantId,"select id from players where brand_id=$1 and external_id=$2",[brand.id,externalId]))[0]!;
  const approval=(await ownerQuery(ctx.a.tenantId,`insert into next_best_action_approvals (tenant_id,brand_id,player_id,action,channel,expected_incremental_profit,cost,currency,reason_code,reason,evidence,created_by)
    values ($1,$2,$3,'message','email',10,1,'USD','positive_proof','Prueba', '{}'::jsonb,$4) returning id`,[ctx.a.tenantId,brand.id,player.id,agentId]))[0]!;
  const decide=()=>api(ctx.url,cookie,`/next-best-action-approvals/${approval.id}`,{method:"PATCH",body:JSON.stringify({decision:"approved"})});
  const recommendation=()=>api(ctx.url,cookie,`/players/${player.id}/next-best-action`);

  await ownerQuery(ctx.a.tenantId,`update players set self_excluded=false,self_excluded_until=now()+interval '1 hour' where id=$1`,[player.id]);
  assert.equal((await recommendation()).body.recommendation.reasonCode,"self_excluded");
  assert.equal((await decide()).status,409,"approval rechecks temporary self-exclusion");

  await ownerQuery(ctx.a.tenantId,`update players set self_excluded_until=null,responsible_pause_active=true where id=$1`,[player.id]);
  assert.equal((await recommendation()).body.recommendation.action,"none");
  assert.equal((await decide()).status,409,"approval rechecks responsible pause");

  await ownerQuery(ctx.a.tenantId,`update players set responsible_pause_active=false,risk_score=80 where id=$1`,[player.id]);
  assert.equal((await recommendation()).body.recommendation.action,"none");
  assert.equal((await decide()).status,409,"approval rechecks current risk");
});
