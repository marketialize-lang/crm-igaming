/** Exportacoes publicas do servico Meta CAPI (para a API e para testes). */
export * from "./contract.js";
export { CapiService, backoffMs, type SendOutcome, type CapiServiceDeps, type JobMeta } from "./service.js";
export { buildMetaEvents, buildUserData, mapEventNames, normalizeEmail, normalizePhoneForMeta, normalizeName, externalId, fbcFromFbclid, type MetaServerEvent } from "./payload.js";
export { suppressionReason, possiblyMinor } from "./policy.js";
export { MemoryStore, RedisStore, type Store } from "./store.js";
export { GraphProvider, classifyGraphError, graphUrl, GRAPH_BASE } from "./providers/graph.js";
export { SimulatedCapiProvider, validateMetaEvent } from "./providers/simulated.js";
export { CapiError, type CapiProvider } from "./providers/types.js";
export { deriveEncKey, encryptSecret, decryptSecret } from "./crypto.js";
export { safeJobId, makeLogEmitter } from "./queues.js";
