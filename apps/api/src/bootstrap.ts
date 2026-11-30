import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { RequestMethod } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request, Response, NextFunction } from "express";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module.js";
import { assertDeploymentConfig, config } from "./config.js";
import { RedisIoAdapter } from "./realtime/redis-io.adapter.js";
import { csrfGuard, jsonBodies, siteCors } from "./common/http-guards.js";

/** Cria a aplicacao (usado pelo main e pelos testes). */
export async function createApp(opts: { logger?: boolean } = {}): Promise<NestExpressApplication> {
  assertDeploymentConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Parser proprio (jsonBodies): so JSON, com limite e corpo bruto para o HMAC.
    bodyParser: false,
    logger: opts.logger === false ? false : ["log", "warn", "error"],
  });
  app.set("trust proxy", config.trustProxy);
  app.disable("x-powered-by");
  app.use(siteCors());
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    if (req.path.replace(/\/$/, "") === "/api/v1/shared/influencer-statement") {
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    } else {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });
  app.use(jsonBodies());
  app.use(cookieParser());
  app.use(csrfGuard());
  app.setGlobalPrefix("api/v1", {
    exclude: [
      { path: "r/:code", method: RequestMethod.GET },
      // Links publicos dos e-mails: pixel de abertura e descadastro.
      { path: "e/o/:token", method: RequestMethod.GET },
      { path: "e/u/:token", method: RequestMethod.GET },
      { path: "e/u/:token", method: RequestMethod.POST },
    ],
  });
  if (!config.inlineQueue) {
    // Adaptador Redis: o worker separado (ou outra instancia) publica, esta API entrega aos navegadores.
    const adapter = new RedisIoAdapter(app);
    adapter.connect();
    app.useWebSocketAdapter(adapter);
  }
  app.enableShutdownHooks();
  return app;
}
