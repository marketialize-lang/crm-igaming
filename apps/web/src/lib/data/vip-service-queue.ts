import { qs, req } from "./http";

export type VipServiceItem = {
  id: string; brandId: string; brandName: string; playerId: string; playerName: string | null; valueTier: string | null;
  earlyWhale: boolean; selfExcluded: boolean; rgLevel: number; kind: "service" | "payment"; transactionId: string | null;
  title: string; paymentKind: "deposit" | "withdrawal" | "chargeback" | null; status: "open" | "in_progress" | "resolved" | "dismissed"; owner: string | null; resolution: string | null;
  createdAt: string; updatedAt: string; dueAt: string; slaHours: number; accountSituation: string;
  whatsappConsent: boolean; emailConsent: boolean; smsConsent: boolean; offerBlockedByResponsibleGaming: boolean;
};
export type VipPlayer = { id: string; brandId: string; name: string | null; valueTier: string | null; earlyWhale: boolean };
export type VipOfferChannel = "whatsapp" | "email" | "sms";
export const vipServiceQueueApi = {
  list: (q: { brandId?: string; status?: string }) => req<{ items: VipServiceItem[]; vipPlayers: VipPlayer[] }>("GET", "/money/vip-service-queue" + qs(q)),
  create: (body: { brandId: string; playerId: string; title: string }) => req<{ id: string }>("POST", "/money/vip-service-queue", body),
  offer: (itemId: string, body: { channel: VipOfferChannel; text: string; title: string }) => req<{ id: string; status: "sugerida" }>("POST", `/money/vip-service-queue/${itemId}/offer`, body),
  update: (item: VipServiceItem, body: { status?: string; owner?: string | null; resolution?: string | null }) => req("PATCH", `/money/vip-service-queue/${item.id}`, body),
  settings: (brandId: string) => req<{ ouro: number; diamante: number }>("GET", `/money/vip-service-queue/${brandId}/settings`),
  putSettings: (brandId: string, body: { ouro: number; diamante: number }) => req<{ ouro: number; diamante: number }>("PATCH", `/money/vip-service-queue/${brandId}/settings`, body),
};
