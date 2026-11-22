/**
 * Estado do gateway. Duas implementacoes com o mesmo comportamento: Redis (producao) e memoria (testes).
 * Privacidade: pessoas sao identificadas por `personKey` (HMAC do celular), nunca pelo numero em claro.
 */
import type { Redis } from "ioredis";
import { brandPolicySchema, type AccountConfig, type AccountStatus, type BrandPolicy, type QualityRating } from "./contract.js";

export interface MessageRef {
  requestId: string;
  tenantId: string;
  brandId: string;
  playerId: string;
  accountId: string;
  campaignId?: string;
  journeyRunId?: string;
}

export interface AccountRuntime {
  status: AccountStatus;
  quality: QualityRating;
  messagingTier: string | null;
  lastError: string | null;
  updatedAt: string;
  /** W-5: estado do numero quando o dono o desligou (restricted/banned continuam prendendo a conversa; null = estava saudavel). */
  disabledWhile?: "restricted" | "banned" | null;
}

export const HEALTH_FIELDS = ["sent", "delivered", "read", "failed", "replies"] as const;
export type HealthField = (typeof HEALTH_FIELDS)[number];

export interface Store {
  upsertAccount(a: AccountConfig): Promise<void>;
  removeAccount(id: string): Promise<void>;
  getAccount(id: string): Promise<AccountConfig | null>;
  listAccounts(brandId?: string): Promise<AccountConfig[]>;

  getPolicy(brandId: string): Promise<BrandPolicy>;
  setPolicy(brandId: string, p: Partial<BrandPolicy>): Promise<BrandPolicy>;
  getBrandPause(brandId: string): Promise<string | null>;
  setBrandPause(brandId: string, reason: string | null): Promise<void>;

  getOptOut(tenantId: string, pk: string): Promise<Date | null>;
  setOptOut(tenantId: string, pk: string, at: Date): Promise<void>;
  clearOptOut(tenantId: string, pk: string): Promise<void>;

  /** Reserva 1 envio no limite diario da pessoa (somando casas do dono). false = estourou. */
  reservePersonDaily(tenantId: string, pk: string, localDate: string, cap: number): Promise<boolean>;
  releasePersonDaily(tenantId: string, pk: string, localDate: string): Promise<void>;
  /** Reserva 1 envio na capacidade diaria do numero. */
  reserveAccountDaily(accountId: string, utcDate: string, limit: number): Promise<boolean>;
  releaseAccountDaily(accountId: string, utcDate: string): Promise<void>;
  getAccountDaily(accountId: string, utcDate: string): Promise<number>;

  /** Idempotencia por requestId. Retorna false se ja foi enviado/finalizado antes. */
  claimRequest(requestId: string): Promise<boolean>;
  finishRequest(requestId: string, outcome: string): Promise<void>;
  releaseRequest(requestId: string): Promise<void>;

  mapMessage(providerMessageId: string, ref: MessageRef): Promise<void>;
  getMessage(providerMessageId: string): Promise<MessageRef | null>;

  getSticky(tenantId: string, brandId: string, pk: string): Promise<string | null>;
  setSticky(tenantId: string, brandId: string, pk: string, accountId: string): Promise<void>;
  /**
   * Janela de atendimento de 24h: ultima mensagem da pessoa PARA AQUELE NUMERO (W-3). A janela da Meta e da conversa com o
   * numero, nao com o dono nem com a casa. `setLastInbound` guarda o MAIOR horario (mensagem atrasada nao encurta, W-10).
   */
  getLastInbound(tenantId: string, accountId: string, pk: string): Promise<Date | null>;
  setLastInbound(tenantId: string, accountId: string, pk: string, at: Date): Promise<void>;
  /** W-5: numero removido quando estava restringido/banido (90 dias) — a conversa continua presa a ele (sem evasao). */
  getRemovedStatus(accountId: string): Promise<"restricted" | "banned" | null>;
  setRemovedStatus(accountId: string, status: "restricted" | "banned"): Promise<void>;

  /** Deduplicacao de eventos de provedor (G-8): true na 1a vez, false se ja visto nos ultimos 7 dias. */
  markSeen(key: string): Promise<boolean>;

  incrHealth(accountId: string, utcDate: string, field: HealthField): Promise<void>;
  getHealth(accountId: string, utcDate: string): Promise<Record<HealthField, number>>;
  getRuntime(accountId: string): Promise<AccountRuntime | null>;
  setRuntime(accountId: string, patch: Partial<AccountRuntime>): Promise<AccountRuntime>;
}

const DAY_S = 86_400;
const emptyHealth = (): Record<HealthField, number> => ({ sent: 0, delivered: 0, read: 0, failed: 0, replies: 0 });
const defaultRuntime = (): AccountRuntime => ({ status: "disconnected", quality: "UNKNOWN", messagingTier: null, lastError: null, updatedAt: new Date().toISOString() });

// ---------------------------------------------------------------------------
export class MemoryStore implements Store {
  private accounts = new Map<string, AccountConfig>();
  private policies = new Map<string, BrandPolicy>();
  private pauses = new Map<string, string>();
  private optOuts = new Map<string, Date>();
  private counters = new Map<string, number>();
  private requests = new Map<string, string>();
  private messages = new Map<string, MessageRef>();
  private sticky = new Map<string, string>();
  private inbound = new Map<string, Date>();
  private runtime = new Map<string, AccountRuntime>();
  private seen = new Set<string>();
  async markSeen(key: string) { if (this.seen.has(key)) return false; this.seen.add(key); return true; }

  async upsertAccount(a: AccountConfig) { this.accounts.set(a.id, a); }
  async removeAccount(id: string) { this.accounts.delete(id); this.runtime.delete(id); }
  async getAccount(id: string) { return this.accounts.get(id) ?? null; }
  async listAccounts(brandId?: string) { return [...this.accounts.values()].filter((a) => !brandId || a.brandId === brandId); }
  async getPolicy(brandId: string) { return this.policies.get(brandId) ?? brandPolicySchema.parse({}); }
  async setPolicy(brandId: string, p: Partial<BrandPolicy>) {
    const merged = brandPolicySchema.parse({ ...(await this.getPolicy(brandId)), ...p });
    this.policies.set(brandId, merged);
    return merged;
  }
  async getBrandPause(brandId: string) { return this.pauses.get(brandId) ?? null; }
  async setBrandPause(brandId: string, reason: string | null) { if (reason) this.pauses.set(brandId, reason); else this.pauses.delete(brandId); }
  async getOptOut(t: string, pk: string) { return this.optOuts.get(`${t}|${pk}`) ?? null; }
  async setOptOut(t: string, pk: string, at: Date) { this.optOuts.set(`${t}|${pk}`, at); }
  async clearOptOut(t: string, pk: string) { this.optOuts.delete(`${t}|${pk}`); }
  private reserve(key: string, max: number) {
    const v = (this.counters.get(key) ?? 0) + 1;
    if (v > max) return false;
    this.counters.set(key, v);
    return true;
  }
  private release(key: string) { this.counters.set(key, Math.max(0, (this.counters.get(key) ?? 0) - 1)); }
  async reservePersonDaily(t: string, pk: string, d: string, cap: number) { return this.reserve(`p|${t}|${pk}|${d}`, cap); }
  async releasePersonDaily(t: string, pk: string, d: string) { this.release(`p|${t}|${pk}|${d}`); }
  async reserveAccountDaily(a: string, d: string, limit: number) { return this.reserve(`a|${a}|${d}`, limit); }
  async releaseAccountDaily(a: string, d: string) { this.release(`a|${a}|${d}`); }
  async getAccountDaily(a: string, d: string) { return this.counters.get(`a|${a}|${d}`) ?? 0; }
  async claimRequest(id: string) { if (this.requests.has(id)) return false; this.requests.set(id, "pending"); return true; }
  async finishRequest(id: string, outcome: string) { this.requests.set(id, outcome); }
  async releaseRequest(id: string) { this.requests.delete(id); }
  async mapMessage(pid: string, ref: MessageRef) { this.messages.set(pid, ref); }
  async getMessage(pid: string) { return this.messages.get(pid) ?? null; }
  async getSticky(t: string, b: string, pk: string) { return this.sticky.get(`${t}|${b}|${pk}`) ?? null; }
  async setSticky(t: string, b: string, pk: string, a: string) { this.sticky.set(`${t}|${b}|${pk}`, a); }
  async getLastInbound(t: string, a: string, pk: string) { return this.inbound.get(`${t}|${a}|${pk}`) ?? null; }
  async setLastInbound(t: string, a: string, pk: string, at: Date) {
    const k = `${t}|${a}|${pk}`;
    const cur = this.inbound.get(k);
    if (!cur || cur.getTime() < at.getTime()) this.inbound.set(k, at);
  }
  private removed = new Map<string, "restricted" | "banned">();
  async getRemovedStatus(a: string) { return this.removed.get(a) ?? null; }
  async setRemovedStatus(a: string, st: "restricted" | "banned") { this.removed.set(a, st); }
  async incrHealth(a: string, d: string, f: HealthField) { const k = `h|${a}|${d}|${f}`; this.counters.set(k, (this.counters.get(k) ?? 0) + 1); }
  async getHealth(a: string, d: string) {
    const h = emptyHealth();
    for (const f of Object.keys(h) as HealthField[]) h[f] = this.counters.get(`h|${a}|${d}|${f}`) ?? 0;
    return h;
  }
  async getRuntime(a: string) { return this.runtime.get(a) ?? null; }
  async setRuntime(a: string, patch: Partial<AccountRuntime>) {
    const v = { ...(this.runtime.get(a) ?? defaultRuntime()), ...patch, updatedAt: new Date().toISOString() };
    this.runtime.set(a, v);
    return v;
  }
}

// ---------------------------------------------------------------------------
export class RedisStore implements Store {
  constructor(private readonly r: Redis, private readonly prefix = "wa:") {}
  private k(...parts: string[]) { return this.prefix + parts.join(":"); }

  async upsertAccount(a: AccountConfig) {
    await this.r.multi().hset(this.k("accounts"), a.id, JSON.stringify(a)).sadd(this.k("brand-accounts", a.brandId), a.id).exec();
  }
  async removeAccount(id: string) {
    const a = await this.getAccount(id);
    const m = this.r.multi().hdel(this.k("accounts"), id).del(this.k("runtime", id));
    if (a) m.srem(this.k("brand-accounts", a.brandId), id);
    await m.exec();
  }
  async getAccount(id: string) {
    const v = await this.r.hget(this.k("accounts"), id);
    return v ? (JSON.parse(v) as AccountConfig) : null;
  }
  async listAccounts(brandId?: string) {
    if (brandId) {
      const ids = await this.r.smembers(this.k("brand-accounts", brandId));
      if (!ids.length) return [];
      const vals = await this.r.hmget(this.k("accounts"), ...ids);
      return vals.filter((v): v is string => Boolean(v)).map((v) => JSON.parse(v) as AccountConfig);
    }
    const all = await this.r.hvals(this.k("accounts"));
    return all.map((v) => JSON.parse(v) as AccountConfig);
  }
  async getPolicy(brandId: string) {
    const v = await this.r.get(this.k("policy", brandId));
    return brandPolicySchema.parse(v ? JSON.parse(v) : {});
  }
  async setPolicy(brandId: string, p: Partial<BrandPolicy>) {
    const merged = brandPolicySchema.parse({ ...(await this.getPolicy(brandId)), ...p });
    await this.r.set(this.k("policy", brandId), JSON.stringify(merged));
    return merged;
  }
  async getBrandPause(brandId: string) { return this.r.get(this.k("paused", brandId)); }
  async setBrandPause(brandId: string, reason: string | null) {
    if (reason) await this.r.set(this.k("paused", brandId), reason);
    else await this.r.del(this.k("paused", brandId));
  }
  async getOptOut(t: string, pk: string) {
    const v = await this.r.hget(this.k("optout", t), pk);
    return v ? new Date(Number(v)) : null;
  }
  async setOptOut(t: string, pk: string, at: Date) { await this.r.hset(this.k("optout", t), pk, String(at.getTime())); }
  async clearOptOut(t: string, pk: string) { await this.r.hdel(this.k("optout", t), pk); }
  private async reserve(key: string, max: number, ttl: number) {
    const v = await this.r.incr(key);
    if (v === 1) await this.r.expire(key, ttl);
    if (v > max) {
      await this.r.decr(key);
      return false;
    }
    return true;
  }
  private async release(key: string) {
    const v = await this.r.decr(key);
    if (v < 0) await this.r.set(key, "0", "KEEPTTL");
  }
  async reservePersonDaily(t: string, pk: string, d: string, cap: number) { return this.reserve(this.k("cap", t, pk, d), cap, 2 * DAY_S); }
  async releasePersonDaily(t: string, pk: string, d: string) { await this.release(this.k("cap", t, pk, d)); }
  async reserveAccountDaily(a: string, d: string, limit: number) { return this.reserve(this.k("acct-daily", a, d), limit, 2 * DAY_S); }
  async releaseAccountDaily(a: string, d: string) { await this.release(this.k("acct-daily", a, d)); }
  async getAccountDaily(a: string, d: string) { return Number((await this.r.get(this.k("acct-daily", a, d))) ?? 0); }
  async claimRequest(id: string) { return (await this.r.set(this.k("req", id), "pending", "EX", 7 * DAY_S, "NX")) === "OK"; }
  async finishRequest(id: string, outcome: string) { await this.r.set(this.k("req", id), outcome, "EX", 7 * DAY_S); }
  async releaseRequest(id: string) { await this.r.del(this.k("req", id)); }
  async mapMessage(pid: string, ref: MessageRef) { await this.r.set(this.k("msg", pid), JSON.stringify(ref), "EX", 35 * DAY_S); }
  async getMessage(pid: string) {
    const v = await this.r.get(this.k("msg", pid));
    return v ? (JSON.parse(v) as MessageRef) : null;
  }
  async getSticky(t: string, b: string, pk: string) { return this.r.get(this.k("sticky", t, b, pk)); }
  async setSticky(t: string, b: string, pk: string, a: string) { await this.r.set(this.k("sticky", t, b, pk), a, "EX", 90 * DAY_S); }
  async getLastInbound(t: string, a: string, pk: string) {
    const v = await this.r.get(this.k("inbound", t, a, pk));
    return v ? new Date(Number(v)) : null;
  }
  async setLastInbound(t: string, a: string, pk: string, at: Date) {
    // max atomico: mensagem antiga entregue fora de ordem nao encurta a janela (W-10)
    await this.r.eval(
      "local v = redis.call('GET', KEYS[1]); if (not v) or tonumber(v) < tonumber(ARGV[1]) then redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2]) end; return 1",
      1,
      this.k("inbound", t, a, pk),
      String(at.getTime()),
      String(2 * DAY_S),
    );
  }
  async getRemovedStatus(a: string) {
    const v = await this.r.get(this.k("removed", a));
    return v === "restricted" || v === "banned" ? v : null;
  }
  async setRemovedStatus(a: string, st: "restricted" | "banned") { await this.r.set(this.k("removed", a), st, "EX", 90 * DAY_S); }
  async markSeen(key: string) { return (await this.r.set(this.k("seen", key), "1", "EX", 7 * DAY_S, "NX")) === "OK"; }
  async incrHealth(a: string, d: string, f: HealthField) {
    const key = this.k("health", a, d);
    await this.r.multi().hincrby(key, f, 1).expire(key, 3 * DAY_S).exec();
  }
  async getHealth(a: string, d: string) {
    const v = await this.r.hgetall(this.k("health", a, d));
    const h = emptyHealth();
    for (const f of Object.keys(h) as HealthField[]) h[f] = Number(v[f] ?? 0);
    return h;
  }
  async getRuntime(a: string) {
    const v = await this.r.get(this.k("runtime", a));
    return v ? (JSON.parse(v) as AccountRuntime) : null;
  }
  async setRuntime(a: string, patch: Partial<AccountRuntime>) {
    const v = { ...((await this.getRuntime(a)) ?? defaultRuntime()), ...patch, updatedAt: new Date().toISOString() };
    await this.r.set(this.k("runtime", a), JSON.stringify(v));
    return v;
  }
}
