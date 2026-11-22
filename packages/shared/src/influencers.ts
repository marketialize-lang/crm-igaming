/**
 * Fase 3 — tipos das respostas de influenciadores, comissao e Pixel da Meta, exatamente como a API (apps/api) devolve.
 * Dinheiro e percentuais trafegam como texto decimal ("0.30" = 30%). Datas ISO; dias "YYYY-MM-DD"; periodos "YYYY-MM".
 * So tipos: seguro para o navegador (sem node:crypto).
 */

export type InfluencerStatus = "ativo" | "pausado" | "encerrado";

/** Termos do acordo (= DealVersion do @crm/commission sem id/desde/moeda). */
export interface DealTerms {
  fixo?: { valor: string; periodicidade: "mes" | "entrega" };
  cpa?: {
    valor: string;
    minDepositosValor?: string;
    minDepositosQtd?: number;
    minApostaValida?: string;
    exigirKyc?: boolean;
    janelaQualificacaoDias?: number;
    carenciaDias?: number;
    janelaEstornoDias?: number;
    tetoPorPeriodo?: number;
  };
  revshare?: {
    pct?: string;
    faixas?: { ate: string | null; pct: string }[];
    carry: boolean;
    taxaAdminPct?: string;
    impostoPct?: string;
    custoBonus?: "concedido" | "cumprido";
  };
  minimo?: string;
  overridePct?: string;
}

/** Versao de acordo (GET/POST /influencers/:id/deals; `currentDeal` das outras respostas). */
export interface Deal {
  id: string;
  version: number;
  startsOn: string;
  currency: string;
  terms: DealTerms;
  createdAt: string | null;
}

/** Cadastro do influenciador (POST/PATCH /influencers; base de GET /influencers e GET /influencers/:id). */
export interface Influencer {
  id: string;
  brandId: string;
  refId: string;
  name: string;
  publicName: string | null;
  socials: { network: string; handle: string }[];
  country: string | null;
  language: string | null;
  parentId: string | null;
  status: InfluencerStatus;
  currency: string;
  notes: string | null;
  startsOn: string | null;
  endsOn: string | null;
  personKey: string | null;
  hasContact: boolean;
  /** So em GET /influencers/:id (descriptografado). */
  contact?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

/** Item de GET /influencers. */
export interface InfluencerListItem extends Influencer {
  players: number;
  ftds: number;
  depositedBase: string;
  currentDeal: Deal | null;
}

/** GET /influencers/:id. */
export interface InfluencerDetail extends Influencer {
  deals: Deal[];
  children: { id: string; refId: string; name: string; status: InfluencerStatus }[];
}

/** POST /influencers (201) e PATCH /influencers/:id. */
export interface InfluencerSaved extends Influencer {
  retroLinked: number;
  currentDeal?: Deal | null;
}

export type QualityBand = "verde" | "amarelo" | "vermelho" | "dados_insuficientes";

/** Selo de qualidade (GET /brands/:id/influencers/quality; `selo` do ranking; `quality` dos extratos do periodo). */
export interface QualityScore {
  nota: number | null;
  faixa: QualityBand;
  ftds: number;
  componentes: { segundoDeposito: number; retencaoD30: number; valor90d: number; fraude: number } | null;
  taxas: { segundoDeposito: number; retencaoD30: number; valor90dPorFtd: string; fraudePct: number; fraudeConfirmadaPct: number };
}

export type CommissionStatementStatus = "previa" | "pendente" | "aprovado" | "pago" | "contestado";
export type CommissionLineType = "cpa" | "revshare" | "override" | "minimo" | "ajuste" | "estorno" | "fixo";
export type CpaStatus = "aguardando_qualificacao" | "nao_qualificado" | "em_revisao" | "em_carencia" | "aprovavel" | "cancelada";

export interface CommissionSummary {
  ggr: string;
  bonus: string;
  chargebacks: string;
  taxaAdmin: string;
  imposto: string;
  ngr: string;
  ajustesNgr: string;
  carryAnterior: string;
  base: string;
  carryNovo: string;
  ftds: number;
  qualificados: number;
  fixo: string;
  cpa: string;
  revshare: string;
  override: string;
  calculada: string;
  complemento: string;
  estornos: string;
  total: string;
  baseOverride: string;
}

/** Jogador no extrato: nunca dado pessoal completo (so ID da casa e celular mascarado). */
export interface MaskedPlayerRef {
  externalId: string;
  phoneMasked: string | null;
}

export interface CommissionStatementLine {
  tipo: CommissionLineType;
  valor: string;
  descricao: string;
  playerId?: string;
  filhoId?: string;
  periodoRef?: string;
  player: MaskedPlayerRef | null;
  child: { refId: string; name: string } | null;
}

export interface CommissionStatementPlayer {
  playerId: string;
  status: CpaStatus;
  ftdEm?: string;
  qualificadoEm?: string;
  aprovavelEm?: string;
  conhecidoEm?: string;
  contadoEm?: string;
  naFilaDoTeto?: boolean;
  valor?: string;
  motivo?: string;
  gatilho?: { tipo: "fraude" | "chargeback"; em: string; conhecidoEm: string };
  criterios: { depositosValor: string | null; depositosQtd: string | null; apostaValida: string | null; kyc: string | null };
  player: MaskedPlayerRef | null;
}

export interface CommissionHistoryEntry {
  at: string;
  from?: string;
  to: string;
  by: string | null;
  byName: string;
  comment?: string;
}

export interface CommissionPayment {
  amount: string;
  currency: string;
  method: string;
  reference: string;
  attachmentUrl: string | null;
  paidAt: string;
  by: string;
}

/**
 * Extrato (GET /commission/statements/:id, GET /influencers/:id/statements/:period, respostas de approve/pay/contest/resolve).
 * Previa: id/number/hash/hashOk/closedAt = null e status "previa". `lines`/`players` nao vem nas respostas de mudanca de status.
 */
export interface CommissionStatement {
  id: string | null;
  number: string | null;
  brandId: string;
  period: string;
  influencer: { id: string; refId: string; name: string };
  currency: string;
  total: string;
  status: CommissionStatementStatus;
  closedAt: string | null;
  hash: string | null;
  hashOk: boolean | null;
  dealVersions: string[];
  resumo: CommissionSummary;
  ajustesRef: string[];
  history: CommissionHistoryEntry[];
  payment: CommissionPayment | null;
  approvedAt: string | null;
  paidAt: string | null;
  lines?: CommissionStatementLine[];
  players?: CommissionStatementPlayer[];
}

// ---------------------------------------------------------------------------
// Pixel da Meta (Conversions API)
// ---------------------------------------------------------------------------

export interface MetaEventMap {
  cadastro: "CompleteRegistration" | "Lead" | null;
  deposito: string | null;
  ftd: string | null;
  segundoDeposito: string | null;
}

/** GET/PUT /brands/:id/pixel. O token nunca volta (so `hasAccessToken`). */
export interface MetaPixelConfig {
  brandId: string;
  configured: boolean;
  enabled: boolean;
  provider: "graph" | "simulated";
  pixelId: string | null;
  hasAccessToken: boolean;
  apiVersion: string | null;
  testEventCode: string | null;
  modoTeste: boolean;
  exigirConsentimentoAds: boolean;
  baseLegalAceite: { version: string; text: string; userId: string; userName: string; at: string } | null;
  frescorMinutos: number;
  websiteUrl: string | null;
  eventMap: MetaEventMap;
  updatedAt: string | null;
  simulatedOnly: boolean;
  aviso: string;
  baseLegal: { version: string; text: string };
}

export type CapiLogStatus = "enviado" | "erro" | "suprimido" | "retentando";

/** Item de GET /brands/:id/pixel/log (Paginated<CapiLogEntry>). */
export interface CapiLogEntry {
  id: string;
  playerId: string | null;
  externalPlayerId: string | null;
  eventId: string;
  source: string;
  eventName: string | null;
  status: CapiLogStatus;
  motivo: string | null;
  errorCode: string | null;
  attempts: number;
  teste: boolean;
  eventsReceived: number | null;
  fbtraceId: string | null;
  metaMessages: string[];
  createdAt: string | null;
  updatedAt: string | null;
  canResend: boolean;
}
