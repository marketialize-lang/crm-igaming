/**
 * Alimentador das casas de TESTE GRATIS (perfil saas-trial).
 *
 * A cada ciclo pergunta a API (rede interna) quais casas de teste querem "dados de exemplo":
 *   GET  {api}/api/v1/internal/trial/brands            Authorization: Bearer TRIAL_FEEDER_TOKEN
 *        -> { brands: [{ brandId, tenantId, country, currency, timezone, seeded, expiresAt, ingest: { publicKey, secret } }] }
 *   POST {api}/api/v1/internal/trial/brands/:id/seeded  (marca que o historico ja foi carregado)
 * e, para cada casa:
 *   1. ainda sem historico -> gera ~30 dias de passado e envia assinado com a chave de ingestao da propria casa;
 *   2. depois -> mantem um fluxo "ao vivo" (novos cadastros, depositos, saques) no ritmo real, para o painel mexer.
 * Casa que expirou (sai da lista) para de receber na hora. Rotas /api/v1/internal/* nunca sao publicadas pelo proxy.
 *
 * Os IDs do historico sao deterministicos por casa (reenvio apos reinicio = duplicado ignorado pela API).
 * Os IDs do fluxo ao vivo levam o instante de inicio do processo (reinicio nao colide com o que ja foi enviado).
 */
import { createHash } from "node:crypto";
import { COUNTRIES } from "./countries.js";
import { generate, toWire, type SimEvent, type SimResult } from "./generator.js";
import { clockNow, fetchClock, localClock, type ApiClock } from "./clock.js";
import { sendAll, sendBatch, type SenderOptions } from "./sender.js";
import { DAY } from "./time.js";

export interface TrialBrand {
  brandId: string;
  tenantId: string;
  country: string | null;
  currency: string;
  timezone: string;
  seeded: boolean;
  expiresAt: string;
  ingest: { publicKey: string; secret: string };
}

export interface TrialFeederOptions {
  apiBase: string;
  token: string;
  samplePlayers?: number; // historico (padrao 150)
  seedDays?: number; // dias de historico (padrao 30)
  livePlayers?: number; // novos jogadores no fluxo ao vivo por semana (padrao 60)
  maxBrandsPerTick?: number; // historicos carregados por ciclo (padrao 3)
  fetchImpl?: typeof fetch;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
  now?: () => number;
}

interface LiveState {
  sim: SimResult;
  idx: number;
  until: number;
}

const BOOT = Math.floor(Date.now() / 60_000).toString(36);

export function seedFor(brandId: string, salt = ""): number {
  return createHash("sha256").update(brandId + salt).digest().readUInt32BE(0);
}

/** Pais do simulador mais proximo da casa (pais nao suportado -> mesmo moeda, senao BR). */
export function pickCountry(country: string | null, currency: string): string {
  const c = country?.toUpperCase();
  if (c && COUNTRIES[c]) return c;
  const byCurrency = Object.entries(COUNTRIES).find(([, p]) => p.currency === currency);
  return byCurrency ? byCurrency[0] : "BR";
}

/** País usado só para escolher moeda/formato na simulação não deve virar atribuição real no evento. */
function wireEvents(events: SimEvent[], country: string | null): Record<string, unknown>[] {
  return events.map((event) => {
    const wire = toWire(event);
    if (country) return wire;
    const { country: _simulatedCountry, ...unattributed } = wire;
    return unattributed;
  });
}

export class TrialFeeder {
  private live = new Map<string, LiveState>();
  private clock: ApiClock = localClock();
  private readonly http: typeof fetch;
  private readonly log: NonNullable<TrialFeederOptions["log"]>;

  constructor(private readonly o: TrialFeederOptions) {
    this.http = o.fetchImpl ?? fetch;
    this.log = o.log ?? (() => {});
  }

  private url(path: string) {
    return this.o.apiBase.replace(/\/+$/, "") + path;
  }

  private now(): number {
    return this.o.now ? this.o.now() : clockNow(this.clock);
  }

  async listBrands(): Promise<TrialBrand[]> {
    const res = await this.http(this.url("/api/v1/internal/trial/brands"), { headers: { authorization: `Bearer ${this.o.token}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GET /internal/trial/brands -> HTTP ${res.status}`);
    const body = (await res.json()) as { brands?: TrialBrand[] };
    return Array.isArray(body.brands) ? body.brands : [];
  }

  private sender(b: TrialBrand): SenderOptions {
    return { apiBase: this.o.apiBase, brandKey: b.ingest.publicKey, secret: b.ingest.secret, batchSize: 200, log: () => {}, fetchImpl: this.http };
  }

  /** Carrega o historico de uma casa (idempotente) e avisa a API. */
  async seed(b: TrialBrand): Promise<number> {
    const end = new Date(this.now());
    const sim = generate({
      seed: seedFor(b.brandId),
      players: this.o.samplePlayers ?? 150,
      country: pickCountry(b.country, b.currency),
      currency: b.currency,
      timezone: b.timezone,
      start: new Date(end.getTime() - (this.o.seedDays ?? 30) * DAY),
      end,
      influencers: 4,
      idPrefix: `ex-${b.brandId.slice(0, 8)}`,
    });
    const stats = await sendAll(wireEvents(sim.events, b.country), this.sender(b));
    const res = await this.http(this.url(`/api/v1/internal/trial/brands/${encodeURIComponent(b.brandId)}/seeded`), {
      method: "POST",
      headers: { authorization: `Bearer ${this.o.token}`, "content-type": "application/json" },
      body: JSON.stringify({ events: sim.events.length, accepted: stats.accepted }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`POST seeded -> HTTP ${res.status}`);
    this.log("dados de exemplo carregados", { brandId: b.brandId, eventos: sim.events.length, aceitos: stats.accepted, rejeitados: stats.rejected });
    return sim.events.length;
  }

  private liveFor(b: TrialBrand): LiveState {
    const now = this.now();
    let st = this.live.get(b.brandId);
    if (!st || st.idx >= st.sim.events.length || now > st.until) {
      const start = new Date(now);
      const sim = generate({
        seed: seedFor(b.brandId, `live-${BOOT}-${now}`),
        players: Math.max(5, Math.round((this.o.livePlayers ?? 60) / 1)),
        country: pickCountry(b.country, b.currency),
        currency: b.currency,
        timezone: b.timezone,
        start,
        end: new Date(now + 7 * DAY),
        influencers: 4,
        idPrefix: `ao-${b.brandId.slice(0, 8)}-${BOOT}-${Math.floor(now / 60_000).toString(36)}`,
      });
      st = { sim, idx: 0, until: now + 7 * DAY };
      this.live.set(b.brandId, st);
    }
    return st;
  }

  /** Envia os eventos ao vivo cujo horario ja chegou. */
  async pump(b: TrialBrand): Promise<number> {
    const st = this.liveFor(b);
    const now = this.now();
    const batch: SimEvent[] = [];
    while (st.idx < st.sim.events.length && st.sim.events[st.idx]!._t <= now && batch.length < 500) batch.push(st.sim.events[st.idx++]!);
    if (batch.length) await sendBatch(wireEvents(batch, b.country), this.sender(b));
    return batch.length;
  }

  /** Um ciclo: atualiza o relogio, carrega historicos pendentes (poucos por vez) e bombeia o ao vivo. */
  async tick(): Promise<{ brands: number; seeded: number; live: number }> {
    if (!this.o.now) this.clock = await fetchClock(this.o.apiBase).catch(() => this.clock);
    const brands = await this.listBrands();
    const active = new Set(brands.map((b) => b.brandId));
    for (const id of [...this.live.keys()]) if (!active.has(id)) this.live.delete(id); // expirou: para de alimentar
    let seeded = 0;
    let live = 0;
    for (const b of brands) {
      if (Date.parse(b.expiresAt) <= Date.now()) continue;
      try {
        if (!b.seeded) {
          if (seeded >= (this.o.maxBrandsPerTick ?? 3)) continue;
          await this.seed(b);
          seeded++;
        } else live += await this.pump(b);
      } catch (e) {
        this.log("falha ao alimentar casa de teste", { brandId: b.brandId, error: (e as Error).message.slice(0, 200) });
      }
    }
    return { brands: brands.length, seeded, live };
  }
}

export async function runTrialFeeder(o: TrialFeederOptions & { intervalSec?: number }): Promise<void> {
  const feeder = new TrialFeeder(o);
  const interval = Math.max(10, o.intervalSec ?? 60) * 1000;
  let stop = false;
  process.on("SIGTERM", () => (stop = true));
  process.on("SIGINT", () => (stop = true));
  o.log?.("alimentador de testes gratis iniciado", { api: o.apiBase, intervaloSeg: interval / 1000 });
  while (!stop) {
    try {
      const r = await feeder.tick();
      if (r.seeded || r.live) o.log?.("ciclo", r);
    } catch (e) {
      o.log?.("API indisponivel para o alimentador", { error: (e as Error).message.slice(0, 200) });
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}
