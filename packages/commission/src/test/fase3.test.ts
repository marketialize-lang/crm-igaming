/**
 * Gabarito da spec fase 3 §3.9 (Ex. 1–9), resultado exato ao centavo, mais regras de §3.4–3.7.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateCpa } from "../cpa.js";
import { Dec } from "../decimal.js";
import { fxTable } from "../fx.js";
import { routePeriod } from "../periods.js";
import { ngrOf, revshareStep, tiered, normalizeFaixas } from "../revshare.js";
import { assertNoCycle, closeStatement, computeInfluencerPeriod, computeTreePeriod, type TreeNode } from "../statement.js";
import { EMPTY_STATE, type CpaParams, type CpaPlayer } from "../types.js";
import { noFx } from "../fx.js";
import { bonus, cb, closeAt, eqMoney, ggr, runSequence, TZ, usd } from "./helpers.js";

// --------------------------------------------------------------------------- Ex. 1
test("Ex.1 RevShare 30% com prejuizo acumulado: 2.400 / 0 / 1.500; sem carry o mes 3 = 3.300", () => {
  const money = [ggr("p", "2026-01-15", 10000), bonus("p", "2026-01-10", 2000), ggr("p", "2026-02-15", -5000), bonus("p", "2026-02-10", 1000), ggr("p", "2026-03-15", 12000), bonus("p", "2026-03-10", 1000)];
  const periods = ["2026-01", "2026-02", "2026-03"];
  const r = runSequence(periods, { influencerId: "inf", deals: [usd({ revshare: { pct: "0.30", carry: true } })], money, players: [] });
  const m = (p: string) => r.get(p)!.statement.resumo;
  eqMoney(m("2026-01").ngr, 8000);
  eqMoney(m("2026-01").total, "2400.00");
  eqMoney(m("2026-02").ngr, -6000);
  eqMoney(m("2026-02").total, 0);
  eqMoney(m("2026-02").carryNovo, -6000);
  eqMoney(m("2026-03").carryAnterior, -6000);
  eqMoney(m("2026-03").base, 5000);
  eqMoney(m("2026-03").total, "1500.00");
  eqMoney(m("2026-03").carryNovo, 0);

  const sem = runSequence(periods, { influencerId: "inf", deals: [usd({ revshare: { pct: "0.30", carry: false } })], money, players: [] });
  eqMoney(sem.get("2026-03")!.statement.resumo.total, "3300.00");
  eqMoney(Dec.of(sem.get("2026-03")!.statement.resumo.total).sub(m("2026-03").total), 1800);
});

// --------------------------------------------------------------------------- Ex. 2
test("Ex.2 taxa admin 10% e imposto 5%: NGR 13.500, comissao 3.375", () => {
  const f = [ggr("p", "2026-03-15", 20000), bonus("p", "2026-03-10", 3000), cb("p", "2026-03-20", 500)].map((x) => ({ ...x, amount: Dec.of(x.amount) }));
  const n = ngrOf(f, { taxaAdminPct: "0.10", impostoPct: "0.05" });
  eqMoney(n.taxaAdmin, 2000);
  eqMoney(n.imposto, 1000);
  eqMoney(n.ngr, 13500);
  eqMoney(revshareStep(n.ngr, 0, { pct: "0.25", carry: true }).comissao, "3375.00");
  // sem taxa quando GGR <= 0
  const neg = ngrOf([{ kind: "ggr", playerId: "p", day: "2026-03-01", amount: Dec.of(-100) }], { taxaAdminPct: "0.10", impostoPct: "0.05" });
  eqMoney(neg.taxaAdmin, 0);
  eqMoney(neg.ngr, -100);
});

// --------------------------------------------------------------------------- Ex. 3
const cpaEx3: CpaParams = { valor: 50, minDepositosValor: 30, minDepositosQtd: 1, minApostaValida: 50, janelaQualificacaoDias: 30, carenciaDias: 14, janelaEstornoDias: 60 };
const dep = (at: string, amount: number) => ({ at, amount: String(amount), currency: "USD" });
const stake = (day: string, amount: number) => ({ day, amount: String(amount), currency: "USD" });

function ex3Players(): CpaPlayer[] {
  return [
    { playerId: "A", deposits: [dep("2026-03-01T10:00:00Z", 20), dep("2026-03-05T10:00:00Z", 20)], stakes: [stake("2026-03-03", 120)], chargebacks: [] },
    { playerId: "B", deposits: [dep("2026-03-02T10:00:00Z", 10)], stakes: [stake("2026-03-04", 300)], chargebacks: [] },
    { playerId: "C", deposits: [dep("2026-03-03T10:00:00Z", 100)], stakes: [stake("2026-03-04", 200)], chargebacks: [], fraude: { abertoEm: "2026-03-03T11:00:00Z" } },
    { playerId: "D", deposits: [dep("2026-03-04T10:00:00Z", 35)], stakes: [stake("2026-03-04", 60)], chargebacks: [{ at: "2026-04-20T15:00:00Z" }] },
    { playerId: "E", deposits: [dep("2026-03-03T11:00:00Z", 30)], stakes: [stake("2026-03-04", 50)], chargebacks: [], fraude: { abertoEm: "2026-03-03T11:00:00Z", decisao: "confirmar", decididoEm: "2026-03-10T12:00:00Z" } },
  ];
}

test("Ex.3 qualificacao na data do ULTIMO criterio; carencia a partir dela", () => {
  const ctx = { tz: TZ, moeda: "USD", fx: noFx, asOf: "2026-04-05T00:00:00Z" };
  const [A, B, C, D, E] = ex3Players().map((p) => evaluateCpa(p, cpaEx3, ctx));
  assert.equal(A!.qualificadoEm, "2026-03-05");
  assert.equal(A!.aprovavelEm, "2026-03-19");
  assert.equal(A!.status, "aprovavel");
  assert.equal(B!.status, "nao_qualificado");
  assert.equal(C!.status, "em_revisao");
  assert.equal(D!.qualificadoEm, "2026-03-04");
  assert.equal(D!.aprovavelEm, "2026-03-18");
  assert.equal(E!.status, "cancelada");
  // antes do fim da carencia: em carencia
  assert.equal(evaluateCpa(ex3Players()[0]!, cpaEx3, { ...ctx, asOf: "2026-03-10T00:00:00Z" }).status, "em_carencia");
  // B ainda dentro da janela de 30 dias: aguardando
  assert.equal(evaluateCpa(ex3Players()[1]!, cpaEx3, { ...ctx, asOf: "2026-03-20T00:00:00Z" }).status, "aguardando_qualificacao");
});

test("Ex.3 marco = 100,00 (A + D); abril = -50,00 de estorno do D (pago 05/04, chargeback 20/04)", () => {
  const r = runSequence(["2026-03", "2026-04"], {
    influencerId: "inf",
    deals: [usd({ desde: "2026-03", cpa: cpaEx3 })],
    money: [],
    players: ex3Players(),
    pagamentosCpa: [{ playerId: "D", pagoEm: "2026-04-05T12:00:00Z" }, { playerId: "A", pagoEm: "2026-04-05T12:00:00Z" }],
  });
  const mar = r.get("2026-03")!.statement;
  eqMoney(mar.resumo.cpa, "100.00");
  eqMoney(mar.resumo.total, "100.00");
  assert.deepEqual(mar.linhas.filter((l) => l.tipo === "cpa").map((l) => l.playerId).sort(), ["A", "D"]);
  const abr = r.get("2026-04")!.statement;
  eqMoney(abr.resumo.cpa, 0);
  eqMoney(abr.resumo.estornos, "-50.00");
  eqMoney(abr.resumo.total, "-50.00");
  const est = abr.linhas.find((l) => l.tipo === "estorno")!;
  assert.equal(est.playerId, "D");
  assert.equal(est.periodoRef, "2026-03");
});

test("CPA: chargeback fora da janela de estorno (61 dias apos o pagamento) nao estorna", () => {
  const players = ex3Players().filter((p) => p.playerId === "D");
  players[0]!.chargebacks = [{ at: "2026-06-06T00:00:00Z" }];
  const r = runSequence(["2026-03", "2026-04", "2026-05", "2026-06"], { influencerId: "inf", deals: [usd({ desde: "2026-03", cpa: cpaEx3 })], money: [], players, pagamentosCpa: [{ playerId: "D", pagoEm: "2026-04-05T00:00:00Z" }] });
  eqMoney(r.get("2026-06")!.statement.resumo.estornos, 0);
});

test("CPA: contado e ainda nao pago, cancelado depois do fechamento => linha negativa no periodo aberto", () => {
  const players = ex3Players().filter((p) => p.playerId === "A");
  players[0]!.fraude = { abertoEm: "2026-04-10T00:00:00Z", decisao: "confirmar", decididoEm: "2026-04-12T00:00:00Z" };
  const r = runSequence(["2026-03", "2026-04"], { influencerId: "inf", deals: [usd({ desde: "2026-03", cpa: cpaEx3 })], money: [], players });
  eqMoney(r.get("2026-03")!.statement.resumo.cpa, 50);
  eqMoney(r.get("2026-04")!.statement.resumo.estornos, -50);
});

test("CPA: teto por periodo empurra o excedente para o periodo seguinte, por ordem de qualificacao", () => {
  const players: CpaPlayer[] = ["p1", "p2", "p3"].map((id, i) => ({ playerId: id, deposits: [dep(`2026-03-0${i + 1}T10:00:00Z`, 50)], stakes: [], chargebacks: [] }));
  const deal = usd({ desde: "2026-03", cpa: { valor: 30, carenciaDias: 0, tetoPorPeriodo: 2 } });
  const r = runSequence(["2026-03", "2026-04"], { influencerId: "inf", deals: [deal], money: [], players });
  const mar = r.get("2026-03")!.statement;
  eqMoney(mar.resumo.cpa, 60);
  assert.equal(mar.cpa.find((c) => c.playerId === "p3")!.naFilaDoTeto, true);
  const abr = r.get("2026-04")!.statement;
  eqMoney(abr.resumo.cpa, 30);
  assert.equal(abr.linhas.find((l) => l.tipo === "cpa")!.periodoRef, "2026-03");
});

// --------------------------------------------------------------------------- Ex. 4
test("Ex.4 hibrido: 3 x 30 + 15% x 4.000 = 690,00", () => {
  const players: CpaPlayer[] = ["p1", "p2", "p3"].map((id) => ({ playerId: id, deposits: [dep("2026-03-01T12:00:00Z", 50)], stakes: [], chargebacks: [] }));
  const r = runSequence(["2026-03"], {
    influencerId: "inf",
    deals: [usd({ desde: "2026-03", cpa: { valor: 30, minDepositosValor: 20 }, revshare: { pct: "0.15", carry: true } })],
    money: [ggr("p1", "2026-03-20", 4000)],
    players,
  });
  const s = r.get("2026-03")!.statement.resumo;
  eqMoney(s.cpa, 90);
  eqMoney(s.revshare, 600);
  eqMoney(s.total, "690.00");
  assert.equal(s.qualificados, 3);
});

// --------------------------------------------------------------------------- Ex. 5
test("Ex.5 minimo garantido 500: paga 500/500/550; o minimo nao zera o carry", () => {
  const r = runSequence(["2026-01", "2026-02", "2026-03"], {
    influencerId: "inf",
    deals: [usd({ revshare: { pct: "0.25", carry: true }, minimo: 500 })],
    money: [ggr("p", "2026-01-15", 1200), ggr("p", "2026-02-15", -800), ggr("p", "2026-03-15", 3000)],
    players: [],
  });
  const m = (p: string) => r.get(p)!.statement.resumo;
  eqMoney(m("2026-01").revshare, 300);
  eqMoney(m("2026-01").complemento, 200);
  eqMoney(m("2026-01").total, "500.00");
  eqMoney(m("2026-02").complemento, 500);
  eqMoney(m("2026-02").total, "500.00");
  eqMoney(m("2026-02").carryNovo, -800);
  eqMoney(m("2026-03").base, 2200);
  eqMoney(m("2026-03").revshare, "550.00");
  eqMoney(m("2026-03").complemento, 0);
  eqMoney(m("2026-03").total, "550.00");
});

// --------------------------------------------------------------------------- Ex. 6
test("Ex.6 override do pai: 300 / 0 (cadastros sem jogo) / 10 (sem o complemento do filho)", () => {
  const periods = ["2026-01", "2026-02", "2026-03"];
  const pai = [usd({ revshare: { pct: "0.20", carry: true }, overridePct: "0.10" })];
  const filho = [usd({ revshare: { pct: "0.30", carry: true } }), usd({ desde: "2026-03", revshare: { pct: "0.30", carry: true }, minimo: 500 })];
  const filhoMoney = [ggr("s1", "2026-01-15", 10000), ggr("s1", "2026-03-15", "333.34")];
  const prev = new Map([["P", EMPTY_STATE], ["S", EMPTY_STATE]]);
  const closings: { periodo: string; fechadoEm: string }[] = [];
  const res: Record<string, Record<string, { total: string; override: string; revshare: string; complemento: string }>> = { P: {}, S: {} };
  for (const p of periods) {
    const nodes: TreeNode[] = [
      { input: { influencerId: "P", periodo: p, tz: TZ, asOf: closeAt(p), deals: pai, fx: noFx, prev: prev.get("P")!, closings: [...closings], money: [], players: [] } },
      { paiId: "P", nome: "Filho S", input: { influencerId: "S", periodo: p, tz: TZ, asOf: closeAt(p), deals: filho, fx: noFx, prev: prev.get("S")!, closings: [...closings], money: filhoMoney, players: Array.from({ length: p === "2026-02" ? 40 : 0 }, (_, i) => ({ playerId: `m2-${i}`, deposits: [], stakes: [], chargebacks: [] })) } },
    ];
    const out = computeTreePeriod(nodes);
    for (const [id, r] of out) {
      res[id]![p] = r.statement.resumo;
      prev.set(id, r.next);
    }
    closings.push({ periodo: p, fechadoEm: closeAt(p) });
  }
  eqMoney(res.S!["2026-01"]!.total, 3000);
  eqMoney(res.P!["2026-01"]!.override, "300.00");
  eqMoney(res.P!["2026-02"]!.override, 0);
  eqMoney(res.S!["2026-03"]!.revshare, "100.00");
  eqMoney(res.S!["2026-03"]!.complemento, "400.00");
  eqMoney(res.S!["2026-03"]!.total, "500.00");
  eqMoney(res.P!["2026-03"]!.override, "10.00");
});

test("Hierarquia: ciclo e recusado; override e 0 quando a comissao do filho e 0", () => {
  assert.throws(() => assertNoCycle(new Map([["A", "B"], ["B", "A"]])), /ciclo/);
  const r = computeInfluencerPeriod({ influencerId: "P", periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals: [usd({ overridePct: "0.10", fixo: { valor: 100, periodicidade: "mes" } })], fx: noFx, prev: EMPTY_STATE, closings: [], money: [], players: [], filhos: [{ influencerId: "S", baseOverride: "0", moeda: "USD" }] });
  eqMoney(r.statement.resumo.override, 0);
  eqMoney(r.statement.resumo.fixo, 100);
  // fixo do pai nao entra na base de override que ELE passaria para cima
  eqMoney(r.statement.resumo.baseOverride, 0);
});

// --------------------------------------------------------------------------- Ex. 7
test("Ex.7 moeda: GGR R$ 5.000 a 5,00 + R$ 2.200 a 5,50 = US$ 1.400; NGR 1.300; RevShare 390,00", () => {
  const fx = fxTable([
    { day: "2026-03-05", base: "USD", quote: "BRL", rate: "5.00" },
    { day: "2026-03-06", base: "USD", quote: "BRL", rate: "5.00" },
    { day: "2026-03-20", base: "USD", quote: "BRL", rate: "5.50" },
  ]);
  const r = runSequence(["2026-03"], {
    influencerId: "inf",
    fx,
    deals: [usd({ desde: "2026-03", revshare: { pct: "0.30", carry: true } })],
    money: [ggr("p", "2026-03-05", 5000, "BRL"), ggr("p", "2026-03-20", 2200, "BRL"), bonus("p", "2026-03-06", 500, "BRL")],
    players: [],
  });
  const s = r.get("2026-03")!.statement.resumo;
  eqMoney(s.ggr, 1400);
  eqMoney(s.bonus, 100);
  eqMoney(s.ngr, 1300);
  eqMoney(s.total, "390.00");
  // sem taxa do dia => erro explicito (nunca chuta)
  assert.throws(() => fx.convert(1, "BRL", "USD", "2026-03-07"), /sem taxa/);
});

// --------------------------------------------------------------------------- Ex. 8
test("Ex.8 evento atrasado: marco nao muda (mesmo hash); abril recebe ajuste +1.000 ref. 03/2026", () => {
  const deals = [usd({ desde: "2026-03", revshare: { pct: "0.30", carry: true } })];
  const noPrazo = [ggr("p", "2026-03-15", 8000), ggr("p", "2026-04-08", 2000)];
  const atrasado = ggr("p", "2026-03-28", 1000, "USD", "2026-04-10T09:00:00Z");
  const closeTimes = { "2026-03": "2026-04-05T00:00:00Z" };
  const sem = runSequence(["2026-03", "2026-04"], { influencerId: "inf", deals, money: noPrazo, players: [] }, closeTimes);
  const com = runSequence(["2026-03", "2026-04"], { influencerId: "inf", deals, money: [...noPrazo, atrasado], players: [] }, closeTimes);
  assert.equal(com.get("2026-03")!.hash, sem.get("2026-03")!.hash, "snapshot de marco nao pode mudar");
  eqMoney(com.get("2026-03")!.statement.resumo.total, 2400);
  const abr = com.get("2026-04")!.statement;
  eqMoney(abr.resumo.ngr, 2000);
  eqMoney(abr.resumo.ajustesNgr, 1000);
  eqMoney(abr.resumo.base, 3000);
  eqMoney(abr.resumo.total, 900);
  assert.deepEqual(abr.ajustesRef, ["2026-03"]);
  eqMoney(Dec.of(abr.resumo.total).sub(sem.get("2026-04")!.statement.resumo.total), 300);
  // roteamento puro
  assert.deepEqual(routePeriod("2026-03", "2026-04-10T09:00:00Z", [{ periodo: "2026-03", fechadoEm: "2026-04-05T00:00:00Z" }]), { periodo: "2026-04", ajusteDe: "2026-03" });
  assert.deepEqual(routePeriod("2026-03", "2026-04-01T09:00:00Z", [{ periodo: "2026-03", fechadoEm: "2026-04-05T00:00:00Z" }]), { periodo: "2026-03" });
});

test("Ex.8 (variante A2/R4): com abril negativo o ajuste NAO vale +300 cheio", () => {
  const deals = [usd({ desde: "2026-03", revshare: { pct: "0.30", carry: true } })];
  const money = [ggr("p", "2026-03-15", 8000), ggr("p", "2026-04-08", -500), ggr("p", "2026-03-28", 1000, "USD", "2026-04-10T09:00:00Z")];
  const r = runSequence(["2026-03", "2026-04"], { influencerId: "inf", deals, money, players: [] }, { "2026-03": "2026-04-05T00:00:00Z" });
  eqMoney(r.get("2026-04")!.statement.resumo.base, 500);
  eqMoney(r.get("2026-04")!.statement.resumo.total, 150);
});

test("Snapshot: reprocessar os mesmos eventos (em outra ordem) gera o mesmo hash", () => {
  const deals = [usd({ desde: "2026-03", revshare: { pct: "0.30", carry: true } })];
  const money = [ggr("a", "2026-03-15", 8000), bonus("b", "2026-03-02", 300), ggr("b", "2026-03-20", "123.45")];
  const h1 = runSequence(["2026-03"], { influencerId: "inf", deals, money, players: [] }).get("2026-03")!.hash;
  const h2 = runSequence(["2026-03"], { influencerId: "inf", deals, money: [...money].reverse(), players: [] }).get("2026-03")!.hash;
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.equal(closeStatement(runSequence(["2026-03"], { influencerId: "inf", deals, money, players: [] }).get("2026-03")!.statement, "x").hash, h1);
});

// --------------------------------------------------------------------------- Ex. 9
test("Ex.9 escalonado 25% ate 10.000 e 35% acima: base 14.000 => 3.900,00", () => {
  const faixas = normalizeFaixas({ faixas: [{ ate: 10000, pct: "0.25" }, { ate: null, pct: "0.35" }] });
  eqMoney(tiered(14000, faixas), "3900.00");
  eqMoney(tiered(10000, faixas), 2500);
  eqMoney(tiered(-1, faixas), 0);
  const r = runSequence(["2026-03"], { influencerId: "inf", deals: [usd({ desde: "2026-03", revshare: { carry: true, faixas: [{ ate: 10000, pct: "0.25" }, { ate: null, pct: "0.35" }] } })], money: [ggr("p", "2026-03-15", 14000)], players: [] });
  eqMoney(r.get("2026-03")!.statement.resumo.total, "3900.00");
  assert.throws(() => normalizeFaixas({ faixas: [{ ate: null, pct: 0.1 }, { ate: 5, pct: 0.2 }] }), /ultima/);
});

test("Fixo mensal e por entrega; versao do acordo vigente na data", () => {
  const deals = [usd({ fixo: { valor: 200, periodicidade: "mes" } }), usd({ desde: "2026-03", fixo: { valor: 150, periodicidade: "entrega" } })];
  const r = runSequence(["2026-02", "2026-03"], { influencerId: "inf", deals, money: [], players: [], entregas: [{ day: "2026-03-10", ref: "video 1" }, { day: "2026-03-20", ref: "video 2" }] });
  eqMoney(r.get("2026-02")!.statement.resumo.total, 200);
  eqMoney(r.get("2026-03")!.statement.resumo.total, 300);
  assert.deepEqual(r.get("2026-03")!.statement.versoes, ["2026-03"]);
});
