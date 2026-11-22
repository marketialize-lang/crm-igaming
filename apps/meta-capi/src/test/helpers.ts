import { randomUUID } from "node:crypto";
import type { CapiLogEvent, CapiSendRequestInput, PixelConfig } from "../contract.js";
import { pixelConfigSchema } from "../contract.js";
import { decryptSecret, deriveEncKey, encryptSecret } from "../crypto.js";
import { SimulatedCapiProvider } from "../providers/simulated.js";
import type { CapiProvider } from "../providers/types.js";
import { CapiService } from "../service.js";
import { MemoryStore } from "../store.js";

export const TENANT = "11111111-1111-4111-8111-111111111111";
export const BRAND = "22222222-2222-4222-8222-222222222222";
export const MASTER = Buffer.alloc(32, 9).toString("base64");
export const ENC = deriveEncKey(MASTER);
export const NOW = new Date("2026-11-18T15:00:00Z");
export const TOKEN = "EAAB-token-de-teste-nao-real";

export function pixel(over: Partial<PixelConfig> = {}): PixelConfig {
  return pixelConfigSchema.parse({
    tenantId: TENANT,
    brandId: BRAND,
    enabled: true,
    provider: "simulated",
    pixelId: "123456789012345",
    accessTokenEnc: encryptSecret(TOKEN, ENC),
    testEventCode: "TEST12345",
    websiteUrl: "https://casa.example/",
    ...over,
  });
}

let seq = 0;
export function request(over: Omit<Partial<CapiSendRequestInput>, "event"> & { event?: Partial<CapiSendRequestInput["event"]> } = {}): CapiSendRequestInput {
  const { event, ...rest } = over;
  const eventId = event?.eventId ?? `dep-${++seq}`;
  return {
    requestId: `${BRAND}:${eventId}`,
    tenantId: TENANT,
    brandId: BRAND,
    playerId: "p-interno-1",
    externalPlayerId: "casa-123",
    source: "deposito",
    user: {
      email: "  Joao.Silva@Example.COM ",
      phone: "+55 11 98888-7777",
      country: "BR",
      name: "João da Silva",
      ip: "203.0.113.10",
      userAgent: "Mozilla/5.0 (teste)",
      fbp: "fb.1.1700000000000.111",
      fbclid: "IwAR-clique",
      registeredAt: "2026-11-18T14:00:00Z",
    },
    flags: { birthYear: 1990, selfExcluded: false, isMinor: false, consentAds: true },
    createdAt: "2026-11-18T14:59:00Z",
    ...rest,
    event: { eventId, occurredAt: "2026-11-18T14:58:00Z", receivedAt: "2026-11-18T14:58:30Z", depositSeq: 1, amount: "150.00", currency: "BRL", ...(event ?? {}) },
  };
}

export function harness(opts: { providers?: [string, CapiProvider][]; now?: () => Date; lingerMs?: number; maxBatch?: number } = {}) {
  const store = new MemoryStore(() => (opts.now ?? (() => NOW))().getTime());
  const logs: CapiLogEvent[] = [];
  const sim = new SimulatedCapiProvider(opts.now ?? (() => NOW));
  const providers = new Map<string, CapiProvider>([["simulated", sim], ...(opts.providers ?? [])]);
  const svc = new CapiService({ store, providers, emit: async (e) => void logs.push(e), decrypt: (s) => decryptSecret(s, ENC), now: opts.now ?? (() => NOW), batch: { lingerMs: opts.lingerMs ?? 5, maxBatch: opts.maxBatch } });
  return { svc, store, logs, sim };
}

export const uuid = randomUUID;
