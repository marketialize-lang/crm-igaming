import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { Redis } from "ioredis";
import type { INestApplicationContext } from "@nestjs/common";
import { config } from "../config.js";

/** socket.io com adaptador Redis: mensagens publicadas pelo worker (ou por outra instancia da API) chegam aos navegadores. */
export class RedisIoAdapter extends IoAdapter {
  private adapterCtor: ReturnType<typeof createAdapter> | null = null;
  private clients: Redis[] = [];

  constructor(app: INestApplicationContext) {
    super(app);
  }

  connect(): void {
    const pub = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
    const sub = pub.duplicate();
    this.clients = [pub, sub];
    this.adapterCtor = createAdapter(pub, sub);
  }

  // Tipos `any`: o @nestjs/platform-socket.io e o socket.io do app podem estar em versoes de patch diferentes.
  override createIOServer(port: number, options?: any): any {
    const server = super.createIOServer(port, options);
    if (this.adapterCtor) server.adapter(this.adapterCtor);
    return server;
  }

  override async close(server: any): Promise<void> {
    await super.close(server);
    await Promise.allSettled(this.clients.map((c) => c.quit()));
  }
}
