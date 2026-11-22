import type { Temperature } from "@crm/shared";

/**
 * Motor de risco unico (Fase 1, versao simples e explicavel).
 *
 * riskScore (0-100):
 *   ritmo     = intervalo medio entre depositos (dias). Com 1 deposito so, assume 3 dias.
 *   atraso    = diasSemDepositar / max(ritmo, 0.5)
 *   base      = clamp((atraso - 1) / 3, 0, 1) * 70     -> 0 quando esta no ritmo; 70 quando 4x atrasado
 *   extra     = temperatura: pegando_fogo/quente 0, morno 10, frio 20, congelado 30
 *   risco     = clamp(base + extra, 0, 100); congelado tem piso de 80
 *   Jogador sem deposito ("novo"): risco 0 (ainda nao ha receita a perder).
 *
 * revenueAtRiskBase (moeda base):
 *   esperado30d = min(30 / max(ritmo, 1), 30)          -> depositos esperados em 30 dias
 *   receitaEmRisco = ticketMedioBase * esperado30d * risco / 100
 *
 * Selo de valor: total depositado (moeda base) >= limiares (padrao USD 100 / 1.000 / 10.000).
 */
export const DEFAULT_RHYTHM_DAYS = 3;

const TEMP_EXTRA: Record<Temperature, number> = {
  novo: 0,
  pegando_fogo: 0,
  quente: 0,
  morno: 10,
  frio: 20,
  congelado: 30,
};

export interface RiskInput {
  temperature: Temperature;
  depositCount: number;
  daysSinceLastDeposit: number | null;
  avgIntervalDays: number | null;
  avgDepositBase: number;
}

export function computeRisk(i: RiskInput): { riskScore: number; revenueAtRiskBase: number } {
  if (i.depositCount <= 0 || i.daysSinceLastDeposit === null) return { riskScore: 0, revenueAtRiskBase: 0 };
  const rhythm = i.avgIntervalDays && i.avgIntervalDays > 0 ? i.avgIntervalDays : DEFAULT_RHYTHM_DAYS;
  const overdue = i.daysSinceLastDeposit / Math.max(rhythm, 0.5);
  const base = Math.min(Math.max((overdue - 1) / 3, 0), 1) * 70;
  let risk = Math.round(base + TEMP_EXTRA[i.temperature]);
  if (i.temperature === "congelado") risk = Math.max(risk, 80);
  risk = Math.min(Math.max(risk, 0), 100);
  const expected30d = Math.min(30 / Math.max(rhythm, 1), 30);
  const revenue = i.avgDepositBase * expected30d * (risk / 100);
  return { riskScore: risk, revenueAtRiskBase: Math.round(revenue * 100) / 100 };
}

export function valueTier(totalBase: number, t: { prata: number; ouro: number; diamante: number }): "bronze" | "prata" | "ouro" | "diamante" | null {
  if (totalBase <= 0) return null;
  if (totalBase >= t.diamante) return "diamante";
  if (totalBase >= t.ouro) return "ouro";
  if (totalBase >= t.prata) return "prata";
  return "bronze";
}
