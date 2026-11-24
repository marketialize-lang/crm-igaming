/**
 * Demo de "Bonus desperdicado": cria uma regua de demonstracao e um experimento simulado (tratamento x controle com efeito realista:
 * segmentos persuadiveis, que compram igual, que nao respondem e que reagem mal) no PRIMEIRO tenant, para a tela mostrar desperdicio.
 * Uso: node dist/src/scripts/seed-uplift-demo.js [tenantId] [scale=0.5]
 */
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { config } from "../config.js";
import { simulateUplift, seedUpliftScenario } from "../uplift/uplift-sim.js";

const url = process.env.DATABASE_OWNER_URL ?? config.databaseUrl;
const pool = new pg.Pool({ connectionString: url, max: 2 });
const db = drizzle(pool);
const tenantArg = process.argv[2];
const scale = Number(process.argv[3] ?? "0.5");
const t = tenantArg ?? ((await db.execute(sql`select id from tenants order by created_at limit 1`)).rows[0] as { id: string } | undefined)?.id;
if (!t) throw new Error("nenhum tenant");
await db.transaction(async (tx) => {
  await tx.execute(sql`select set_config('app.tenant_id', ${t}, true)`);
  const brand = (await tx.execute(sql`select id from brands order by created_at limit 1`)).rows[0] as { id: string };
  const j = (await tx.execute(sql`
    insert into journeys (tenant_id, brand_id, name, status, trigger_type) values (${t}, ${brand.id}, 'DEMO - bonus de reativacao (simulado)', 'ativa', 'temperatura') returning id`)).rows[0] as { id: string };
  const today = new Date().toISOString().slice(0, 10);
  const n = await seedUpliftScenario(tx as never, { tenantId: t, brandId: brand.id, automationId: j.id, kind: "journey", today, windowDays: 7, players: simulateUplift({ seed: 42, scale }), prefix: `demo-${Date.now()}` });
  console.log(`demo criada: ${n} jogadores simulados na regua ${j.id}. Abra "Prova de lucro" e "Bonus desperdicado" (rode POST /uplift/run ou aguarde o job diario).`);
});
await pool.end();
