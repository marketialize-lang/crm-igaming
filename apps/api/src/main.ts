import { Logger } from "@nestjs/common";
import { createApp } from "./bootstrap.js";
import { config } from "./config.js";

const app = await createApp();
await app.listen(config.port, "0.0.0.0");
new Logger("CRM").log(
  `API em http://localhost:${config.port}/api/v1 · WebSocket em /ws · workers ${config.runWorkers ? "ligados" : "desligados"}${config.inlineQueue ? " (fila inline)" : ""}`,
);
