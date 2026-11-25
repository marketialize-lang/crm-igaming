/** Layout do export do operador (docs/DIAGNOSTICO.md). Tudo pseudonimizado: `player_id` nunca e telefone, e-mail ou nome. */
export interface PlayerRow { player_id: string; registered_at: Date | null; country: string; source: string }
export interface DepositRow { player_id: string; at: Date; amount: number; currency: string; status: "confirmado" | "pendente" | "falhou"; method: string }
export interface WithdrawalRow { player_id: string; requested_at: Date; amount: number; status: "solicitado" | "pago" | "recusado" | "cancelado"; paid_at: Date | null; method: string }
export interface BonusRow { player_id: string; at: Date; amount: number; kind: string; campaign: string }
export interface BetRow { player_id: string; date: string; game_id: string; provider: string; stake: number; payout: number; bets_count: number }
export interface CostRow { type: string; key: string; value: number }

export interface Dataset {
  players: PlayerRow[];
  deposits: DepositRow[];
  withdrawals: WithdrawalRow[];
  bonuses: BonusRow[];
  bets: BetRow[];
  costs: CostRow[];
  /** Moeda do export (todas as colunas de valor na mesma moeda). */
  currency: string;
  source: "arquivos" | "banco";
}

/** Colunas aceitas por arquivo (obrigatorias primeiro). */
export const LAYOUT = {
  players: { required: ["player_id"], optional: ["registered_at", "country", "source"] },
  deposits: { required: ["player_id", "at", "amount"], optional: ["currency", "status", "method"] },
  withdrawals: { required: ["player_id", "requested_at", "amount"], optional: ["status", "paid_at", "method"] },
  bonuses: { required: ["player_id", "at", "amount"], optional: ["kind", "campaign"] },
  bets: { required: ["game_id", "stake", "payout"], optional: ["player_id", "date", "provider", "bets_count"] },
  costs: { required: ["type", "key", "value"], optional: [] },
} as const;
export type FileKey = keyof typeof LAYOUT;
export const FILE_KEYS = Object.keys(LAYOUT) as FileKey[];

/** Tipos aceitos em costs.csv. */
export const COST_TYPES = ["royalty_pct", "creator_provider", "payment_fee_pct", "tax_pct", "channel_balance", "license_cost_month", "sla_hours"] as const;
