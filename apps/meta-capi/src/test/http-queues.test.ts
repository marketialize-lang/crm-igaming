/**
 * HTTP (/health, /internal/health) e integracao com Redis de verdade (BullMQ, banco 13). Pula a parte de Redis se nao houver.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { CAPI_QUEUES, type CapiLogEvent } from "../contract.js";
import { decryptSecret } from "../crypto.js";
import { startHttp } from "../http.js";
import { SimulatedCapiProvider } from "../providers/simulated.js";
import { makeLogEmitter, safeJobId, startQueues } from "../queues.js";
import { CapiService } from "../service.js";
import { RedisStore } from "../store.js";
import { BRAND, ENC, harness, pixel, request } from "./helpers.js";

const TOKEN = "i".repeat(40);

test("GET /health publico; /internal/health exige token e devolve a saude por casa", async () => {
  const { svc, store } = harness();
  await store.upsertPixel(pixel());
  await svc.handleSend(request({ event: { depositSeq: 3 } }));
  const s = await startHttp({ internalToken: TOKEN, health: (b) => svc.health(b), log: () => {} }, 0, "127.0.0.1");
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true });
    assert.equal((await fetch(`${base}/internal/health`)).status, 401);
    assert.equal((await fetch(`${base}/internal/health`, { headers: { authorization: "Bearer errado" } })).status, 401);
    const r = await fetch(`${base}/internal/health?brandId=${BRAND}`, { headers: { authorization: `Bearer ${TOKEN}` } });
    const body = (await r.json()) as { pixels: { brandId: string; h24: { enviado: number } }[] };
    assert.equal(body.pixels[0]!.brandId, BRAND);
    assert.equal(body.pixels[0]!.h24.enviado, 1);
    assert.equal((await fetch(`${base}/internal/health?brandId=x`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 400);
    assert.equal((await fetch(`${base}/health`, { method: "POST" })).status, 405);
    const down = await startHttp({ health: async () => [], ready: async () => false, log: () => {} }, 0, "127.0.0.1");
    assert.equal((await fetch(`http://127.0.0.1:${(down.address() as AddressInfo).port}/health`)).status, 503);
    down.close();
  } finally {
    s.close();
  }
});

test("safeJobId remove ':'", () => {
  assert.equal(safeJobId(`${BRAND}:dep-1`), `${BRAND}-dep-1`);
});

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

test("filas: capi-control configura o pixel; capi-send vira envio em lote e log em capi-events", { timeout: 20_000 }, async (t) => {
  if (!(await redisAvailable())) return t.skip("sem Redis");
  const connection = new Redis(url, { db: 13, maxRetriesPerRequest: null });
  await connection.flushdb();
  const eventsQueue = new Queue(CAPI_QUEUES.events, { connection });
  const storeConn = new Redis(url, { db: 13 });
  const store = new RedisStore(storeConn);
  const sim = new SimulatedCapiProvider();
  const service = new CapiService({ store, providers: new Map([["simulated", sim]]), emit: makeLogEmitter(eventsQueue), decrypt: (s) => decryptSecret(s, ENC), batch: { lingerMs: 200 } });
  const runtime = startQueues({ connection, service, log: () => {} });
  try {
    const now = new Date();
    const control = new Queue(CAPI_QUEUES.control, { connection });
    await control.add("c", { type: "pixel.upsert", pixel: pixel() });
    await control.close();
    const deadline0 = Date.now() + 5000;
    while (!(await store.getPixel(BRAND)) && Date.now() < deadline0) await new Promise((r) => setTimeout(r, 50));
    const reqs = [1, 2, 3].map((n) => request({ createdAt: now.toISOString(), event: { eventId: `q${n}`, depositSeq: n, occurredAt: now.toISOString(), receivedAt: now.toISOString() } }));
    for (const r of reqs) await runtime.sendQueue.add("send", r, { jobId: safeJobId(r.requestId) });
    await runtime.sendQueue.add("send", reqs[0], { jobId: safeJobId(`${reqs[0]!.requestId}-dup`) });
    let logs: CapiLogEvent[] = [];
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      logs = (await eventsQueue.getJobs(["waiting", "completed", "delayed"])).map((j) => j.data as CapiLogEvent);
      if (logs.filter((l) => l.status === "enviado").length >= 5) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(logs.filter((l) => l.status === "enviado").map((l) => l.eventName).sort(), ["FTD", "Purchase", "Purchase", "Purchase", "SegundoDeposito"]);
    assert.equal(sim.received.reduce((n, b) => n + b.events.length, 0), 5, "duplicado nao reenviado");
    assert.ok(sim.received.length <= 2, `lotes: ${sim.received.length}`);
    assert.equal(await store.claim(`${pixel().pixelId}:Purchase:q1`, true), "enviado");
  } finally {
    await runtime.close();
    await eventsQueue.close();
    await connection.flushdb();
    connection.disconnect();
    storeConn.disconnect();
  }
});
