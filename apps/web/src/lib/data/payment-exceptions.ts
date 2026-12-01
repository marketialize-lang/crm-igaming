import { qs, req } from "./http";

export type PaymentException = {
  brandId: string; brandName: string; playerId: string; transactionId: string;
  kind: "deposit_pending" | "withdrawal_delayed" | "chargeback"; transactionStatus: string;
  amount: string | null; currency: string | null; method: string | null; gateway: string | null;
  reason: string | null; firstSeenAt: string; dueAt: string; status: "open" | "in_progress" | "resolved" | "dismissed";
  owner: string | null; resolutionNote: string | null; updatedAt: string | null; source: string;
};
export const paymentExceptionsApi = {
  list: (q: { brandId?: string; gateway?: string; source?: string; kind?: string; status?: string }) => req<{ items: PaymentException[] }>("GET", "/money/payment-exceptions" + qs(q)),
  update: (item: PaymentException, body: { status?: string; owner?: string | null; resolution?: string | null }) => req("PATCH", `/money/payment-exceptions/${item.brandId}/${item.kind}/${encodeURIComponent(item.transactionId)}`, body),
  settings: (brandId: string) => req<{ withdrawalHours: number }>("GET", `/money/payment-exceptions/${brandId}/settings`),
  putSettings: (brandId: string, withdrawalHours: number) => req<{ withdrawalHours: number }>("PUT", `/money/payment-exceptions/${brandId}/settings`, { withdrawalHours }),
};
