import { randomUUID } from "node:crypto";
import type { AccountConfig, GatewayEvent, SendRequest } from "../contract.js";
import { deriveKeys, personKey } from "../crypto.js";
import { Gateway } from "../gateway.js";
import { SimulatedProvider } from "../providers/simulated.js";
import type { Provider, ProviderContext, ProviderEvent } from "../providers/types.js";
import { MemoryStore } from "../store.js";

export const TENANT = "11111111-1111-4111-8111-111111111111";
export const BRAND = "22222222-2222-4222-8222-222222222222";
export const MASTER = Buffer.alloc(32, 7).toString("base64");
export const KEYS = deriveKeys(MASTER);

export function account(over: Partial<AccountConfig> = {}): AccountConfig {
  return {
    id: over.id ?? "acc-a",
    tenantId: TENANT,
    brandId: BRAND,
    provider: "simulated",
    label: "Numero A",
    phoneNumber: "+5511900000001",
    enabled: true,
    dailyLimit: 250,
    agentIds: [],
    simulated: { deliverRate: 1, readRate: 1, replyRate: 0, optOutRate: 0, failRate: 0, latencyMs: 2, seed: 42 },
    ...over,
  } as AccountConfig;
}

export type RequestOverrides = Partial<Omit<SendRequest, "recipient">> & { recipient?: Partial<SendRequest["recipient"]> };

export function request(over: RequestOverrides = {}): SendRequest {
  const { recipient, ...rest } = over;
  return {
    requestId: rest.requestId ?? randomUUID(),
    tenantId: TENANT,
    brandId: BRAND,
    playerId: "p1",
    category: "marketing",
    message: { kind: "text", text: "Oi {nome}", previewUrl: false },
    createdAt: new Date().toISOString(),
    ...rest,
    recipient: {
      phone: "+5511988887777",
      timezone: "America/Sao_Paulo",
      optInWhatsapp: true,
      selfExcluded: false,
      riskLocked: false,
      isMinor: false,
      ageVerified: true,
      optedOutAt: null,
      assignedAccountId: null,
      ...(recipient ?? {}),
    },
  } as SendRequest;
}

/** 15:00 UTC = 12:00 em Sao Paulo (fora do silencio). */
export const NOON_SP = new Date("2026-11-18T15:00:00Z");

export function harness(opts: { now?: () => Date; extraProviders?: [string, Provider][] } = {}) {
  const store = new MemoryStore();
  const events: GatewayEvent[] = [];
  const providers = new Map<string, Provider>();
  let gw: Gateway;
  const ctx: ProviderContext = {
    emit: (e: ProviderEvent) => {
      void gw.handleProviderEvent(e);
    },
    decrypt: (s) => s,
    log: () => {},
  };
  const sim = new SimulatedProvider(ctx);
  providers.set("simulated", sim);
  for (const [k, p] of opts.extraProviders ?? []) providers.set(k, p);
  gw = new Gateway({ store, providers, emit: async (e) => void events.push(e), personKey: (t, p) => personKey(t, p, KEYS.person), now: opts.now ?? (() => NOON_SP) });
  return { gw, store, events, sim, ctx, providers };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
