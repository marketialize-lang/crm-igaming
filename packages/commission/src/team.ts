/**
 * Equipe & 提成 (fase 4 §10): atribuicao de cada deposito a um atendente e calculo do 提成 do periodo.
 *
 * Atribuicao:
 *  1. Nao elegivel (sem 提成): jogador autoexcluido, com risco de dano nivel >= 2, cacador de bonus ou fraude
 *     NO MOMENTO do deposito.
 *  2. Contato valido = feito por atendente (nunca mensagem automatica da regua), em (deposito - janela, deposito].
 *     Sem contato valido na janela => "organico".
 *  3. FTD => atendente do ultimo contato valido (conversao).
 *  4. Depositos seguintes => dono da carteira na hora do deposito (manutencao), exceto se a casa ligou
 *     "ultimo contato vence" (entao o ultimo contato valido). Sem dono de carteira => ultimo contato.
 */
import { Dec, type DecIn } from "./decimal.js";
import type { Fx } from "./fx.js";
import { routePeriod } from "./periods.js";
import { HOUR_MS, localDay, ms, periodOfDay } from "./time.js";
import type { Closing } from "./types.js";

export interface Contact {
  agentId: string;
  playerId: string;
  at: string;
  /** Conversa com resposta do jogador, mensagem manual entregue + resposta, ou ligacao registrada. */
  valido: boolean;
  /** Mensagem da regua automatica: nunca gera atribuicao. */
  automatico?: boolean;
  canal?: string;
}

export interface PortfolioAssignment {
  playerId: string;
  agentId: string;
  /** A partir de quando (transferencia de carteira cria uma nova linha; o historico fica). */
  at: string;
}

/** Linha do tempo de um estado (ativo/nivel) do jogador. O valor vigente e o da ultima entrada com at <= instante. */
export interface StateChange<T> {
  at: string;
  value: T;
}

export interface Eligibility {
  autoexclusao?: StateChange<boolean>[];
  riscoDano?: StateChange<number>[];
  cacadorBonus?: StateChange<boolean>[];
  fraude?: StateChange<boolean>[];
}

export interface TeamConfig {
  /** Janela em horas (24–168). Padrao 72. */
  janelaHoras?: number;
  ultimoContatoVence?: boolean;
}

export interface DepositToAttribute {
  transactionId: string;
  playerId: string;
  at: string;
  isFtd: boolean;
  amount: DecIn;
  currency: string;
  arrivedAt?: string;
}

export type AttributionResult =
  | { transactionId: string; resultado: "atendente"; agentId: string; papel: "conversao" | "manutencao" | "ultimo_contato"; contatoEm: string }
  | { transactionId: string; resultado: "organico" }
  | { transactionId: string; resultado: "nao_elegivel"; motivo: "autoexclusao" | "risco_dano" | "cacador_bonus" | "fraude" };

export function stateAt<T>(changes: StateChange<T>[] | undefined, at: string, fallback: T): T {
  if (!changes?.length) return fallback;
  const t = ms(at);
  let v = fallback;
  let best = -Infinity;
  for (const c of changes) {
    const ct = ms(c.at);
    if (ct <= t && ct >= best) {
      best = ct;
      v = c.value;
    }
  }
  return v;
}

export function portfolioOwnerAt(assignments: PortfolioAssignment[], playerId: string, at: string): string | null {
  const t = ms(at);
  let owner: string | null = null;
  let best = -Infinity;
  for (const a of assignments) {
    if (a.playerId !== playerId) continue;
    const at2 = ms(a.at);
    if (at2 <= t && at2 >= best) {
      best = at2;
      owner = a.agentId;
    }
  }
  return owner;
}

export function attributeDeposit(
  dep: DepositToAttribute,
  ctx: { contacts: Contact[]; portfolio: PortfolioAssignment[]; eligibility?: Eligibility; config?: TeamConfig },
): AttributionResult {
  const id = dep.transactionId;
  const el = ctx.eligibility ?? {};
  if (stateAt(el.autoexclusao, dep.at, false)) return { transactionId: id, resultado: "nao_elegivel", motivo: "autoexclusao" };
  if (stateAt(el.riscoDano, dep.at, 1) >= 2) return { transactionId: id, resultado: "nao_elegivel", motivo: "risco_dano" };
  if (stateAt(el.cacadorBonus, dep.at, false)) return { transactionId: id, resultado: "nao_elegivel", motivo: "cacador_bonus" };
  if (stateAt(el.fraude, dep.at, false)) return { transactionId: id, resultado: "nao_elegivel", motivo: "fraude" };

  const janela = Math.min(168, Math.max(24, ctx.config?.janelaHoras ?? 72));
  const t = ms(dep.at);
  const from = t - janela * HOUR_MS;
  const validos = ctx.contacts
    .filter((c) => c.playerId === dep.playerId && c.valido && !c.automatico)
    .filter((c) => {
      const ct = ms(c.at);
      return ct >= from && ct <= t;
    })
    .sort((a, b) => ms(a.at) - ms(b.at));
  if (!validos.length) return { transactionId: id, resultado: "organico" };
  const ultimo = validos.at(-1)!;
  if (dep.isFtd) return { transactionId: id, resultado: "atendente", agentId: ultimo.agentId, papel: "conversao", contatoEm: ultimo.at };
  if (ctx.config?.ultimoContatoVence) return { transactionId: id, resultado: "atendente", agentId: ultimo.agentId, papel: "ultimo_contato", contatoEm: ultimo.at };
  const owner = portfolioOwnerAt(ctx.portfolio, dep.playerId, dep.at);
  if (owner) return { transactionId: id, resultado: "atendente", agentId: owner, papel: "manutencao", contatoEm: ultimo.at };
  return { transactionId: id, resultado: "atendente", agentId: ultimo.agentId, papel: "ultimo_contato", contatoEm: ultimo.at };
}

// ---------------------------------------------------------------------------- 提成 do periodo

export type TeamCommissionRule =
  | { tipo: "pct_depositos"; pct: DecIn }
  | { tipo: "pct_liquido"; pct: DecIn }
  | { tipo: "fixo_ftd"; valor: DecIn }
  /** Escalonado por meta sobre os depositos atribuidos. "total": o % da faixa atingida vale para tudo; "marginal": por faixa. */
  | { tipo: "escalonado"; faixas: { ate: DecIn | null; pct: DecIn }[]; modo?: "total" | "marginal" };

export interface AttributedDeposit extends DepositToAttribute {
  attribution: AttributionResult;
}

export interface Withdrawal {
  playerId: string;
  at: string;
  amount: DecIn;
  currency: string;
  arrivedAt?: string;
}

export interface AgentCommission {
  agentId: string;
  depositos: string;
  ftds: number;
  saques: string;
  base: string;
  valor: string;
  ajustesRef: string[];
}

export function computeTeamCommission(input: {
  periodo: string;
  tz: string;
  moeda: string;
  fx: Fx;
  regra: TeamCommissionRule;
  deposits: AttributedDeposit[];
  withdrawals?: Withdrawal[];
  closings?: Closing[];
  asOf?: string;
}): AgentCommission[] {
  const { periodo: P, tz, moeda, fx } = input;
  const closings = input.closings ?? [];
  const asOf = input.asOf ? ms(input.asOf) : Infinity;
  type Acc = { dep: Dec; ftds: number; porJogador: Map<string, Dec>; refs: Set<string> };
  const acc = new Map<string, Acc>();
  for (const d of input.deposits) {
    if (d.attribution.resultado !== "atendente") continue;
    if (ms(d.arrivedAt ?? d.at) > asOf) continue;
    const day = localDay(d.at, tz);
    const route = routePeriod(periodOfDay(day), d.arrivedAt, closings);
    if (route.periodo !== P) continue;
    const v = fx.convert(d.amount, d.currency, moeda, day);
    const a = acc.get(d.attribution.agentId) ?? { dep: Dec.ZERO, ftds: 0, porJogador: new Map(), refs: new Set() };
    a.dep = a.dep.add(v);
    if (d.isFtd) a.ftds++;
    a.porJogador.set(d.playerId, (a.porJogador.get(d.playerId) ?? Dec.ZERO).add(v));
    if (route.ajusteDe) a.refs.add(route.ajusteDe);
    acc.set(d.attribution.agentId, a);
  }

  // saques do periodo por jogador; divididos entre atendentes na proporcao dos depositos atribuidos do jogador
  const saquesJogador = new Map<string, Dec>();
  for (const w of input.withdrawals ?? []) {
    const day = localDay(w.at, tz);
    if (periodOfDay(day) !== P || ms(w.arrivedAt ?? w.at) > asOf) continue;
    saquesJogador.set(w.playerId, (saquesJogador.get(w.playerId) ?? Dec.ZERO).add(fx.convert(w.amount, w.currency, moeda, day)));
  }
  const totalAtribuidoJogador = new Map<string, Dec>();
  for (const a of acc.values()) for (const [p, v] of a.porJogador) totalAtribuidoJogador.set(p, (totalAtribuidoJogador.get(p) ?? Dec.ZERO).add(v));

  const out: AgentCommission[] = [];
  for (const [agentId, a] of [...acc.entries()].sort(([x], [y]) => (x < y ? -1 : 1))) {
    let saques = Dec.ZERO;
    for (const [p, v] of a.porJogador) {
      const s = saquesJogador.get(p);
      if (s) saques = saques.add(s.mul(v).div(totalAtribuidoJogador.get(p)!));
    }
    const r = input.regra;
    let base: Dec;
    let valor: Dec;
    switch (r.tipo) {
      case "pct_depositos":
        base = a.dep;
        valor = base.mul(r.pct);
        break;
      case "pct_liquido":
        base = Dec.max(Dec.ZERO, a.dep.sub(saques));
        valor = base.mul(r.pct);
        break;
      case "fixo_ftd":
        base = Dec.of(a.ftds);
        valor = base.mul(r.valor);
        break;
      case "escalonado": {
        base = a.dep;
        const faixas = r.faixas.map((f) => ({ ate: f.ate === null ? null : Dec.of(f.ate), pct: Dec.of(f.pct) }));
        if ((r.modo ?? "total") === "marginal") {
          let floor = Dec.ZERO;
          valor = Dec.ZERO;
          for (const f of faixas) {
            const top = f.ate === null ? base : Dec.min(base, f.ate);
            if (top.gt(floor)) valor = valor.add(top.sub(floor).mul(f.pct));
            if (f.ate === null || base.lte(f.ate)) break;
            floor = f.ate;
          }
        } else {
          const faixa = faixas.find((f) => f.ate === null || base.lte(f.ate!)) ?? faixas.at(-1)!;
          valor = base.mul(faixa.pct);
        }
        break;
      }
    }
    out.push({ agentId, depositos: a.dep.toFixed(2), ftds: a.ftds, saques: saques.toFixed(2), base: base.toFixed(2), valor: valor.toFixed(2), ajustesRef: [...a.refs].sort() });
  }
  return out;
}

