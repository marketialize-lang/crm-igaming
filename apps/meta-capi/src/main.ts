/**
 * Processo do servico Meta CAPI (Pixel da Meta pelo servidor, por casa).
 *
 * Variaveis:
 *   REDIS_URL               mesmo Redis da API (filas BullMQ com prefixo padrao "bull")
 *   APP_ENCRYPTION_KEY      mesma chave mestra da API (token da Meta e userEnc chegam criptografados)
 *   CAPI_PORT               porta HTTP (padrao 4300)
 *   CAPI_INTERNAL_TOKEN     token para /internal/health (minimo 32 caracteres)
 *   META_GRAPH_VERSION      versao padrao da Graph API (padrao v23.0; a casa pode fixar outra)
 *   CAPI_BATCH_MAX          eventos por chamada (padrao e maximo 1000)
 *   CAPI_BATCH_LINGER_MS    espera para juntar o lote (padrao 2000)
 *   CAPI_CONCURRENCY        jobs simultaneos (padrao 200; precisa ser >= ao lote desejado)
 *   CAPI_ENABLE_SIMULATED=1 habilita o provedor simulado (demo/testes). Ligado automaticamente com DEMO_MODE=1
 *   TRIAL_MODE=1            teste gratis do vendedor: SO o simulado (nenhum evento sai para a Meta)
 */
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { CAPI_QUEUES } from "./contract.js";
import { decryptSecret, deriveEncKey } from "./crypto.js";
import { startHttp } from "./http.js";
import { GraphProvider } from "./providers/graph.js";
import { SimulatedCapiProvider } from "./providers/simulated.js";
import type { CapiProvider } from "./providers/types.js";
import { makeLogEmitter, startQueues } from "./queues.js";
import { CapiService } from "./service.js";
import { RedisStore } from "./store.js";

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ at: new Date().toISOString(), svc: "meta-capi", msg, ...(extra ?? {}) }));
}

async function main() {
  const env = process.env;
  const encKey = deriveEncKey(env.APP_ENCRYPTION_KEY);
  if (env.CAPI_INTERNAL_TOKEN && env.CAPI_INTERNAL_TOKEN.length < 32) throw new Error("CAPI_INTERNAL_TOKEN deve ter pelo menos 32 caracteres");
  const redisUrl = env.REDIS_URL ?? "redis://localhost:6379";
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const store = new RedisStore(new Redis(redisUrl));
  const eventsQueue = new Queue(CAPI_QUEUES.events, { connection });

  const trial = env.TRIAL_MODE === "1";
  const providers = new Map<string, CapiProvider>();
  if (!trial) providers.set("graph", new GraphProvider());
  if (trial || env.CAPI_ENABLE_SIMULATED === "1" || env.DEMO_MODE === "1") providers.set("simulated", new SimulatedCapiProvider());

  const service = new CapiService({
    store,
    providers,
    emit: makeLogEmitter(eventsQueue),
    decrypt: (enc) => decryptSecret(enc, encKey),
    log,
    graphVersion: env.META_GRAPH_VERSION || undefined,
    batch: { maxBatch: Number(env.CAPI_BATCH_MAX ?? 1000), lingerMs: Number(env.CAPI_BATCH_LINGER_MS ?? 2000) },
  });
  const runtime = startQueues({ connection, service, log, concurrency: Number(env.CAPI_CONCURRENCY ?? 200) });

  const port = Number(env.CAPI_PORT ?? 4300);
  const server = await startHttp({ internalToken: env.CAPI_INTERNAL_TOKEN, health: (b) => service.health(b), ready: async () => (await connection.ping()) === "PONG", log }, port);
  log(`meta-capi no ar na porta ${port}`, { providers: [...providers.keys()] });

  const shutdown = async () => {
    server.close();
    await runtime.close();
    await eventsQueue.close();
    connection.disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => {
  log("meta-capi nao iniciou", { error: (e as Error).message });
  process.exit(1);
});
