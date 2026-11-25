/**
 * Fila de dinheiro — regras puras: valor esperado em faixa, confianca e ordenacao por valor esperado x confianca.
 * (Nada aqui toca o banco; o servico monta as acoes e usa estas funcoes.)
 */
export interface Range { low: number; mid: number; high: number }

export type MoneyKind =
  | "parar_bonus_desperdicado" | "pausar_automacao_prejuizo" | "reativar_segmento" | "recarregar_canal"
  | "priorizar_jogos_sem_royalty" | "levar_automacao_provada" | "contatar_baleia";

/** Confianca (0-1) por origem do numero: prova por holdout > previsao calculada > heuristica do dono. */
export const CONFIDENCE = {
  provadoHoldout: 0.9,
  detectorProvado: 0.8,
  previsaoHistorico: 0.7,
  previsaoFraca: 0.35,
  liquidez: 0.6,
  jogosSemRoyalty: 0.55,
  baleia: 0.5,
  copiarAutomacao: 0.45,
} as const;

export interface RankedAction {
  key: string;
  value: Range;
  confidence: number;
  mode: "execute" | "open";
}

/** Valor ponderado = valor esperado (p50) x confianca. */
export const scoreOf = (a: { value: Range; confidence: number }): number => Math.round(a.value.mid * a.confidence * 100) / 100;

/** Maior pontuacao primeiro; empate: maior valor esperado, depois maior confianca, depois chave (estavel/deterministico). So entra acao com valor esperado positivo. */
export function rankActions<T extends RankedAction>(list: T[]): (T & { score: number })[] {
  return list
    .filter((a) => Number.isFinite(a.value.mid) && a.value.mid > 0)
    .map((a) => ({ ...a, score: scoreOf(a) }))
    .sort((x, y) => y.score - x.score || y.value.mid - x.value.mid || y.confidence - x.confidence || x.key.localeCompare(y.key));
}

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Faixa a partir do valor esperado e de multiplicadores (baixo/alto) — para heuristicas sem intervalo estatistico. */
export const rangeOf = (mid: number, lowMul: number, highMul: number): Range => ({ low: r2(mid * lowMul), mid: r2(mid), high: r2(mid * highMul) });

/** "Se pagou N vezes": gerado no mes / custo mensal da licenca (null sem custo informado). */
export function paidTimes(generated: number, licenseCost: number | null): number | null {
  if (licenseCost === null || licenseCost <= 0) return null;
  return Math.round((generated / licenseCost) * 10) / 10;
}

/** Lucro incremental atribuivel ao mes: so automacoes com lucro PROVADO por holdout; delta contra o acumulado de antes do mes. */
export function generatedInMonth(rows: { state: string; latest: number; beforeMonth: number | null }[]): number {
  let s = 0;
  for (const r of rows) if (r.state === "provado_lucro") s += Math.max(0, r.latest - (r.beforeMonth ?? 0));
  return r2(s);
}
