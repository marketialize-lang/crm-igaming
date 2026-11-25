/**
 * Contadores e "visto antes" compartilhados entre processos (Redis); memoria so com fila inline (testes) ou se o Redis cair.
 * Usado para limites por chave+matricula (ponto), deduplicacao de webhooks (replay) e tetos de teste/aprovacao.
 */
import { Redis } from "ioredis";
import { config } from "../config.js";

let redis: Redis | null = null;
const r = (): Redis | null => {
  if (config.inlineQueue) return null;
  if (!redis) { redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: false }); redis.on("error", () => undefined); }
  return redis;
};
const mem = new Map<string, { n: number; exp: number }>();
const sweep = (t: number) => { if (mem.size > 20_000) for (const [k, v] of mem) if (v.exp <= t) mem.delete(k); if (mem.size > 40_000) mem.clear(); };

/** Incrementa o contador `key` (janela fixa de `windowSec`) e devolve o novo valor. */
export async function sharedHit(key: string, windowSec: number): Promise<number> {
  const rc = r();
  if (rc) {
    try {
      const k = `crm:sc:${key}`;
      const n = await rc.incr(k);
      if (n === 1) await rc.expire(k, windowSec);
      return n;
    } catch { /* cai para a memoria */ }
  }
  const t = Date.now();
  const cur = mem.get(key);
  const e = cur && cur.exp > t ? { n: cur.n + 1, exp: cur.exp } : { n: 1, exp: t + windowSec * 1000 };
  mem.set(key, e);
  sweep(t);
  return e.n;
}

/** Leitura sem incrementar. */
export async function sharedPeek(key: string): Promise<number> {
  const rc = r();
  if (rc) { try { return Number((await rc.get(`crm:sc:${key}`)) ?? 0); } catch { /* memoria */ } }
  const cur = mem.get(key);
  return cur && cur.exp > Date.now() ? cur.n : 0;
}

/** true na PRIMEIRA vez que `key` e vista dentro de `ttlSec` (SET NX); false = repeticao (replay). */
export async function sharedFirstSeen(key: string, ttlSec: number): Promise<boolean> {
  const rc = r();
  if (rc) {
    try { return (await rc.set(`crm:seen:${key}`, "1", "EX", ttlSec, "NX")) === "OK"; } catch { /* memoria */ }
  }
  const t = Date.now();
  const cur = mem.get(`seen:${key}`);
  if (cur && cur.exp > t) return false;
  mem.set(`seen:${key}`, { n: 1, exp: t + ttlSec * 1000 });
  sweep(t);
  return true;
}

/** Testes: zera a memoria. */
export const resetSharedCounters = () => mem.clear();
