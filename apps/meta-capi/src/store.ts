/**
 * Estado do servico: configuracao do Pixel por casa (token so criptografado), deduplicacao por evento Meta e
 * contadores de saude por hora. Duas implementacoes com o mesmo comportamento: Redis (producao) e memoria (testes).
 */
import type { Redis } from "ioredis";
import { pixelConfigSchema, type PixelConfig } from "./contract.js";

export type ClaimResult = "ok" | "enviado" | "erro" | "em_andamento";
export interface LastError {
  at: string;
  code: string;
  motivo: string;
}

export interface Store {
  upsertPixel(p: PixelConfig): Promise<void>;
  removePixel(brandId: string): Promise<void>;
  getPixel(brandId: string): Promise<PixelConfig | null>;
  listPixels(): Promise<PixelConfig[]>;
  /** Reserva o envio de um evento Meta (chave = pixel + evento + event_id). Reenvio so depois de "erro". */
  claim(key: string, allowAfterError: boolean): Promise<ClaimResult>;
  finish(key: string, status: "enviado" | "erro"): Promise<void>;
  release(key: string): Promise<void>;
  incrHealth(brandId: string, hour: string, field: string, by?: number): Promise<void>;
  getHealth(brandId: string, hours: string[]): Promise<Record<string, number>>;
  setLastError(brandId: string, e: LastError): Promise<void>;
  getLastError(brandId: string): Promise<LastError | null>;
}

/** Reserva em andamento expira (processo caiu no meio): o job volta e tenta de novo. */
export const INFLIGHT_TTL_S = 600;
/** Mais que os 7 dias aceitos pela Meta: um evento mais velho que isso ja seria suprimido. */
export const DEDUP_TTL_S = 8 * 86_400;
const HEALTH_TTL_S = 8 * 86_400;

export const hourBucket = (d: Date) => d.toISOString().slice(0, 13);
export function lastHours(now: Date, n: number): string[] {
  return Array.from({ length: n }, (_, i) => hourBucket(new Date(now.getTime() - i * 3_600_000)));
}

// ---------------------------------------------------------------------------------------------- memoria
export class MemoryStore implements Store {
  private pixels = new Map<string, PixelConfig>();
  private dedup = new Map<string, { v: string; exp: number }>();
  private health = new Map<string, Record<string, number>>();
  private lastErr = new Map<string, LastError>();
  constructor(private readonly now: () => number = () => Date.now()) {}

  async upsertPixel(p: PixelConfig) {
    this.pixels.set(p.brandId, pixelConfigSchema.parse(p));
  }
  async removePixel(brandId: string) {
    this.pixels.delete(brandId);
  }
  async getPixel(brandId: string) {
    return this.pixels.get(brandId) ?? null;
  }
  async listPixels() {
    return [...this.pixels.values()];
  }
  async claim(key: string, allowAfterError: boolean): Promise<ClaimResult> {
    const cur = this.dedup.get(key);
    const live = cur && cur.exp > this.now() ? cur.v : undefined;
    if (!live || (live === "erro" && allowAfterError)) {
      this.dedup.set(key, { v: "em_andamento", exp: this.now() + INFLIGHT_TTL_S * 1000 });
      return "ok";
    }
    return live as ClaimResult;
  }
  async finish(key: string, status: "enviado" | "erro") {
    this.dedup.set(key, { v: status, exp: this.now() + DEDUP_TTL_S * 1000 });
  }
  async release(key: string) {
    if (this.dedup.get(key)?.v === "em_andamento") this.dedup.delete(key);
  }
  async incrHealth(brandId: string, hour: string, field: string, by = 1) {
    const k = `${brandId}|${hour}`;
    const h = this.health.get(k) ?? {};
    h[field] = (h[field] ?? 0) + by;
    this.health.set(k, h);
  }
  async getHealth(brandId: string, hours: string[]) {
    const out: Record<string, number> = {};
    for (const hr of hours) for (const [f, n] of Object.entries(this.health.get(`${brandId}|${hr}`) ?? {})) out[f] = (out[f] ?? 0) + n;
    return out;
  }
  async setLastError(brandId: string, e: LastError) {
    this.lastErr.set(brandId, e);
  }
  async getLastError(brandId: string) {
    return this.lastErr.get(brandId) ?? null;
  }
}

// ---------------------------------------------------------------------------------------------- Redis
const CLAIM_LUA = `
local v = redis.call('GET', KEYS[1])
if (not v) or (v == 'erro' and ARGV[2] == '1') then
  redis.call('SET', KEYS[1], 'em_andamento', 'EX', ARGV[1])
  return 'ok'
end
return v`;
const RELEASE_LUA = `if redis.call('GET', KEYS[1]) == 'em_andamento' then return redis.call('DEL', KEYS[1]) end return 0`;

export class RedisStore implements Store {
  constructor(
    private readonly r: Redis,
    private readonly prefix = "capi:",
  ) {}
  private k(...parts: string[]) {
    return this.prefix + parts.join(":");
  }
  async upsertPixel(p: PixelConfig) {
    const v = pixelConfigSchema.parse(p);
    await this.r.multi().set(this.k("pixel", v.brandId), JSON.stringify(v)).sadd(this.k("pixels"), v.brandId).exec();
  }
  async removePixel(brandId: string) {
    await this.r.multi().del(this.k("pixel", brandId)).srem(this.k("pixels"), brandId).exec();
  }
  async getPixel(brandId: string) {
    const s = await this.r.get(this.k("pixel", brandId));
    return s ? pixelConfigSchema.parse(JSON.parse(s)) : null;
  }
  async listPixels() {
    const ids = await this.r.smembers(this.k("pixels"));
    const out: PixelConfig[] = [];
    for (const id of ids) {
      const p = await this.getPixel(id);
      if (p) out.push(p);
    }
    return out;
  }
  async claim(key: string, allowAfterError: boolean): Promise<ClaimResult> {
    return (await this.r.eval(CLAIM_LUA, 1, this.k("dedup", key), String(INFLIGHT_TTL_S), allowAfterError ? "1" : "0")) as ClaimResult;
  }
  async finish(key: string, status: "enviado" | "erro") {
    await this.r.set(this.k("dedup", key), status, "EX", DEDUP_TTL_S);
  }
  async release(key: string) {
    await this.r.eval(RELEASE_LUA, 1, this.k("dedup", key));
  }
  async incrHealth(brandId: string, hour: string, field: string, by = 1) {
    const key = this.k("health", brandId, hour);
    await this.r.multi().hincrby(key, field, by).expire(key, HEALTH_TTL_S).exec();
  }
  async getHealth(brandId: string, hours: string[]) {
    const p = this.r.pipeline();
    for (const h of hours) p.hgetall(this.k("health", brandId, h));
    const res = (await p.exec()) ?? [];
    const out: Record<string, number> = {};
    for (const [, v] of res) for (const [f, n] of Object.entries((v as Record<string, string>) ?? {})) out[f] = (out[f] ?? 0) + Number(n);
    return out;
  }
  async setLastError(brandId: string, e: LastError) {
    await this.r.set(this.k("lasterr", brandId), JSON.stringify(e), "EX", HEALTH_TTL_S);
  }
  async getLastError(brandId: string) {
    const s = await this.r.get(this.k("lasterr", brandId));
    return s ? (JSON.parse(s) as LastError) : null;
  }
}
