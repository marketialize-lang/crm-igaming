"use client";
/**
 * Fase 3 — influenciadores, acordos, extratos, Pixel da Meta e configuracoes do dono. So API real (rotas em apps/api/README.md;
 * tipos em @crm/shared). No modo demonstracao (mock) as chamadas falham e as telas mostram "indisponivel".
 */
import type {
  CapiLogEntry,
  CapiLogStatus,
  CommissionStatement,
  CommissionStatementStatus,
  CommissionSummary,
  Deal,
  DealTerms,
  Influencer,
  InfluencerDetail,
  InfluencerListItem,
  InfluencerSaved,
  InfluencerStatus,
  MetaPixelConfig,
  Paginated,
  QualityScore,
} from "@crm/shared/browser";
import { BASE, qs, req } from "./http";

export type { CapiLogEntry, CommissionStatement, Deal, DealTerms, Influencer, InfluencerDetail, InfluencerListItem, MetaPixelConfig, QualityScore };

export interface RankingItem {
  influencer: { id: string; refId: string; name: string; status: InfluencerStatus };
  brandId: string;
  cadastros: number;
  ftds: number;
  conversao: number | null;
  taxaSegundoDeposito: number | null;
  retencaoD7: number | null;
  retencaoD30: number | null;
  depositadoBase: string;
  ngr: string | null;
  comissao: string | null;
  moedaAcordo: string | null;
  custoPorFtd: string | null;
  roi: number | null;
  selo: QualityScore | null;
}
export type RankingSort = "ngr" | "comissao" | "depositado" | "ftds" | "cadastros";
export interface UnknownRef {
  brandId: string;
  refId: string;
  players: number;
  ftds: number;
  firstSeen: string;
  lastSeen: string;
}
export interface InfluencerLink {
  id: string;
  subId: string;
  url: string;
  shortUrl: string | null;
  coupon: string | null;
  clicks: number;
  players: number;
  ftds: number;
  active?: boolean;
  createdAt?: string | null;
}
export interface InfluencerOverview {
  influencer: { id: string; refId: string; name: string; status: InfluencerStatus; brandId: string; parentId: string | null };
  period: string;
  cards: { cadastros: number; ftds: number; segundosDepositos: number; jogadores: number; ngr: string | null; comissao: string | null; moeda: string; previa: boolean | null; selo: QualityScore | null };
  daily: { day: string; cadastros: number; ftds: number }[];
  temperature: Record<string, number>;
  links: { subId: string; clicks: number; jogadores: number; ftds: number }[];
  statements: { id: string; number: string; period: string; currency: string; total: string; status: CommissionStatementStatus }[];
  currentDeal: Deal | null;
  children: { id: string; refId: string; name: string; status: InfluencerStatus; jogadores: number; ftds: number; depositadoBase: string }[];
}
export interface FraudCase {
  playerId: string;
  externalId: string;
  phoneMasked: string | null;
  influencer: { id: string; refId: string; name: string } | null;
  signals: { tipo?: string; type?: string; detalhe?: string; [k: string]: unknown }[] | Record<string, unknown>;
  openedAt: string | null;
  firstDepositAt: string | null;
  decision: "confirmar" | "descartar" | null;
  decidedAt: string | null;
  note: string | null;
}
export interface PeriodsResponse {
  open: { period: string; autoCloseOn: string };
  closed: { period: string; closedAt: string | null; auto: boolean; statements: number; byStatus: Record<"pendente" | "aprovado" | "pago" | "contestado", number>; totals: Record<string, string> }[];
}
export interface PeriodStatementItem {
  id: string | null;
  number: string | null;
  influencer: { id: string; refId: string; name: string };
  currency: string;
  total: string;
  status: CommissionStatementStatus;
  hash: string | null;
  resumo: CommissionSummary;
  quality: QualityScore | null;
}
export interface PeriodStatements {
  period: string;
  status: "aberto" | "fechado";
  closedAt: string | null;
  items: PeriodStatementItem[];
}
export interface PixelHealthWindow {
  enviado: number;
  erro: number;
  retentando: number;
  suprimido: Record<string, number>;
  taxaSucesso: number | null;
}
export interface PixelHealth {
  brandId: string;
  h24: PixelHealthWindow;
  d7: PixelHealthWindow;
  ultimoErro: { at: string | null; motivo: string | null; errorCode: string | null; eventName: string | null } | null;
}
export interface PixelInput {
  enabled: boolean;
  provider?: "graph" | "simulated";
  pixelId: string;
  accessToken?: string;
  apiVersion?: string;
  testEventCode?: string | null;
  modoTeste: boolean;
  exigirConsentimentoAds: boolean;
  aceiteBaseLegal?: boolean;
  frescorMinutos: number;
  websiteUrl?: string | null;
  eventMap?: Partial<MetaPixelConfig["eventMap"]>;
}
export interface TenantSettings {
  security: { require2faForAdmins: boolean };
  messaging: { dailyLimitPerPerson: number };
}
export interface InfluencerInput {
  brandId: string;
  name: string;
  publicName?: string;
  refId?: string;
  socials: { network: string; handle: string }[];
  country?: string;
  language?: string;
  contact?: string;
  parentId?: string | null;
  status: InfluencerStatus;
  currency?: string;
  notes?: string;
  deal?: { startsOn: string; currency: string; terms: DealTerms };
}

function download(path: string) {
  const a = document.createElement("a");
  a.href = BASE + path;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export interface SharedInfluencerStatement {
  brandName: string;
  period: string;
  latestPeriod: string;
  players: number;
  depositors: number;
  commission: { amount: string; currency: string; status: "pending" | "approved" | "paid" | "contested" } | null;
  playerCodes: string[];
  pageSize: number;
}

export const f3 = {
  statementLink: (id: string) => req<{ expiresAt: string | null }>("GET", `/influencers/${id}/statement-link`),
  createStatementLink: (id: string, days: number) => req<{ token: string; expiresAt: string }>("POST", `/influencers/${id}/statement-link`, { days }),
  revokeStatementLink: (id: string) => req<void>("DELETE", `/influencers/${id}/statement-link`),
  // ---------- influenciadores
  listInfluencers: (p: { brandId?: string; status?: string; q?: string; parentId?: string }) => req<InfluencerListItem[]>("GET", `/influencers${qs(p)}`),
  getInfluencer: (id: string) => req<InfluencerDetail>("GET", `/influencers/${id}`),
  createInfluencer: (b: InfluencerInput) => req<InfluencerSaved>("POST", "/influencers", b),
  updateInfluencer: (id: string, b: Partial<InfluencerInput>) => req<InfluencerSaved>("PATCH", `/influencers/${id}`, b),
  overview: (id: string, period?: string) => req<InfluencerOverview>("GET", `/influencers/${id}/overview${qs({ period })}`),
  unknownRefs: (brandId?: string) => req<UnknownRef[]>("GET", `/influencers/unknown-refs${qs({ brandId })}`),
  ranking: (p: { brandId?: string; period?: string; sort?: RankingSort }) => req<{ period: string; sort: string; items: RankingItem[] }>("GET", `/influencers/ranking${qs({ ...p, brandId: p.brandId ?? "all" })}`),
  quality: (brandId: string) => req<(QualityScore & { influencerId?: string })[]>("GET", `/brands/${brandId}/influencers/quality`),
  // acordos
  deals: (id: string) => req<Deal[]>("GET", `/influencers/${id}/deals`),
  addDeal: (id: string, d: { startsOn: string; currency: string; terms: DealTerms }) => req<Deal>("POST", `/influencers/${id}/deals`, d),
  previewDeal: (id: string, d: { currency: string; terms: DealTerms; period?: string }) =>
    req<{ period: string; currency: string; total: string; resumo: CommissionSummary }>("POST", `/influencers/${id}/deals/preview`, d),
  // links e entregas
  links: (id: string) => req<InfluencerLink[]>("GET", `/influencers/${id}/links`),
  addLink: (id: string, b: { subId: string; baseUrl?: string; coupon?: string; shorten?: boolean }) => req<InfluencerLink>("POST", `/influencers/${id}/links`, b),
  addDelivery: (id: string, b: { day: string; amount?: string; ref?: string }) => req("POST", `/influencers/${id}/deliveries`, b),
  relinkPlayer: (playerId: string, b: { influencerId: string | null; subId?: string; reason: string }) => req("POST", `/players/${playerId}/influencer`, b),
  // fraude
  fraudCases: (brandId: string, status: "aberto" | "confirmado" | "descartado" | "todos" = "aberto") => req<FraudCase[]>("GET", `/brands/${brandId}/influencers/fraud-cases${qs({ status })}`),
  decideFraud: (playerId: string, decision: "confirmar" | "descartar", note?: string) => req("POST", `/influencers/fraud-cases/${playerId}/decision`, { decision, note }),

  // ---------- comissao: periodos e extratos
  periods: (brandId: string) => req<PeriodsResponse>("GET", `/brands/${brandId}/commission/periods`),
  periodStatements: (brandId: string, period: string) => req<PeriodStatements>("GET", `/brands/${brandId}/commission/periods/${period}`),
  closePeriod: (brandId: string, period: string) => req("POST", `/brands/${brandId}/commission/periods/${period}/close`),
  payoutsCsv: (brandId: string, period: string) => download(`/brands/${brandId}/commission/periods/${period}/payouts.csv`),
  influencerStatement: (id: string, period: string) => req<CommissionStatement>("GET", `/influencers/${id}/statements/${period}`),
  statement: (id: string) => req<CommissionStatement>("GET", `/commission/statements/${id}`),
  verifyStatement: (id: string) => req<{ hash: string; storedHashOk: boolean; recomputedHash: string; matches: boolean }>("GET", `/commission/statements/${id}/verify`),
  statementCsv: (id: string) => download(`/commission/statements/${id}/export.csv`),
  approve: (id: string) => req<CommissionStatement>("POST", `/commission/statements/${id}/approve`),
  pay: (id: string, b: { method: string; reference: string; amount?: string; paidAt?: string; attachmentUrl?: string }) => req<CommissionStatement>("POST", `/commission/statements/${id}/pay`, b),
  contest: (id: string, comment: string) => req<CommissionStatement>("POST", `/commission/statements/${id}/contest`, { comment }),
  resolve: (id: string, comment: string) => req<CommissionStatement>("POST", `/commission/statements/${id}/resolve`, { comment }),
  contestSharedStatement: (token: string, period: string, comment: string) => req<{ ok: true; status: "contestado" }>("POST", "/shared/influencer-statement/contest", { token, period, comment }),

  // ---------- Pixel da Meta
  pixel: (brandId: string) => req<MetaPixelConfig>("GET", `/brands/${brandId}/pixel`),
  savePixel: (brandId: string, b: PixelInput) => req<MetaPixelConfig>("PUT", `/brands/${brandId}/pixel`, b),
  testPixel: (brandId: string, source: "cadastro" | "deposito") => req("POST", `/brands/${brandId}/pixel/test`, { source }),
  pixelLog: (brandId: string, p: { status?: CapiLogStatus; teste?: "0" | "1"; cursor?: string | null; limit?: number }) => req<Paginated<CapiLogEntry>>("GET", `/brands/${brandId}/pixel/log${qs(p)}`),
  resendPixel: (brandId: string, logId: string) => req("POST", `/brands/${brandId}/pixel/log/${logId}/resend`),
  pixelHealth: (brandId: string) => req<PixelHealth>("GET", `/brands/${brandId}/pixel/health`),

  // ---------- configuracoes do dono
  tenantSettings: () => req<TenantSettings>("GET", "/tenant/settings"),
  saveTenantSettings: (b: Partial<{ security: Partial<TenantSettings["security"]>; messaging: Partial<TenantSettings["messaging"]> }>) => req<TenantSettings>("PATCH", "/tenant/settings", b),
};

/** Erro de modulo nao licenciado (403 module_not_licensed): mostra o recurso bloqueado em vez de erro. */
export function isModuleLocked(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { code?: string }).code === "module_not_licensed";
}
