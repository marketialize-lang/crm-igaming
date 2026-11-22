/**
 * Provedor SIMULADO (demo e testes): nao fala com a Meta. Responde como a Conversions API e confere o que a Meta
 * confere: campos de pessoa com hash SHA-256, value/currency em compra, event_time ate 7 dias, user agent em web.
 * Com `simulated.failRate` gera erros temporarios para exercitar a retentativa.
 */
import { randomUUID } from "node:crypto";
import { META_MAX_BATCH, META_MAX_EVENT_AGE_MS } from "../contract.js";
import type { MetaServerEvent } from "../payload.js";
import { CapiError, type CapiBatchInput, type CapiBatchResult, type CapiProvider } from "./types.js";

const HEX64 = /^[0-9a-f]{64}$/;
const HASHED = ["em", "ph", "external_id", "country", "fn", "ln"] as const;

class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x2545f491;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** Erro de dados de UM evento, como a Meta apontaria. null = ok. */
export function validateMetaEvent(e: MetaServerEvent, nowMs: number): string | null {
  for (const k of HASHED) {
    const v = e.user_data[k];
    if (v && !v.every((x) => HEX64.test(x))) return `user_data.${k} sem hash SHA-256`;
  }
  if (!e.event_id) return "event_id ausente";
  if (nowMs - e.event_time * 1000 > META_MAX_EVENT_AGE_MS) return "event_time com mais de 7 dias";
  if (e.action_source === "website" && (!e.user_data.client_user_agent || !e.event_source_url)) return "evento web sem client_user_agent/event_source_url";
  if (e.event_name === "Purchase" && (!e.custom_data || !Number.isFinite(e.custom_data.value) || !/^[A-Z]{3}$/.test(e.custom_data.currency))) return "Purchase sem value/currency";
  return null;
}

export class SimulatedCapiProvider implements CapiProvider {
  readonly kind = "simulated" as const;
  private rngs = new Map<string, Rng>();
  /** Ultimos lotes recebidos (para a demo e os testes). */
  readonly received: { pixelId: string; testEventCode?: string; events: MetaServerEvent[] }[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  async sendBatch(input: CapiBatchInput): Promise<CapiBatchResult> {
    const cfg = { failRate: 0, latencyMs: 0, ...input.pixel.simulated };
    const key = input.pixel.brandId;
    let rng = this.rngs.get(key);
    if (!rng) this.rngs.set(key, (rng = new Rng(input.pixel.simulated?.seed ?? 42)));
    if (cfg.latencyMs) await new Promise((r) => setTimeout(r, cfg.latencyMs));
    const trace = `sim.${randomUUID()}`;
    if (input.events.length > META_MAX_BATCH) return { ok: false, error: new CapiError("mais de 1000 eventos", "100", "data", undefined, trace) };
    if (rng.next() < cfg.failRate) return { ok: false, error: new CapiError("erro temporario simulado", "2", "transient", 1000, trace) };
    const now = this.now().getTime();
    for (const e of input.events) {
      const bad = validateMetaEvent(e, now);
      if (bad) return { ok: false, error: new CapiError(`Invalid parameter: ${bad}`, "100", "data", undefined, trace) };
    }
    this.received.push({ pixelId: input.pixel.pixelId, testEventCode: input.testEventCode, events: input.events });
    if (this.received.length > 500) this.received.shift();
    return { ok: true, eventsReceived: input.events.length, fbtraceId: trace, messages: [] };
  }
}
