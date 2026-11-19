/**
 * Tipos de entrada do motor de comissao de influenciadores (fase 3 §3). Todos os valores monetarios sao
 * decimais exatos (string ou Dec), sempre com moeda. Nenhuma funcao do pacote le banco ou relogio.
 */
import type { DecIn } from "./decimal.js";

// ---------------------------------------------------------------------------- acordo (versionado)

export interface Faixa {
  /** Limite superior da faixa (base acumulada); null = sem limite. */
  ate: DecIn | null;
  pct: DecIn;
}

export interface RevShareParams {
  /** Percentual unico (0.30 = 30%). Ignorado se houver `faixas`. */
  pct?: DecIn | null;
  /** Escalonado marginal (como imposto progressivo). */
  faixas?: Faixa[];
  /** Prejuizo acumulado (carry negativo passa para o periodo seguinte). */
  carry: boolean;
  taxaAdminPct?: DecIn;
  impostoPct?: DecIn;
  /** Custo de bonus: "concedido" (padrao: concedido - cancelado) ou "cumprido" (valor convertido em bonus_cumprido). */
  custoBonus?: "concedido" | "cumprido";
}

export interface CpaParams {
  valor: DecIn;
  /** Soma de depositos minima na janela (moeda do acordo). Padrao 0. */
  minDepositosValor?: DecIn;
  /** Numero minimo de depositos na janela. Padrao 1. */
  minDepositosQtd?: number;
  /** Aposta valida minima (valid_stake, ou stake) na janela. Padrao 0 = desligado. */
  minApostaValida?: DecIn;
  exigirKyc?: boolean;
  janelaQualificacaoDias?: number; // padrao 30
  carenciaDias?: number; // padrao 14
  janelaEstornoDias?: number; // padrao 60 (contados do pagamento da linha)
  /** Maximo de CPAs por periodo; o excedente vai para o periodo seguinte, por ordem de qualificacao. */
  tetoPorPeriodo?: number;
}

export interface FixoParams {
  valor: DecIn;
  /** "mes" = 1 linha por periodo; "entrega" = 1 linha por entrega registrada (ver `entregas`). */
  periodicidade: "mes" | "entrega";
}

export interface DealVersion {
  id?: string;
  /** Inicio da vigencia: "YYYY-MM" (dia 1) ou "YYYY-MM-DD". */
  desde: string;
  /** Moeda do acordo. */
  moeda: string;
  fixo?: FixoParams;
  cpa?: CpaParams;
  revshare?: RevShareParams;
  /** Minimo garantido por periodo. */
  minimo?: DecIn;
  /** Override sobre a comissao de cada subinfluenciador direto (0.10 = 10%). */
  overridePct?: DecIn;
}

// ---------------------------------------------------------------------------- fatos (vindos dos eventos do contrato)

export type MoneyFactKind = "ggr" | "bonus_concedido" | "bonus_cancelado" | "bonus_cumprido" | "chargeback";

/**
 * Um valor que entra no NGR. `day` = dia do evento no fuso da casa (para resumo_apostas, o campo `date`):
 * define o periodo natural e a taxa de cambio. `arrivedAt` = quando o CRM recebeu (eventos atrasados).
 */
export interface MoneyFact {
  kind: MoneyFactKind;
  playerId: string;
  day: string;
  amount: DecIn;
  currency: string;
  arrivedAt?: string;
  ref?: string;
}

export interface DepositFact {
  at: string;
  amount: DecIn;
  currency: string;
  arrivedAt?: string;
}

export interface StakeFact {
  /** Dia (resumo_apostas.date) ou instante (aposta). */
  day: string;
  /** valid_stake, ou stake quando a casa nao manda valid_stake. */
  amount: DecIn;
  currency: string;
  arrivedAt?: string;
}

export interface FraudCase {
  /** Sinal aberto (secao 5.3). */
  abertoEm: string;
  decisao?: "confirmar" | "descartar";
  decididoEm?: string;
}

/** O que o motor precisa saber de um jogador ligado ao influenciador para o CPA. */
export interface CpaPlayer {
  playerId: string;
  deposits: DepositFact[];
  stakes: StakeFact[];
  kycAprovadoEm?: string;
  chargebacks: { at: string; arrivedAt?: string }[];
  fraude?: FraudCase;
}

/** Linha de CPA ja contada num periodo FECHADO (vem do snapshot). */
export interface CountedCpa {
  playerId: string;
  periodo: string;
  valor: string;
  pagoEm?: string;
}

/** Estado que passa de um periodo fechado para o seguinte. */
export interface CarryState {
  /** Prejuizo acumulado (<= 0), 8 casas. */
  carry: string;
  cpaContados: CountedCpa[];
  /** Jogadores cujo CPA ja foi estornado. */
  cpaEstornados: string[];
}

export const EMPTY_STATE: CarryState = { carry: "0", cpaContados: [], cpaEstornados: [] };

export interface Closing {
  periodo: string;
  fechadoEm: string;
}
