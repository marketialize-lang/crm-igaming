import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { HealthController } from "../src/health/health.controller.js";

function fakeResponse() {
  return {
    statusCode: 0,
    status(code: number) { this.statusCode = code; return this; },
  };
}

describe("GET /health status", () => {
  test("returns 200 only when both database and Redis are healthy", async () => {
    const db = { rawRows: async () => [] };
    const queue = { ping: async () => true };
    const response = fakeResponse();
    const body = await new HealthController(db as any, queue as any).health(response as any);
    assert.equal(response.statusCode, 200);
    assert.deepEqual({ ok: body.ok, db: body.db, redis: body.redis }, { ok: true, db: true, redis: true });
  });

  test("returns 503 and false body when database is unavailable", async () => {
    const db = { rawRows: async () => { throw new Error("db offline"); } };
    const queue = { ping: async () => true };
    const response = fakeResponse();
    const body = await new HealthController(db as any, queue as any).health(response as any);
    assert.equal(response.statusCode, 503);
    assert.deepEqual({ ok: body.ok, db: body.db, redis: body.redis }, { ok: false, db: false, redis: true });
  });

  test("returns 503 and false body when Redis is unavailable or its check throws", async () => {
    const db = { rawRows: async () => [] };
    for (const ping of [async () => false, async () => { throw new Error("redis offline"); }]) {
      const response = fakeResponse();
      const body = await new HealthController(db as any, { ping } as any).health(response as any);
      assert.equal(response.statusCode, 503);
      assert.deepEqual({ ok: body.ok, db: body.db, redis: body.redis }, { ok: false, db: true, redis: false });
    }
  });
});
