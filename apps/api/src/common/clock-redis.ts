import { Redis } from "ioredis";
import { config } from "../config.js";

/** Cliente Redis curto so para combinar a origem do relogio de demonstracao entre API e worker. */
export async function redisForClock() {
  if (config.inlineQueue) return null;
  const r = new Redis(config.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true, connectTimeout: 3000 });
  await r.connect();
  return {
    set: async (...a: any[]) => {
      const v = await (r.set as any)(...a);
      return v;
    },
    get: async (k: string) => {
      const v = await r.get(k);
      await r.quit().catch(() => undefined);
      return v;
    },
  };
}
