/**
 * Temperatura do jogador (coluna do Kanban).
 * As regras sao EDITAVEIS por casa; estes sao os padroes.
 * Funcao pura: o backend chama ao processar eventos e num job periodico (o tempo passa e o jogador esfria sozinho).
 */

export const TEMPERATURES = ["novo", "pegando_fogo", "quente", "morno", "frio", "congelado"] as const;
export type Temperature = (typeof TEMPERATURES)[number];

/** Ordem de exibicao das colunas no Kanban. */
export const BOARD_ORDER: Temperature[] = ["novo", "pegando_fogo", "quente", "morno", "frio", "congelado"];

export interface TemperatureRules {
  /** Pegando fogo: depositou nas ultimas N horas... */
  fireWindowHours: number;
  /** ...e fez pelo menos N depositos nos ultimos 7 dias. */
  fireMinDeposits7d: number;
  /** Quente: ultimo deposito ha ate N dias. */
  hotMaxDays: number;
  /** Morno: ate N dias sem depositar. */
  warmMaxDays: number;
  /** Frio: ate N dias sem depositar. Acima disso: congelado. */
  coldMaxDays: number;
}

export const DEFAULT_TEMPERATURE_RULES: TemperatureRules = {
  fireWindowHours: 24,
  fireMinDeposits7d: 2,
  hotMaxDays: 3,
  warmMaxDays: 7,
  coldMaxDays: 30,
};

/** Cores de referencia (painel escuro). O frontend pode sobrescrever via tema/white-label. */
export const TEMPERATURE_COLORS: Record<Temperature, string> = {
  novo: "#8A8F98",
  pegando_fogo: "#FF3D00",
  quente: "#FF8A00",
  morno: "#FFC93C",
  frio: "#4C8DFF",
  congelado: "#1E3A8A",
};

export const TEMPERATURE_ICONS: Record<Temperature, string> = {
  novo: "✨",
  pegando_fogo: "🔥",
  quente: "☀️",
  morno: "🌤️",
  frio: "❄️",
  congelado: "🧊",
};

export interface TemperatureInput {
  now: Date;
  depositCount: number;
  lastDepositAt: Date | null;
  /** Quantidade de depositos confirmados nos ultimos 7 dias (em relacao a `now`). */
  deposits7d: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function validateRules(r: TemperatureRules): string[] {
  const errors: string[] = [];
  if (r.fireWindowHours <= 0) errors.push("fireWindowHours deve ser > 0");
  if (r.fireMinDeposits7d < 1) errors.push("fireMinDeposits7d deve ser >= 1");
  if (!(r.hotMaxDays > 0 && r.hotMaxDays < r.warmMaxDays && r.warmMaxDays < r.coldMaxDays)) {
    errors.push("deve valer 0 < hotMaxDays < warmMaxDays < coldMaxDays");
  }
  return errors;
}

export function computeTemperature(input: TemperatureInput, rules: TemperatureRules = DEFAULT_TEMPERATURE_RULES): Temperature {
  if (input.depositCount <= 0 || !input.lastDepositAt) return "novo";
  const elapsed = input.now.getTime() - input.lastDepositAt.getTime();
  if (elapsed <= rules.fireWindowHours * HOUR && input.deposits7d >= rules.fireMinDeposits7d) return "pegando_fogo";
  const days = elapsed / DAY;
  if (days <= rules.hotMaxDays) return "quente";
  if (days <= rules.warmMaxDays) return "morno";
  if (days <= rules.coldMaxDays) return "frio";
  return "congelado";
}

/**
 * Quando a temperatura deste jogador vai mudar sozinha (sem novo evento)?
 * Usado pelo agendador para reavaliar o jogador no momento exato. Retorna null se nunca muda sozinha (ex.: "novo", "congelado").
 */
export function nextTemperatureChangeAt(input: TemperatureInput, rules: TemperatureRules = DEFAULT_TEMPERATURE_RULES): Date | null {
  if (input.depositCount <= 0 || !input.lastDepositAt) return null;
  const t0 = input.lastDepositAt.getTime();
  const current = computeTemperature(input, rules);
  const boundaries: Partial<Record<Temperature, number>> = {
    pegando_fogo: t0 + rules.fireWindowHours * HOUR,
    quente: t0 + rules.hotMaxDays * DAY,
    morno: t0 + rules.warmMaxDays * DAY,
    frio: t0 + rules.coldMaxDays * DAY,
  };
  const b = boundaries[current];
  return b === undefined ? null : new Date(b + 1000);
}
