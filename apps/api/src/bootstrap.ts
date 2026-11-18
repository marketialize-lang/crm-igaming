import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module.js";
import { config } from "./config.js";
import { RedisIoAdapter } from "./realtime/redis-io.adapter.js";

/** Cria a aplicacao (usado pelo main e pelos testes). */
export async function createApp(opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // necessario para conferir o HMAC sobre o corpo bruto
    bodyParser: true,
    logger: opts.logger === false ? false : ["log", "warn", "error"],
  });
  app.set("trust proxy", config.trustProxy);
  app.disable("x-powered-by");
  app.useBodyParser("json", { limit: "5mb" });
  app.use(cookieParser());
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.setGlobalPrefix("api/v1");
  if (!config.inlineQueue) {
    // Adaptador Redis: o worker separado (ou outra instancia) publica, esta API entrega aos navegadores.
    const adapter = new RedisIoAdapter(app);
    adapter.connect();
    app.useWebSocketAdapter(adapter);
  }
  app.enableShutdownHooks();
  return app;
}
