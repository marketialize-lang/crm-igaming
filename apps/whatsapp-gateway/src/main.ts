/**
 * Processo do gateway de WhatsApp.
 *
 * Variaveis:
 *   REDIS_URL                 mesmo Redis da API (filas BullMQ com prefixo padrao "bull")
 *   APP_ENCRYPTION_KEY        mesma chave mestra da API (derivacao HKDF identica, ver crypto.ts)
 *   GATEWAY_PORT              porta HTTP (padrao 4100)
 *   META_APP_SECRET           segredo do app da Meta (assinatura dos webhooks). Sem ele (e sem appSecretEnc nas contas) o webhook recusa tudo
 *   META_VERIFY_TOKEN         token de verificacao do webhook (configurado no painel da Meta)
 *   GATEWAY_INTERNAL_TOKEN    token para /internal/health (minimo 32 caracteres)
 *   WA_ENABLE_SIMULATED=1     habilita o provedor simulado (demo/testes). Ligado automaticamente com DEMO_MODE=1
 *   TRIAL_MODE=1              instancia de TESTE GRATIS do vendedor: SO o provedor simulado (sem Cloud API nem plugins),
 *                             para ninguem disparar WhatsApp de verdade pelo servidor do vendedor
 *   WA_PLUGINS=qr             plugins externos + WA_PLUGIN_QR_URL / WA_PLUGIN_QR_SECRET (ver providers/plugin.ts)
 */
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { QUEUES } from "./contract.js";
import { decryptSecret, deriveKeys, personKey } from "./crypto.js";
import { Gateway } from "./gateway.js";
import { startHttp } from "./http.js";
import { CloudApiProvider } from "./providers/cloud.js";
import { PluginProvider, pluginsFromEnv } from "./providers/plugin.js";
import { SimulatedProvider } from "./providers/simulated.js";
import type { Provider, ProviderContext, ProviderEvent } from "./providers/types.js";
import { makeQueueEmitter, startQueues, type QueueRuntime } from "./queues.js";
import { RedisStore } from "./store.js";

function log(msg: string, extra?: Record<string, unknown>) {
  console.log(JSON.stringify({ at: new Date().toISOString(), svc: "whatsapp-gateway", msg, ...(extra ?? {}) }));
}

async function main() {
  const env = process.env;
  const keys = deriveKeys(env.APP_ENCRYPTION_KEY);
  if (env.GATEWAY_INTERNAL_TOKEN && env.GATEWAY_INTERNAL_TOKEN.length < 32) throw new Error("GATEWAY_INTERNAL_TOKEN deve ter pelo menos 32 caracteres");
  const redisUrl = env.REDIS_URL ?? "redis://localhost:6379";
  const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const store = new RedisStore(new Redis(redisUrl));
  const eventsQueue = new Queue(QUEUES.events, { connection });

  let runtime: QueueRuntime | null = null;
  const pending: ProviderEvent[] = [];
  const decrypt = (enc: string) => decryptSecret(enc, keys.enc);
  // Eventos gerados pelos provedores (ex.: simulado, conexao) passam pela mesma fila interna que os webhooks.
  const ctx: ProviderContext = {
    emit: (e) => {
      if (runtime) runtime.enqueueProviderEvents([e]).catch((err) => log("falha ao enfileirar evento de provedor", { error: (err as Error).message }));
      else pending.push(e);
    },
    decrypt,
    log,
  };

  const trial = env.TRIAL_MODE === "1";
  const providers = new Map<string, Provider>();
  if (!trial) providers.set("cloud", new CloudApiProvider(ctx));
  if (trial || env.WA_ENABLE_SIMULATED === "1" || env.DEMO_MODE === "1") providers.set("simulated", new SimulatedProvider(ctx));
  const plugins = new Map<string, PluginProvider>();
  for (const reg of trial ? [] : pluginsFromEnv(env)) {
    const p = new PluginProvider(reg, ctx);
    try {
      await p.loadManifest();
    } catch (e) {
      log(`plugin ${reg.name} sem manifesto (fica exigindo aceite de risco)`, { error: (e as Error).message });
    }
    plugins.set(reg.name, p);
    providers.set(p.kind, p);
  }

  const gateway = new Gateway({ store, providers, emit: makeQueueEmitter(eventsQueue), personKey: (t, phone) => personKey(t, phone, keys.person), log });
  runtime = startQueues({ connection, gateway, eventsQueue, log });
  if (pending.length) await runtime.enqueueProviderEvents(pending.splice(0));

  const port = Number(env.GATEWAY_PORT ?? 4100);
  const server = await startHttp(
    {
      metaAppSecret: env.META_APP_SECRET,
      metaVerifyToken: env.META_VERIFY_TOKEN,
      internalToken: env.GATEWAY_INTERNAL_TOKEN,
      listAccounts: () => store.listAccounts(),
      decrypt,
      plugins,
      onProviderEvents: (events) => runtime!.enqueueProviderEvents(events),
      healthAll: () => gateway.healthAll(),
      ready: async () => (await connection.ping()) === "PONG",
      log,
    },
    port,
  );
  log(`gateway no ar na porta ${port}`, { providers: [...providers.keys()] });

  await gateway.connectAll();
  const healthTimer = setInterval(() => gateway.emitHealth().catch((e) => log("falha ao publicar saude", { error: (e as Error).message })), 60_000);
  const infoTimer = setInterval(() => gateway.refreshCloudInfo().catch((e) => log("falha ao atualizar dados da Cloud API", { error: (e as Error).message })), 15 * 60_000);

  const shutdown = async () => {
    clearInterval(healthTimer);
    clearInterval(infoTimer);
    server.close();
    await runtime?.close();
    for (const p of providers.values()) await p.close().catch(() => {});
    await eventsQueue.close();
    connection.disconnect();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => {
  log("gateway nao iniciou", { error: (e as Error).message });
  process.exit(1);
});
