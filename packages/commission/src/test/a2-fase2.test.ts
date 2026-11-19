/**
 * Regressao dos defeitos do QA independente da fase 2 (docs/avaliacao/fase2-a2-componentes.md, secao 2): C-1 a C-7.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fxTable, noFx } from "../fx.js";
import { computeInfluencerPeriod, computeTreePeriod, type TreeNode } from "../statement.js";
import { attributeDeposit, computeTeamCommission, type AttributedDeposit, type Contact } from "../team.js";
import { EMPTY_STATE, type CarryState, type Closing, type CpaPlayer, type DealVersion } from "../types.js";
import { bonus, closeAt, eqMoney, ggr, runSequence, TZ, usd } from "./helpers.js";

const v = (id: string, desde: string, over: Partial<DealVersion> = {}): DealVersion => ({ id, desde, moeda: "USD", ...over });
const rs = (pct: string, carry = true, extra = {}) => ({ revshare: { pct, carry, ...extra } });

// --------------------------------------------------------------------------- C-1
test("C-1 (N3a/N3b): troca de acordo no meio do mes com +10k e -10k => NGR do mes 0, comissao 0, carry 0, nas duas ordens", () => {
  for (const [d1, d2] of [["2026-03-10", "2026-03-20"], ["2026-03-20", "2026-03-10"]]) {
    const r = runSequence(["2026-03"], { influencerId: "i", deals: [v("v1", "2026-03-01", rs("0.30")), v("v2", "2026-03-15", rs("0.30"))], money: [ggr("p", d1!, 10000), ggr("p", d2!, -10000)], players: [] });
    const m = r.get("2026-03")!.statement.resumo;
    eqMoney(m.ngr, 0, `ngr ${d1}`);
    eqMoney(m.revshare, 0, `comissao ${d1}`);
    eqMoney(m.carryNovo, 0, `carry ${d1}`);
  }
});

test("C-1 (N3e): v2 sem prejuizo acumulado nao faz o prejuizo sumir nem paga comissao em mes de NGR <= 0", () => {
  const deals = [v("v1", "2026-03-01", rs("0.30", true)), v("v2", "2026-03-15", rs("0.30", false))];
  const r = runSequence(["2026-03"], { influencerId: "i", deals, money: [ggr("p", "2026-03-10", 10000), ggr("p", "2026-03-20", -12000)], players: [] });
  const m = r.get("2026-03")!.statement.resumo;
  eqMoney(m.revshare, 0);
  eqMoney(m.carryNovo, 0, "carry pela versao do fim do mes (v2 sem carry)");
  const r2 = runSequence(["2026-03"], { influencerId: "i", deals: [v("v1", "2026-03-01", rs("0.30", false)), v("v2", "2026-03-15", rs("0.30", true))], money: [ggr("p", "2026-03-10", 10000), ggr("p", "2026-03-20", -12000)], players: [] });
  eqMoney(r2.get("2026-03")!.statement.resumo.carryNovo, -2000, "carry pela versao do fim do mes (v2 com carry)");
});

test("C-1 (N3f): taxa admin sobre o GGR do mes (+20k/-15k, 10% => 500), nao por segmento", () => {
  const deals = [v("v1", "2026-03-01", rs("0.30", true, { taxaAdminPct: "0.10" })), v("v2", "2026-03-15", rs("0.30", true, { taxaAdminPct: "0.10" }))];
  const r = runSequence(["2026-03"], { influencerId: "i", deals, money: [ggr("p", "2026-03-10", 20000), ggr("p", "2026-03-20", -15000)], players: [] });
  const m = r.get("2026-03")!.statement.resumo;
  eqMoney(m.ggr, 5000);
  eqMoney(m.taxaAdmin, 500);
  eqMoney(m.ngr, 4500);
  eqMoney(m.revshare, 1350);
});

test("C-1: exemplo do README — cada versao recebe a parte da base proporcional ao NGR positivo dos seus dias", () => {
  const deals = [v("v1", "2026-03-01", rs("0.30")), v("v2", "2026-03-15", rs("0.40"))];
  const prev: CarryState = { carry: "-1000", cpaContados: [], cpaEstornados: [] };
  // v1: +6.000 ; v2: +2.000 => NGR 8.000, base 7.000, pesos 75%/25% => 0,30x5.250 + 0,40x1.750 = 1.575 + 700 = 2.275
  const money = [ggr("p", "2026-03-10", 6000), ggr("p", "2026-03-20", 2000)];
  const r = computeInfluencerPeriod({ influencerId: "i", periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals, fx: noFx, prev, closings: [], money, players: [] });
  eqMoney(r.statement.resumo.base, 7000);
  eqMoney(r.statement.resumo.revshare, 2275);
  assert.match(r.statement.linhas.find((l) => l.tipo === "revshare")!.descricao, /75% da base pela versao v1; 25% da base pela versao v2/);
  // v2 com NGR negativo (-3.000) nao recebe parte: base 2.000 toda pela v1 => 600
  const r2 = computeInfluencerPeriod({ influencerId: "i", periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals, fx: noFx, prev, closings: [], money: [ggr("p", "2026-03-10", 6000), ggr("p", "2026-03-20", -3000)], players: [] });
  eqMoney(r2.statement.resumo.base, 2000);
  eqMoney(r2.statement.resumo.revshare, 600);
  // uma versao so: identico ao calculo antigo
  const r3 = computeInfluencerPeriod({ influencerId: "i", periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals: [usd(rs("0.30"))], fx: noFx, prev, closings: [], money: [ggr("p", "2026-03-10", 6000), bonus("p", "2026-03-11", 500)], players: [] });
  eqMoney(r3.statement.resumo.revshare, 1350);
});

// --------------------------------------------------------------------------- C-2
const cpaDeal = [usd({ cpa: { valor: "50", minDepositosValor: "30" } })];
const cpaPlayer = (id: string, chargebacks: { at: string }[] = []): CpaPlayer => ({ playerId: id, deposits: [{ at: "2026-03-04T10:00:00Z", amount: "100", currency: "USD" }], stakes: [], chargebacks });
const months = (from: string, n: number) => {
  const out = [from];
  for (let i = 1; i < n; i++) {
    const [y, m] = out.at(-1)!.split("-").map(Number) as [number, number];
    out.push(m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`);
  }
  return out;
};

test("C-2 (N2f): CPA nao pago — a janela de estorno conta do fechamento do periodo em que foi contado", () => {
  const late = runSequence(months("2026-03", 13), { influencerId: "i", deals: cpaDeal, players: [cpaPlayer("a", [{ at: "2027-03-20T15:00:00Z" }])], money: [] });
  eqMoney(late.get("2027-03")!.statement.resumo.estornos, 0);
  // dentro de 60 dias do fechamento de marco (05/04): estorna mesmo sem pagamento
  const inside = runSequence(months("2026-03", 3), { influencerId: "i", deals: cpaDeal, players: [cpaPlayer("b", [{ at: "2026-05-20T15:00:00Z" }])], money: [] });
  eqMoney(inside.get("2026-05")!.statement.resumo.estornos, -50);
  assert.match(inside.get("2026-05")!.statement.linhas.find((l) => l.tipo === "estorno")!.descricao, /cancelado apos fechamento/);
});

test("C-2 (N2g/N2h): pagoEm fica no estado; janela conta do pagamento; pagamento atrasado nao reabre a janela", () => {
  const r = runSequence(["2026-03", "2026-04"], { influencerId: "i", deals: cpaDeal, players: [cpaPlayer("d")], money: [], pagamentosCpa: [{ playerId: "d", pagoEm: "2026-04-05" }] });
  assert.equal(r.get("2026-04")!.next.cpaContados[0]!.pagoEm, "2026-04-05");
  // pago em 20/04 (15 dias apos o fechamento) e chargeback em 10/06 (51 dias apos o pagamento, 66 apos o fechamento): estorna
  const paid = runSequence(months("2026-03", 4), { influencerId: "i", deals: cpaDeal, players: [cpaPlayer("e", [{ at: "2026-06-10T15:00:00Z" }])], money: [], pagamentosCpa: [{ playerId: "e", pagoEm: "2026-04-20" }] });
  eqMoney(paid.get("2026-06")!.statement.resumo.estornos, -50);
  // pago em 30/12 (muito depois da janela do fechamento): chargeback em fev/2027 nao estorna
  const tarde = runSequence(months("2026-03", 12), { influencerId: "i", deals: cpaDeal, players: [cpaPlayer("f", [{ at: "2027-02-15T15:00:00Z" }])], money: [], pagamentosCpa: [{ playerId: "f", pagoEm: "2026-12-30" }] });
  eqMoney(tarde.get("2027-02")!.statement.resumo.estornos, 0);
});

// --------------------------------------------------------------------------- C-3
test("C-3 (N6a/N6b): empate exato de contatos — mesmo atendente com qualquer ordem da lista (menor id)", () => {
  const at = "2026-03-10T10:00:00Z";
  const A: Contact = { agentId: "agent-B", playerId: "x", at, valido: true };
  const B: Contact = { agentId: "agent-A", playerId: "x", at, valido: true };
  for (const isFtd of [true, false]) {
    const dep = { transactionId: "t", playerId: "x", at: "2026-03-11T10:00:00Z", isFtd, amount: "100", currency: "USD" };
    const r1 = attributeDeposit(dep, { contacts: [A, B], portfolio: [] });
    const r2 = attributeDeposit(dep, { contacts: [B, A], portfolio: [] });
    assert.equal(r1.resultado === "atendente" && r1.agentId, "agent-A");
    assert.equal(r2.resultado === "atendente" && r2.agentId, "agent-A");
  }
  // o mais recente continua vencendo, mesmo com id maior
  const recent: Contact = { agentId: "agent-Z", playerId: "x", at: "2026-03-10T11:00:00Z", valido: true };
  const r = attributeDeposit({ transactionId: "t", playerId: "x", at: "2026-03-11T10:00:00Z", isFtd: true, amount: "1", currency: "USD" }, { contacts: [recent, A, B], portfolio: [] });
  assert.equal(r.resultado === "atendente" && r.agentId, "agent-Z");
  // carteira com duas linhas no mesmo instante
  const port = [{ playerId: "x", agentId: "agent-Q", at }, { playerId: "x", agentId: "agent-P", at }];
  const dep = { transactionId: "t", playerId: "x", at: "2026-03-11T10:00:00Z", isFtd: false, amount: "1", currency: "USD" };
  const p1 = attributeDeposit(dep, { contacts: [A], portfolio: port });
  const p2 = attributeDeposit(dep, { contacts: [A], portfolio: [...port].reverse() });
  assert.equal(p1.resultado === "atendente" && p1.agentId, "agent-P");
  assert.equal(p2.resultado === "atendente" && p2.agentId, "agent-P");
});

// --------------------------------------------------------------------------- C-4
test("C-4 (N7f): saque que chega depois do fechamento vira ajuste no periodo seguinte (pct_liquido)", () => {
  const dep = (id: string, at: string, amount: string, agentId = "A"): AttributedDeposit => ({ transactionId: id, playerId: "Y", at, isFtd: false, amount, currency: "USD", attribution: { transactionId: id, resultado: "atendente", agentId } });
  const deps = [dep("c", "2026-03-20T10:00:00Z", "1000")];
  const wd = [{ playerId: "Y", at: "2026-03-25T10:00:00Z", amount: "800", currency: "USD", arrivedAt: "2026-04-10T00:00:00Z" }];
  const closings: Closing[] = [{ periodo: "2026-03", fechadoEm: "2026-04-05T00:00:00Z" }];
  const base = { tz: TZ, moeda: "USD", fx: noFx, regra: { tipo: "pct_liquido" as const, pct: "0.1" }, deposits: deps, withdrawals: wd, closings };
  const mar = computeTeamCommission({ ...base, periodo: "2026-03", asOf: "2026-04-05T00:00:00Z" });
  eqMoney(mar[0]!.valor, 100);
  const abr = computeTeamCommission({ ...base, periodo: "2026-04", asOf: "2026-05-05T00:00:00Z" });
  assert.equal(abr.length, 1);
  eqMoney(abr[0]!.ajusteSaques, 800);
  eqMoney(abr[0]!.valor, -80);
  assert.deepEqual(abr[0]!.ajustesRef, ["2026-03"]);
  // limitado ao que marco pagou: saque atrasado de 1.500 desconta so os 1.000 de base (=> -100)
  const abr2 = computeTeamCommission({ ...base, withdrawals: [{ ...wd[0]!, amount: "1500" }], periodo: "2026-04", asOf: "2026-05-05T00:00:00Z" });
  eqMoney(abr2[0]!.valor, -100);
  // com deposito em abril o ajuste sai do valor de abril: 10% x (2.000 - 800) = 120
  const abr3 = computeTeamCommission({ ...base, deposits: [...deps, dep("d", "2026-04-02T10:00:00Z", "2000")], periodo: "2026-04", asOf: "2026-05-05T00:00:00Z" });
  eqMoney(abr3[0]!.valor, 120);
  // saque no prazo continua no proprio mes
  const noPrazo = computeTeamCommission({ ...base, withdrawals: [{ ...wd[0]!, arrivedAt: "2026-03-25T10:00:00Z" }], periodo: "2026-03", asOf: "2026-04-05T00:00:00Z" });
  eqMoney(noPrazo[0]!.valor, 20);
});

// --------------------------------------------------------------------------- C-5 / C-7
function tree(per: string, prevS: CarryState, prevP: CarryState, closings: Closing[], player: CpaPlayer, filhoMoeda = "USD", fx = noFx) {
  const fe = closeAt(per);
  const s: TreeNode = { input: { influencerId: "S", periodo: per, tz: TZ, asOf: fe, deals: [{ desde: "2026-01", moeda: filhoMoeda, cpa: { valor: "50", minDepositosValor: "30" } }], fx, prev: prevS, closings: [...closings], money: [], players: [player], pagamentosCpa: [{ playerId: player.playerId, pagoEm: "2026-04-05" }] }, paiId: "P" };
  const p: TreeNode = { input: { influencerId: "P", periodo: per, tz: TZ, asOf: fe, deals: [{ desde: "2026-01", moeda: "USD", overridePct: "0.1", minimo: "100" }], fx, prev: prevP, closings: [...closings], money: [], players: [] } };
  return computeTreePeriod([p, s]);
}

test("C-5 (N5f): CPA do filho estornado gera estorno do override do pai, fora do minimo garantido", () => {
  const pl: CpaPlayer = { playerId: "e", deposits: [{ at: "2026-03-04T10:00:00Z", amount: "100", currency: "USD" }], stakes: [], chargebacks: [{ at: "2026-04-20T15:00:00Z" }] };
  const mar = tree("2026-03", EMPTY_STATE, EMPTY_STATE, [], pl);
  eqMoney(mar.get("P")!.statement.resumo.override, 5);
  const abr = tree("2026-04", mar.get("S")!.next, mar.get("P")!.next, [{ periodo: "2026-03", fechadoEm: closeAt("2026-03") }], pl);
  const p = abr.get("P")!.statement;
  eqMoney(abr.get("S")!.statement.resumo.baseOverride, -50);
  eqMoney(p.resumo.override, 0);
  eqMoney(p.resumo.estornos, -5);
  eqMoney(p.resumo.complemento, 100, "o minimo nao absorve o estorno");
  eqMoney(p.resumo.total, 95);
  assert.ok(p.linhas.some((l) => l.tipo === "estorno" && l.filhoId === "S" && l.valor === "-5.00"));
});

test("C-7 (N4e): override entre moedas usa a ultima taxa disponivel ate o fim do mes", () => {
  const fx = fxTable([{ day: "2026-03-05", base: "USD", quote: "BRL", rate: "5" }]);
  const pl: CpaPlayer = { playerId: "e", deposits: [{ at: "2026-03-01T10:00:00Z", amount: "500", currency: "BRL" }], stakes: [], chargebacks: [] };
  const fxAll = fxTable([{ day: "2026-03-01", base: "USD", quote: "BRL", rate: "5" }, { day: "2026-03-05", base: "USD", quote: "BRL", rate: "5" }]);
  const r = tree("2026-03", EMPTY_STATE, EMPTY_STATE, [], pl, "BRL", { convert: (a, f, t, d) => (d === "2026-03-01" ? fxAll : fx).convert(a, f, t, d) });
  // filho: CPA 50 BRL => 10 USD => override 1,00
  eqMoney(r.get("P")!.statement.resumo.override, 1);
  // sem nenhuma taxa nos 31 dias anteriores: erro explicito
  assert.throws(() => tree("2026-03", EMPTY_STATE, EMPTY_STATE, [], pl, "BRL", { convert: (a, f, t, d) => (d === "2026-03-01" ? fxAll : noFx).convert(a, f, t, d) }), /MissingFxRate|sem taxa/);
});

// --------------------------------------------------------------------------- C-6
test("C-6 (N8): CPA liberado por fraude descartada depois do fechamento entra como ajuste, sem dizer 'teto'", () => {
  const pl: CpaPlayer = { playerId: "C", deposits: [{ at: "2026-03-03T10:00:00Z", amount: "100", currency: "USD" }], stakes: [], chargebacks: [], fraude: { abertoEm: "2026-03-03T11:00:00Z", decisao: "descartar", decididoEm: "2026-04-10T00:00:00Z" } };
  const r = runSequence(["2026-03", "2026-04"], { influencerId: "i", deals: [usd({ cpa: { valor: "50", minDepositosValor: "30" } })], players: [pl], money: [] });
  eqMoney(r.get("2026-03")!.statement.resumo.cpa, 0);
  const abr = r.get("2026-04")!.statement;
  eqMoney(abr.resumo.cpa, 50);
  const l = abr.linhas.find((x) => x.tipo === "cpa")!;
  assert.ok(!l.descricao.includes("teto"), l.descricao);
  assert.equal(l.periodoRef, "2026-03");
  assert.deepEqual(abr.ajustesRef, ["2026-03"]);
});
