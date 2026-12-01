/** Cliente do modulo FINANCEIRO (gestao gerencial). Formatos em docs/FINANCEIRO.md. */
import { req, qs, BASE } from "@/lib/data/http";

export type Dir = "in" | "out";
export type EntryStatus = "open" | "partial" | "overdue" | "paid" | "canceled";
export interface FinCategory { id: string; code: string; name: string; names: Record<string, string>; kind: "revenue" | "cost" | "expense"; systemKey: string | null; active: boolean; sort: number }
export interface FinCostCenter { id: string; name: string; kind: string; brandId: string | null; brandName: string | null; country: string | null; active: boolean }
export interface FinAccount { id: string; name: string; kind: string; currency: string; openingBalance: string; openingDate: string; brandId: string | null; active: boolean }
export interface FinParty { id: string; name: string; kind: string; document: string | null; note: string | null; active: boolean }
export interface FinLists { categories: FinCategory[]; costCenters: FinCostCenter[]; accounts: FinAccount[]; parties: FinParty[] }
export interface FinEntry {
  id: string; direction: Dir; description: string; categoryId: string; categoryName: string; categoryNames: Record<string, string>; costCenterName: string | null; partyName: string | null;
  currency: string; amount: string; amountBase: string; competenceDate: string; dueDate: string | null; paidAmount: string; remaining: string; status: EntryStatus; source: string | null;
  sourceRef: Record<string, unknown>; installmentNo: number | null; installmentsTotal: number | null; notes: string | null; attachmentUrl: string | null; accountId: string | null;
}
export interface FinConfig { sources: Record<"game" | "payroll" | "influencers" | "team" | "messages", boolean>; alertDays: number; payrollDueDays: number; influencerDueDays: number; horizonDays: number; includeWithdrawalForecast: boolean }
export interface DreLine { categoryId: string; code: string; name: string; amount: number }
export interface Dre { revenue: DreLine[]; costs: DreLine[]; expenses: DreLine[]; totals: { revenue: number; costs: number; grossProfit: number; expenses: number; netProfit: number; marginPct: number | null } }
export interface CfRow { bucket: string; realizedIn: number; realizedOut: number; forecastIn: number; forecastOut: number; withdrawals: number; net: number; balance: number }
export interface Cmp { current: number; previous: number; delta: number; deltaPct: number | null }
export interface ReconLine { id: string; date: string; description: string; amount: string; status: string; suggestions: { kind: "entry" | "settlement"; id: string; score: number; description: string; date: string; amount: string }[] }
export interface ProviderMapping { id: string; provider: string; paymentMethod: string; columns: Record<string, string>; delimiter: string; toleranceMinutes: number; hasWebhookSecret: boolean; hasApiSecret: boolean; webhookId: string; webhookPath: string; pollUrl: string | null; pollIntervalSeconds: number | null; apiAuthHeader: string; adapterConfig: Record<string, unknown> | null }
export interface ProviderReconItem { id: string; provider: string; rowNumber: number; providerTransactionId: string | null; transactionId: string | null; statementDate: string | null; statementAmount: string | null; statementCurrency: string | null; statementFee: string | null; providerStatus: string | null; crmAmount: string | null; crmCurrency: string | null; expectedFee: string | null; issue: string; status: string; resolutionNote: string | null }

export const fin = {
  config: () => req<{ config: FinConfig; baseCurrency: string; disclaimer: Record<string, string> }>("GET", "/finance/config"),
  setConfig: (b: Partial<FinConfig> | { sources: Partial<FinConfig["sources"]> }) => req<{ config: FinConfig }>("PUT", "/finance/config", b),
  lists: () => req<FinLists>("GET", "/finance/lists"),
  save: (kind: "categories" | "cost-centers" | "accounts" | "parties", id: string | null, b: unknown) => req<{ id: string }>(id ? "PUT" : "POST", `/finance/${kind}${id ? "/" + id : ""}`, b),
  summary: () => req<{ baseCurrency: string; period: string; month: Dre["totals"]; trend: { month: string; revenue: number; netProfit: number }[]; payables: { count: number; totalBase: number }; receivables: { count: number; totalBase: number };
    cash: { totalBase: number; accounts: { id: string; name: string; currency: string; balance: number; balanceBase: number | null }[] }; alerts: { overdue: number; dueSoon: number; alertDays: number }; lastClosedPeriod: string | null }>("GET", "/finance/summary"),
  alerts: () => req<{ overdue: FinEntry[]; dueSoon: FinEntry[]; alertDays: number }>("GET", "/finance/alerts"),
  entries: (p: Record<string, unknown>) => req<{ items: FinEntry[]; total: number; totalBase: string; remainingBase: string; baseCurrency: string }>("GET", `/finance/entries${qs(p)}`),
  addEntry: (b: unknown) => req<{ ids: string[] }>("POST", "/finance/entries", b),
  settle: (id: string, b: unknown) => req<{ remaining: string }>("POST", `/finance/entries/${id}/settle`, b),
  cancel: (id: string) => req<{ ok: true }>("POST", `/finance/entries/${id}/cancel`, {}),
  addRecurrence: (b: unknown) => req<{ id: string; generated: number }>("POST", "/finance/recurrences", b),
  recurrences: () => req<{ id: string; description: string; amount: string; currency: string; frequency: string; intervalN: number; startDate: string; endDate: string | null; active: boolean }[]>("GET", "/finance/recurrences"),
  patchRecurrence: (id: string, b: unknown) => req<{ ok: true }>("PUT", `/finance/recurrences/${id}`, b),
  cashflow: (p: Record<string, unknown>) => req<{ baseCurrency: string; openingBalance: number; closingBalance: number; series: CfRow[]; totals: Record<string, number>; includeWithdrawalForecast: boolean }>("GET", `/finance/cashflow${qs(p)}`),
  balances: () => req<{ baseCurrency: string; totalBase: number; accounts: { id: string; name: string; currency: string; balance: number; balanceBase: number | null }[] }>("GET", "/finance/balances"),
  dre: (p: Record<string, unknown>) => req<{ baseCurrency: string; from: string; to: string; months: { month: string; dre: Dre }[]; total: Dre;
    compare: { period: string; previousPeriod: string; lines: { kind: string; code: string; name: string; current: number; previous: number; delta: number; deltaPct: number | null }[]; totals: Record<string, Cmp> };
    split: { key: string; label: string; dre: Dre }[] | null }>("GET", `/finance/dre${qs(p)}`),
  bva: (p: Record<string, unknown>) => req<{ period: string; baseCurrency: string; lines: { categoryId: string; code: string; name: string; names: Record<string, string>; kind: string; budget: number; actual: number; diff: number; diffPct: number | null }[]; totals: { budgetNet: number; actualNet: number } }>("GET", `/finance/budget-vs-actual${qs(p)}`),
  budgets: (period: string) => req<{ id: string; categoryId: string; costCenterId: string | null; amountBase: string }[]>("GET", `/finance/budgets${qs({ period })}`),
  putBudgets: (b: unknown) => req<{ ok: true }>("PUT", "/finance/budgets", b),
  periods: () => req<{ closed: { period: string; closedAt: string }[]; events: { period: string; action: string; reason: string | null; by: string | null; at: string }[] }>("GET", "/finance/periods"),
  closePeriod: (p: string) => req<{ ok: true }>("POST", `/finance/periods/${p}/close`, {}),
  reopenPeriod: (p: string, reason: string) => req<{ ok: true }>("POST", `/finance/periods/${p}/reopen`, { reason }),
  sync: (b: object = {}) => req<{ result: Record<string, Record<string, number>> }>("POST", "/finance/sync", b),
  reconImport: (b: unknown) => req<{ imported: number; duplicates: number; rejected: number }>("POST", "/finance/recon/import", b),
  reconLines: (accountId: string, status: string) => req<{ counts: Record<string, number>; items: ReconLine[] }>("GET", `/finance/recon/lines${qs({ accountId, status })}`),
  reconMatch: (id: string, b: unknown) => req<{ settlementId: string }>("POST", `/finance/recon/lines/${id}/match`, b),
  reconSet: (id: string, what: "ignore" | "unmatch") => req<{ ok: true }>("POST", `/finance/recon/lines/${id}/${what}`, {}),
  reconAuto: (accountId: string) => req<{ matched: number; pending: number }>("POST", "/finance/recon/auto", { accountId }),
  providerMappings: (accountId: string) => req<ProviderMapping[]>("GET", `/finance/recon/providers${qs({ accountId })}`),
  saveProviderMapping: (b: unknown) => req<{ id: string; webhookSecret?: string; apiSecret?: string; webhookPath: string }>("PUT", "/finance/recon/providers", b),
  importProvider: (b: unknown) => req<{ imported: number; rejected: number; issues: number; byType: Record<string, number> }>("POST", "/finance/recon/providers/import", b),
  providerReconItems: (accountId: string, status: string) => req<{ items: ProviderReconItem[]; counts: { issue: string; status: string; count: number }[] }>("GET", `/finance/recon/providers/items${qs({ accountId, status })}`),
  resolveProviderRecon: (id: string, note: string) => req<{ ok: true }>("POST", `/finance/recon/providers/items/${id}/resolve`, { note }),
};
export const finExport = (p: Record<string, unknown>) => `${BASE}/finance/export${qs(p)}`;
export const n2 = (v: number | string | null | undefined, cur?: string) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? " " + cur : ""}`);
export const catName = (c: { name: string; names?: Record<string, string> | null }, locale: string) => c.names?.[locale] || c.name;
