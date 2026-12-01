/**
 * Processo worker dedicado: processa a fila de eventos, a reavaliacao de temperatura e a varredura.
 * Nao atende a API; expoe so GET /api/v1/health na porta WORKER_HEALTH_PORT (padrao: API_PORT ou 4001).
 * As mensagens de tempo real saem pelo Redis (socket.io redis-emitter) e a API entrega aos navegadores.
 * Use com a API em RUN_WORKERS=0.
 */
import "reflect-metadata";
import { createServer } from "node:http";

process.env.RUN_WORKERS = "1";
if (process.env.QUEUE_INLINE === "1") {
  console.error("worker: QUEUE_INLINE=1 nao faz sentido no worker (precisa de Redis)");
  process.exit(1);
}

const { NestFactory } = await import("@nestjs/core");
const { Logger } = await import("@nestjs/common");
const { sql } = await import("drizzle-orm");
const { WorkerModule } = await import("./worker.module.js");
const { DbService } = await import("./db/db.service.js");
const { QueueService } = await import("./queue/queue.service.js");
const { FinanceReconService } = await import("./finance/finance-recon.service.js");
const { initClock, clockInfo } = await import("./common/clock.js");
const { redisForClock } = await import("./common/clock-redis.js");

await initClock(redisForClock);
const ctx = await NestFactory.createApplicationContext(WorkerModule, { logger: ["log", "warn", "error"] });
ctx.enableShutdownHooks();
const db = ctx.get(DbService);
const queue = ctx.get(QueueService);
const financeRecon = ctx.get(FinanceReconService);
const providerPollTimer = setInterval(() => { void financeRecon.pollDue(); }, 60_000);
providerPollTimer.unref();

const port = Number(process.env.WORKER_HEALTH_PORT ?? process.env.API_PORT ?? 4001);
const health = createServer(async (req, res) => {
  if (req.method === "GET" && req.url?.split("?")[0] === "/api/v1/health") {
    const okDb = await db.rawRows(sql`select 1 as ok`).then(() => true).catch(() => false);
    const okRedis = await queue.ping();
    res.writeHead(okDb && okRedis ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: okDb && okRedis, db: okDb, redis: okRedis, role: "worker", clock: clockInfo() }));
    return;
  }
  res.writeHead(404).end();
});
health.listen(port, "0.0.0.0");

const info = clockInfo();
new Logger("Worker").log(
  `worker no ar (filas de eventos e temperatura) · saude em :${port}/api/v1/health${info.demoMode && info.speed !== 1 ? ` · RELOGIO DE DEMONSTRACAO ${info.speed}x` : ""}`,
);

for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.once(sig, async () => {
    clearInterval(providerPollTimer);
    health.close();
    await ctx.close();
    process.exit(0);
  });
}
