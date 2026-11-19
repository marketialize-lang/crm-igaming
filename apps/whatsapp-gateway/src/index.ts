/** Exportacoes publicas do gateway (para a API e para testes). */
export * from "./contract.js";
export { Gateway, type SendOutcome, type GatewayDeps } from "./gateway.js";
export { evaluate, matchKeyword, normalizeKeyword, effectiveOptOut, SERVICE_WINDOW_MS } from "./policy.js";
export { route } from "./router.js";
export { MemoryStore, RedisStore, type Store } from "./store.js";
export { deriveKeys, encryptSecret, decryptSecret, personKey, verifyMetaSignature } from "./crypto.js";
export { INTERNAL_QUEUES, safeJobId } from "./queues.js";
