/**
 * Demo de "Bonus desperdicado": cria uma regua de demonstracao e um experimento simulado (tratamento x controle com efeito realista:
 * segmentos persuadiveis, que compram igual, que nao respondem e que reagem mal) no PRIMEIRO tenant, para a tela mostrar desperdicio.
 * Uso: node dist/src/scripts/seed-uplift-demo.js [tenantId] [scale=0.5]
 */
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { config } from "../config.js";
import { simulateUplift, seedUpliftScenario, DEMO_SEGMENTS, type SimSegment } from "../uplift/uplift-sim.js";

const url = process.env.DATABASE_OWNER_URL ?? config.databaseUrl;
const pool = new pg.Pool({ connectionString: url, max: 2 });
const db = drizzle(pool);
const tenantArg = process.argv[2];
const scale = Number(process.argv[3] ?? "0.5");
const t = tenantArg ?? ((await db.execute(sql`select id from tenants order by created_at limit 1`)).rows[0] as { id: string } | undefined)?.id;
if (!t) throw new Error("nenhum tenant");
// Tres reguas de demonstracao (gabarito conhecido): uma mista (mostra bonus desperdicado), uma com lucro provado e uma com prejuizo provado.
const SEG = DEMO_SEGMENTS;
const byKey = (k: string) => SEG.filter((s) => s.key === k);
const scenarios: { name: string; segments: SimSegment[]; seed: number }[] = [
  { name: "DEMO - bonus de reativacao (simulado)", segments: SEG, seed: 42 },
  { name: "DEMO - boas-vindas VIP (lucro provado)", segments: byKey("quente|alto|BR").map((s) => ({ ...s, n: 3000 })), seed: 43 },
  { name: "DEMO - cashback para frios (prejuizo provado)", segments: byKey("frio|medio|PH").map((s) => ({ ...s, n: 3000, cost: 20 })), seed: 44 },
];
await db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id', ${t}, true)`);
  const brand = (await tx.execute(sql`select id from brands order by created_at limit 1`)).rows[0] as { id: string };
  const today = new Date().toISOString().slice(0, 10);
  for (const sc of scenarios) {
    const found = (await tx.execute(sql`select id from journeys where name = ${sc.name} limit 1`)).rows[0] as { id: string } | undefined;
    if (found) { console.log(`ja existe: ${sc.name}`); continue; }
    const j = (await tx.execute(sql`
      insert into journeys (tenant_id, brand_id, name, status, trigger_type) values (${t}, ${brand.id}, ${sc.name}, 'ativa', 'temperatura') returning id`)).rows[0] as { id: string };
    const n = await seedUpliftScenario(tx as never, { tenantId: t, brandId: brand.id, automationId: j.id, kind: "journey", today, windowDays: 7, players: simulateUplift({ seed: sc.seed, scale, segments: sc.segments }), prefix: `demo${sc.seed}` });
    console.log(`demo criada: ${n} jogadores simulados em "${sc.name}" (${j.id}). Rode POST /uplift/run para provar.`);
  }
});
await pool.end();
