import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { type Tx } from "../src/db/db.service.js";
import { whaleRanks } from "../src/money/common.js";
import { DailyQueueService } from "../src/money/daily-queue.service.js";

function mockTx(execute: (query: SQL) => Record<string, unknown>[]): Tx {
  return { execute: async (query: SQL) => ({ rows: execute(query) }) } as unknown as Tx;
}

test("whaleRanks separa casas e expira pelo relógio real e pelo relógio do cálculo", async (t) => {
  let wallTime = 10_000;
  t.mock.method(Date, "now", () => wallTime);
  const first = randomUUID();
  const second = randomUUID();
  const now = new Date("2026-11-30T10:00:00Z");
  let reads = 0;
  const tx = mockTx(() => {
    wallTime += 301;
    return [{ id: "player", rk: 1, ngr: ++reads }];
  });
  const ngr = async (brand: string, date: Date) => (await whaleRanks(tx, brand, date)).get("player")?.ngr;

  assert.equal(await ngr(first, now), 1);
  assert.equal(await ngr(second, now), 2);
  assert.equal(await ngr(first, now), 1);
  const future = new Date(now.getTime() + 10 * 60_000);
  assert.equal(await ngr(first, future), 3);
  assert.equal(await ngr(first, now), 4);
  wallTime += 10 * 60_000;
  assert.equal(await ngr(first, now), 5);
});

test("whaleRanks descarta a casa menos usada quando o cache atinge o limite", async (t) => {
  let wallTime = 10_000;
  t.mock.method(Date, "now", () => wallTime);
  let reads = 0;
  const tx = mockTx(() => {
    wallTime += 301;
    return [{ id: "player", rk: 1, ngr: ++reads }];
  });
  const now = new Date("2026-11-30T10:00:00Z");
  const brands = Array.from({ length: 256 }, () => randomUUID());
  for (const brand of brands) await whaleRanks(tx, brand, now);
  await whaleRanks(tx, brands[0]!, now);
  await whaleRanks(tx, randomUUID(), now);
  assert.equal((await whaleRanks(tx, brands[0]!, now)).get("player")?.ngr, 1);
  assert.equal((await whaleRanks(tx, brands[1]!, now)).get("player")?.ngr, 258);
});

test("whaleRanks compartilha uma consulta em andamento por casa", async () => {
  const brand = randomUUID();
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const tx = {
    execute: async () => {
      reads++;
      await gate;
      return { rows: [{ id: "player", rk: 1, ngr: 42 }] };
    },
  } as unknown as Tx;
  const now = new Date("2026-11-30T10:00:00Z");
  const first = whaleRanks(tx, brand, now);
  const second = whaleRanks(tx, brand, now);
  assert.equal(reads, 1);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.get("player")?.ngr, 42);
  assert.equal(b.get("player")?.ngr, 42);
  assert.equal(reads, 1);
});

test("a fila em tempo real calcula apenas o ranking da casa do jogador candidato", async () => {
  const brand = randomUUID();
  const other = randomUUID();
  const player = randomUUID();
  const user = randomUUID();
  const rankedBrands: unknown[] = [];
  const dialect = new PgDialect();
  const tx = mockTx((query) => {
    const { sql, params } = dialect.sqlToQuery(query);
    if (sql.includes("select brand_ids, role")) return [{ brand_ids: [brand, other], role: "admin" }];
    if (sql.includes("select id from brands")) return [{ id: brand }, { id: other }];
    if (sql.includes("p.temperature")) return [{ id: player, brand_id: brand, temperature: "frio", risk_base: 10, rg_level: 0 }];
    if (sql.includes("row_number()")) {
      rankedBrands.push(...params.filter(Array.isArray).flat());
      return [{ id: player, rk: 1, ngr: 10 }];
    }
    return [];
  });
  const service = new DailyQueueService({} as never, {} as never, {} as never);
  const [candidate] = await service.candidates(tx, user, new Date("2026-11-30T10:00:00Z"), player);

  assert.equal(candidate?.reasonCode, "baleia_esfriando");
  assert.equal(candidate?.reasonArgs.top50, true);
  assert.deepEqual(rankedBrands, [brand]);
});
