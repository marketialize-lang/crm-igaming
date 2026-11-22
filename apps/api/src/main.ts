import { Logger } from "@nestjs/common";
import { createApp } from "./bootstrap.js";
import { config } from "./config.js";
import { clockInfo, initClock } from "./common/clock.js";
import { redisForClock } from "./common/clock-redis.js";

await initClock(redisForClock);

const app = await createApp();
await app.listen(config.port, "0.0.0.0");
new Logger("CRM").log(
  `API em http://localhost:${config.port}/api/v1 · WebSocket em /ws · workers ${config.runWorkers ? "ligados" : "desligados (use o worker dedicado)"}${config.inlineQueue ? " (fila inline)" : ""}${clockInfo().speed !== 1 ? ` · RELOGIO DE DEMONSTRACAO ${clockInfo().speed}x` : ""}`,
);
