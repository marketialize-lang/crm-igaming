// Ponto de entrada do plugin. DESLIGADO POR PADRAO: so sobe com PLUGIN_ENABLED=1.
import { loadSessionKey } from "./auth-state.mjs";
import { createBaileysConnector } from "./baileys.mjs";
import { createPluginServer } from "./server.mjs";

const log = (msg, extra) => console.log(JSON.stringify({ at: new Date().toISOString(), svc: "whatsapp-qr", msg, ...(extra ?? {}) }));
const env = process.env;

if (env.PLUGIN_ENABLED !== "1") {
  log("plugin de QR desligado (PLUGIN_ENABLED != 1). Leia NOTICE.md antes de ligar.");
  process.exit(0);
}
const secret = env.PLUGIN_SECRET ?? "";
if (secret.length < 32) throw new Error("PLUGIN_SECRET deve ter pelo menos 32 caracteres (o mesmo de WA_PLUGIN_QR_SECRET no gateway)");
if (!env.GATEWAY_URL) throw new Error("GATEWAY_URL nao definida (ex.: http://whatsapp-gateway:4100)");

const connector = await createBaileysConnector({ sessionDir: env.PLUGIN_SESSION_DIR ?? "/data/sessions", sessionKey: loadSessionKey(env.PLUGIN_SESSION_KEY), log });
const server = createPluginServer({ secret, gatewayUrl: env.GATEWAY_URL, connector, maxPerDay: Number(env.PLUGIN_MAX_PER_DAY ?? 250), log });
const port = Number(env.PORT ?? 4200);
server.listen(port, "0.0.0.0", () => log(`plugin de QR na porta ${port} (so na rede interna)`));

const stop = async () => {
  await server.closeAll();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
