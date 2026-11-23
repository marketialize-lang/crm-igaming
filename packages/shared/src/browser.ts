/**
 * Entrada para o navegador (painel): tudo do @crm/shared exceto o que depende de node:crypto (assinatura HMAC e crypto.ts).
 * Uso: import { ... } from "@crm/shared/browser";
 */
export * from "./events.js";
export * from "./temperature.js";
export * from "./api.js";
export * from "./influencers.js";
export * from "./phone.js";
export * from "./whatsapp.js";
export * from "./whatsapp-bm.js";
export * from "./whatsapp-cost.js";
