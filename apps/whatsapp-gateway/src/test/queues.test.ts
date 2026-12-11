/**
 * Integracao com Redis de verdade (BullMQ). Usa o banco 14 do Redis para nao misturar com a API.
 * Pula se nao houver Redis em REDIS_URL/localhost.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { QUEUES } from "../contract.js";
import { personKey } from "../crypto.js";
import { Gateway } from "../gateway.js";
import { SimulatedProvider } from "../providers/simulated.js";
import type { ProviderContext } from "../providers/types.js";
import { makeQueueEmitter, safeJobId, startQueues, type QueueRuntime } from "../queues.js";
import { MemoryStore } from "../store.js";
import { account, KEYS, NOON_SP, request, sleep } from "./helpers.js";

const url = process.env.REDIS_URL ?? "redis://localhost:6379";

async function redisAvailable(): Promise<boolean> {
  const r = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, retryStrategy: () => null });
  // Expected when the optional integration-test Redis is absent in CI.
  r.on("error", () => {});
  try {
    await r.connect();
    return (await r.ping()) === "PONG";
  } catch {
    return false;
  } finally {
    r.disconnect();
  }
}

test("safeJobId remove ':' e caracteres invalidos", () => {
  assert.equal(safeJobId("req-1:accepted"), "req-1-accepted");
});

test("filas: pedido em wa-send vira eventos em wa-events (simulador)", { timeout: 20_000 }, async (t) => {
  if (!(await redisAvailable())) return t.skip("sem Redis");
  const connection = new Redis(url, { db: 14, maxRetriesPerRequest: null });
  await connection.flushdb();
  const eventsQueue = new Queue(QUEUES.events, { connection });
  let runtime: QueueRuntime | null = null;
  const store = new MemoryStore();
  let gw: Gateway;
  const ctx: ProviderContext = { emit: (e) => void runtime?.enqueueProviderEvents([e]), decrypt: (s) => s, log: () => {} };
  const sim = new SimulatedProvider(ctx);
  gw = new Gateway({ store, providers: new Map([["simulated", sim]]), emit: makeQueueEmitter(eventsQueue), personKey: (tt, p) => personKey(tt, p, KEYS.person), now: () => NOON_SP });
  runtime = startQueues({ connection, gateway: gw, eventsQueue, log: () => {} });
  try {
    const control = new Queue(QUEUES.control, { connection });
    await control.add("c", { type: "account.upsert", account: account() });
    await control.close();
    await sleep(500);
    const req = request();
    await runtime.sendQueue.add("send", req, { jobId: req.requestId });
    const deadline = Date.now() + 10_000;
    let types: string[] = [];
    while (Date.now() < deadline) {
      const jobs = await eventsQueue.getJobs(["waiting", "delayed", "completed"]);
      types = jobs.filter((j) => j.data.requestId === req.requestId).map((j) => j.data.status);
      if (types.includes("read")) break;
      await sleep(200);
    }
    assert.ok(types.includes("accepted") && types.includes("delivered") && types.includes("read"), `eventos: ${types.join(",")}`);
  } finally {
    await sim.close();
    await runtime.close();
    await eventsQueue.close();
    await connection.flushdb();
    connection.disconnect();
  }
});

