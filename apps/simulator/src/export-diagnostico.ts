/**
 * Export de exemplo para o `pnpm diagnostico` (docs/DIAGNOSTICO.md): converte o historico gerado pelo simulador no layout simples
 * (jogadores pseudonimizados, depositos, saques, bonus, apostas por jogo/provedor, custos). Sem telefone, e-mail ou nome.
 */
import type { SimEvent, SimResult } from "./generator.js";

const q = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head: string[], rows: unknown[][]) => [head.join(","), ...rows.map((r) => r.map(q).join(","))].join("\n") + "\n";

/** Royalty por provedor usado no exemplo (% do GGR). O estudio do criador paga 0. */
export const EXAMPLE_ROYALTY: Record<string, number> = { pgsoft: 12, pragmatic: 10, evolution: 15, "caiyuan-originals": 0 };

export function exportDiagnostico(sim: SimResult, extra: SimEvent[] = []): Record<string, string> {
  const events = [...sim.events, ...extra].sort((a, b) => a._t - b._t);
  const iso = (e: SimEvent) => e.occurred_at;
  const players = sim.players.map((p) => [p.playerId, new Date(p.registeredAt).toISOString(), p.country, p.source]);

  const deposits: unknown[][] = [];
  const bonuses: unknown[][] = [];
  const bets: unknown[][] = [];
  const wd = new Map<string, { player: string; at: string; amount: unknown; method: unknown; status: string; paidAt: string }>();
  const chBalance = new Map<string, number>();
  for (const e of events) {
    switch (e.type) {
      case "deposito": deposits.push([e.player_id, iso(e), e.amount, e.currency, "confirmado", e.method]); break;
      case "bonus_concedido": bonuses.push([e.player_id, iso(e), e.amount, e.bonus_type ?? "deposito", e.bonus_id ?? ""]); break;
      case "saque_solicitado": wd.set(String(e.transaction_id), { player: e.player_id, at: iso(e), amount: e.amount, method: e.method, status: "solicitado", paidAt: "" }); break;
      case "saque_pago": { const w = wd.get(String(e.transaction_id)); if (w) { w.status = "pago"; w.paidAt = iso(e); } break; }
      case "saque_recusado": { const w = wd.get(String(e.transaction_id)); if (w) w.status = "recusado"; break; }
      case "saldo_canal": chBalance.set(String(e.channel), Number(e.balance)); break;
      case "resumo_apostas":
        for (const g of (e.by_game as { game_id: string; provider: string; stake: number; payout: number; bets_count: number }[] | undefined) ?? [])
          bets.push([e.player_id, e.date, g.game_id, g.provider, Number(g.stake).toFixed(2), Number(g.payout).toFixed(2), g.bets_count]);
        break;
    }
  }
  const withdrawals = [...wd.values()].map((w) => [w.player, w.at, w.amount, w.status, w.paidAt, w.method]);
  const costs: unknown[][] = [];
  for (const [p, pct] of Object.entries(EXAMPLE_ROYALTY)) costs.push(["royalty_pct", p, pct]);
  costs.push(["creator_provider", "caiyuan-originals", 1], ["payment_fee_pct", "*", 1.5], ["tax_pct", "*", 10], ["sla_hours", "*", 24], ["license_cost_month", "*", 1000]);
  // saldo dos canais: o maior metodo fica curto (menos de 1 dia de media) para o relatorio mostrar um risco de liquidez real
  void chBalance;
  const paidBy = new Map<string, number>();
  for (const w of wd.values()) if (w.status === "pago") paidBy.set(String(w.method), (paidBy.get(String(w.method)) ?? 0) + Number(w.amount));
  const spanDays = Math.max(1, (new Date(sim.options.end).getTime() - new Date(sim.options.start).getTime()) / 86_400_000);
  [...paidBy].sort((a, b) => b[1] - a[1]).forEach(([method, total], i) => costs.push(["channel_balance", method, Math.round((total / spanDays) * (i === 0 ? 0.7 : i === 1 ? 2 : 12))]));
  return {
    "players.csv": csv(["player_id", "registered_at", "country", "source"], players),
    "deposits.csv": csv(["player_id", "at", "amount", "currency", "status", "method"], deposits),
    "withdrawals.csv": csv(["player_id", "requested_at", "amount", "status", "paid_at", "method"], withdrawals),
    "bonuses.csv": csv(["player_id", "at", "amount", "kind", "campaign"], bonuses),
    "bets.csv": csv(["player_id", "date", "game_id", "provider", "stake", "payout", "bets_count"], bets),
    "costs.csv": csv(["type", "key", "value"], costs),
  };
}
