// Modo demonstracao: 1 segundo real = 1 dia simulado. Precisa ser definido antes de a API ser importada (setup faz import dinamico).
process.env.DEMO_MODE = "1";
process.env.DEMO_CLOCK_SPEED = "86400";

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, uid, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let cookie: string;

before(async () => {
  ctx = await setup();
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  cookie = await login(ctx.url, owner.email, owner.password);
});
after(async () => ctx?.close());

const DAY = 86_400_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function simNow(): Promise<number> {
  const c = await (await fetch(`${ctx.url}/clock`)).json();
  assert.equal(c.demoMode, true);
  assert.equal(c.speed, 86400);
  return Date.parse(c.now);
}

test("demo: occurred_at validado no relogio acelerado e card esfria ao vivo (quente -> morno -> frio)", async () => {
  const key = ctx.a.brands[0]!;
  const brandId = key.id;
  const p = uid("u");
  const t0 = await simNow();
  assert.ok(t0 - Date.now() > 60_000, "relogio simulado ja esta a frente do real");

  const r = await sendEvents(ctx.url, key, {
    events: [
      { event_id: uid(), type: "cadastro", occurred_at: new Date(t0 - 3_600_000).toISOString(), player_id: p, name: "Demo" },
      { event_id: uid(), type: "deposito", occurred_at: new Date(t0).toISOString(), player_id: p, transaction_id: uid("t"), amount: "100.00", currency: "BRL" },
      // 1 dia no futuro do relogio simulado: rejeitado
      { event_id: uid(), type: "login", occurred_at: new Date(t0 + DAY).toISOString(), player_id: p },
    ],
  });
  assert.deepEqual(r.body.results.map((x: any) => x.status), ["accepted", "accepted", "rejected"]);
  assert.equal(r.body.results[2].reason, "occurred_at_in_future");

  const card = async () => (await api(ctx.url, cookie, `/players?brandId=${brandId}&q=${p}`)).body.items[0];
  assert.equal((await card()).temperature, "quente");

  const { QueueService } = await import("../src/queue/queue.service.js");
  const queue = ctx.app.get(QueueService);
  const waitFor = async (temp: string, maxMs: number) => {
    const end = Date.now() + maxMs;
    while (Date.now() < end) {
      await queue.sweep();
      const c = await card();
      if (c.temperature === temp) return c;
      await sleep(250);
    }
    assert.fail(`nao chegou a ${temp} (agora ${(await card()).temperature})`);
  };
  const morno = await waitFor("morno", 8000); // > 3 dias simulados
  assert.ok(morno.daysSinceLastDeposit >= 3);
  const frio = await waitFor("frio", 8000); // > 7 dias simulados
  assert.ok(frio.daysSinceLastDeposit >= 7);

  const dash = await api(ctx.url, cookie, `/dashboard/summary?brandId=${brandId}`);
  assert.equal(dash.status, 200);
  assert.equal(dash.body.temperatureDistribution.find((d: any) => d.temperature === "frio").count, 1);
});
