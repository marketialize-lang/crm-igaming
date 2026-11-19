/**
 * O contrato API <-> gateway agora mora em @crm/shared (packages/shared/src/whatsapp.ts).
 * Este arquivo so reexporta, com os nomes curtos usados dentro do gateway.
 */
export * from "@crm/shared/browser";
export { WA_QUEUES as QUEUES, WA_CATEGORIES as CATEGORIES } from "@crm/shared/browser";
