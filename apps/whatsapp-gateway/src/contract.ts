/**
 * O contrato API <-> gateway agora mora em @crm/shared (packages/shared/src/whatsapp.ts).
 * Este arquivo so reexporta, com os nomes curtos usados dentro do gateway.
 */
import type { GatewayEvent as SharedGatewayEvent } from "@crm/shared/browser";
export * from "@crm/shared/browser";
export { WA_QUEUES as QUEUES, WA_CATEGORIES as CATEGORIES } from "@crm/shared/browser";

/**
 * W-5 (A2): a conversa com a pessoa passou de um numero DESLIGADO/REMOVIDO pelo dono para outro numero conectado da
 * mesma casa. Ainda nao existe no contrato de @crm/shared (pedido feito ao responsavel pela API); a API atual registra o
 * eventId em wa_event_log e ignora o tipo, sem erro. Sem celular: so ids.
 */
export interface ConversationTransferredEvent {
  type: "conversation.transferred";
  eventId: string;
  at: string;
  tenantId: string;
  brandId: string;
  playerId: string;
  requestId: string;
  fromAccountId: string;
  toAccountId: string;
  /** "disabled" = numero desligado pelo dono; "removed" = numero removido. */
  reason: "disabled" | "removed";
}

/** Eventos que o gateway publica em wa-events. */
export type GatewayEvent = SharedGatewayEvent | ConversationTransferredEvent;
