/**
 * CPA com depositante qualificado (fase 3 §3.4).
 *
 *  - Qualifica na data em que o ULTIMO criterio ligado e cumprido, dentro de `janelaQualificacaoDias` a partir do FTD.
 *  - Carencia conta a partir da qualificacao; o CPA entra no periodo em que a carencia termina (aprovavelEm).
 *  - Sinal de fraude aberto => "em_revisao" (0 ate decisao); fraude confirmada ou chargeback => "cancelada".
 *  - So enxerga o que o CRM ja sabia em `asOf` (fatos com chegada <= asOf): o snapshot e reprodutivel.
 */
import { Dec } from "./decimal.js";
import type { Fx } from "./fx.js";
import { addDays, localDay, ms } from "./time.js";
import type { CpaParams, CpaPlayer } from "./types.js";

export type CpaStatus = "aguardando_qualificacao" | "nao_qualificado" | "em_revisao" | "em_carencia" | "aprovavel" | "cancelada";

export interface CpaEvaluation {
  playerId: string;
  status: CpaStatus;
  ftdEm?: string;
  qualificadoEm?: string;
  aprovavelEm?: string;
  /** Quando o CRM soube do ultimo fato que qualificou (para eventos atrasados). */
  conhecidoEm?: string;
  /** Primeiro gatilho de cancelamento/estorno (fraude confirmada ou chargeback) ja conhecido em asOf. */
  gatilho?: { tipo: "fraude" | "chargeback"; em: string; conhecidoEm: string };
  criterios: { depositosValor: string | null; depositosQtd: string | null; apostaValida: string | null; kyc: string | null };
  motivo?: string;
}

export interface CpaContext {
  tz: string;
  moeda: string;
  fx: Fx;
  asOf: string;
}

export const CPA_DEFAULTS = { minDepositosQtd: 1, janelaQualificacaoDias: 30, carenciaDias: 14, janelaEstornoDias: 60 } as const;

const known = (at: string, arrivedAt: string | undefined, asOf: number) => ms(at) <= asOf && ms(arrivedAt ?? at) <= asOf;
const maxIso = (a: string | undefined, b: string) => (!a || ms(b) > ms(a) ? b : a);

export function evaluateCpa(player: CpaPlayer, params: CpaParams, ctx: CpaContext): CpaEvaluation {
  const asOf = ms(ctx.asOf);
  const asOfDay = localDay(ctx.asOf, ctx.tz);
  const base: CpaEvaluation = { playerId: player.playerId, status: "aguardando_qualificacao", criterios: { depositosValor: null, depositosQtd: null, apostaValida: null, kyc: null } };

  const deposits = player.deposits.filter((d) => known(d.at, d.arrivedAt, asOf)).sort((a, b) => ms(a.at) - ms(b.at));
  if (!deposits.length) return { ...base, motivo: "sem FTD" };
  const ftd = deposits[0]!;
  const ftdDay = localDay(ftd.at, ctx.tz);
  const janela = params.janelaQualificacaoDias ?? CPA_DEFAULTS.janelaQualificacaoDias;
  const fim = addDays(ftdDay, janela);
  const inWindow = (day: string) => day >= ftdDay && day <= fim;
  let conhecidoEm: string | undefined;

  // depositos: soma e quantidade
  const minValor = Dec.of(params.minDepositosValor ?? 0);
  const minQtd = params.minDepositosQtd ?? CPA_DEFAULTS.minDepositosQtd;
  let soma = Dec.ZERO;
  let qtd = 0;
  let diaValor: string | null = minValor.isPos() ? null : ftdDay;
  let diaQtd: string | null = minQtd <= 0 ? ftdDay : null;
  for (const d of deposits) {
    const day = localDay(d.at, ctx.tz);
    if (!inWindow(day)) continue;
    if (diaValor && diaQtd) break;
    soma = soma.add(ctx.fx.convert(d.amount, d.currency, ctx.moeda, day));
    qtd++;
    conhecidoEm = maxIso(conhecidoEm, d.arrivedAt ?? d.at);
    if (!diaValor && soma.gte(minValor)) diaValor = day;
    if (!diaQtd && qtd >= minQtd) diaQtd = day;
  }

  // aposta valida acumulada
  const minAposta = Dec.of(params.minApostaValida ?? 0);
  let diaAposta: string | null = minAposta.isPos() ? null : ftdDay;
  if (!diaAposta) {
    let acc = Dec.ZERO;
    const stakes = player.stakes
      .filter((s) => known(s.day, s.arrivedAt, asOf))
      .map((s) => ({ ...s, d: localDay(s.day, ctx.tz) }))
      .filter((s) => inWindow(s.d))
      .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    for (const s of stakes) {
      acc = acc.add(ctx.fx.convert(s.amount, s.currency, ctx.moeda, s.d));
      conhecidoEm = maxIso(conhecidoEm, s.arrivedAt ?? s.day);
      if (acc.gte(minAposta)) {
        diaAposta = s.d;
        break;
      }
    }
  }

  // KYC
  let diaKyc: string | null = params.exigirKyc ? null : ftdDay;
  if (params.exigirKyc && player.kycAprovadoEm && ms(player.kycAprovadoEm) <= asOf) {
    const d = localDay(player.kycAprovadoEm, ctx.tz);
    if (d <= fim) {
      diaKyc = d < ftdDay ? ftdDay : d;
      conhecidoEm = maxIso(conhecidoEm, player.kycAprovadoEm);
    }
  }

  const criterios = { depositosValor: diaValor, depositosQtd: diaQtd, apostaValida: diaAposta, kyc: diaKyc };
  const ev: CpaEvaluation = { ...base, ftdEm: ftdDay, criterios };
  if (!diaValor || !diaQtd || !diaAposta || !diaKyc) {
    const faltam = Object.entries(criterios).filter(([, v]) => !v).map(([k]) => k);
    return { ...ev, status: asOfDay > fim ? "nao_qualificado" : "aguardando_qualificacao", motivo: `falta: ${faltam.join(", ")}` };
  }

  const qualificadoEm = [diaValor, diaQtd, diaAposta, diaKyc].sort().at(-1)!;
  const aprovavelEm = addDays(qualificadoEm, params.carenciaDias ?? CPA_DEFAULTS.carenciaDias);
  const q: CpaEvaluation = { ...ev, qualificadoEm, aprovavelEm, conhecidoEm };

  // gatilhos de cancelamento (o primeiro conhecido)
  const gatilhos: NonNullable<CpaEvaluation["gatilho"]>[] = [];
  for (const c of player.chargebacks) if (known(c.at, c.arrivedAt, asOf)) gatilhos.push({ tipo: "chargeback", em: c.at, conhecidoEm: c.arrivedAt ?? c.at });
  const f = player.fraude;
  if (f?.decisao === "confirmar" && f.decididoEm && ms(f.decididoEm) <= asOf) gatilhos.push({ tipo: "fraude", em: f.decididoEm, conhecidoEm: f.decididoEm });
  gatilhos.sort((a, b) => ms(a.em) - ms(b.em));
  if (gatilhos.length) return { ...q, status: "cancelada", gatilho: gatilhos[0], motivo: gatilhos[0]!.tipo === "fraude" ? "fraude confirmada" : "chargeback do jogador" };

  if (f && ms(f.abertoEm) <= asOf) {
    const decidido = f.decisao && f.decididoEm && ms(f.decididoEm) <= asOf;
    if (!decidido) return { ...q, status: "em_revisao", motivo: "sinal de fraude aberto" };
    // C-6: fraude descartada — o CPA so ficou liberado (conhecido) na decisao; se ela vier depois do fechamento, vira ajuste
    if (f.decisao === "descartar") q.conhecidoEm = maxIso(q.conhecidoEm, f.decididoEm!);
  }

  return { ...q, status: asOfDay >= aprovavelEm ? "aprovavel" : "em_carencia" };
}
