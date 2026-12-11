import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Tx } from "../src/db/db.service.js";
import { recommendFor } from "../src/games/games.service.js";

test("recommendFor não inicia consultas simultâneas na mesma transação", async () => {
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const tx = {
    execute: async () => {
      calls++;
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return { rows: [] };
    },
  } as unknown as Tx;

  const result = await recommendFor(tx, randomUUID(), randomUUID(), 3, new Date("2026-12-10T12:00:00Z"));

  assert.equal(result.games.length, 0);
  assert.equal(calls, 6);
  assert.equal(maxActive, 1);
});
