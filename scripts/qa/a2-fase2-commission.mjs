/**
 * A2 (QA) — casos NOVOS para @crm/commission, fora do gabarito da spec. Esperado calculado a mao (ver comentarios).
 * Uso: node scripts/qa/a2-fase2-commission.mjs   (precisa de packages/commission/dist — `pnpm --filter @crm/commission build`)
 * Saida: uma linha por verificacao (OK/FALHA/OBS) e scripts/qa/out/a2-fase2-commission.json.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import {
  Dec, noFx, fxTable, computeInfluencerPeriod, computeTreePeriod, attributeDeposit, computeTeamCommission,
  EMPTY_STATE, addDays, lastDayOfPeriod,
} from "../../packages/commission/dist/index.js";

const TZ = "UTC";
const out = [];
function check(id, desc, got, exp) {
  const ok = typeof exp === "function" ? exp(got) : String(got) === String(exp);
  out.push({ id, desc, ok, got: String(got), exp: typeof exp === "function" ? "(predicado)" : String(exp) });
  console.log(`${ok ? "OK   " : "FALHA"} ${id} ${desc} — obtido ${got}${typeof exp === "function" ? "" : `, esperado ${exp}`}`);
}
function obs(id, desc, got) {
  out.push({ id, desc, ok: null, got: String(got) });
  console.log(`OBS   ${id} ${desc} — ${got}`);
}
const closeAt = (p) => `${addDays(lastDayOfPeriod(p), 5)}T00:00:00Z`;
const ggr = (playerId, day, amount, currency = "USD", arrivedAt) => ({ kind: "ggr", playerId, day, amount: String(amount), currency, arrivedAt });
const bonus = (playerId, day, amount, currency = "USD") => ({ kind: "bonus_concedido", playerId, day, amount: String(amount), currency });

function run(periods, base, closeTimes = {}) {
  let prev = EMPTY_STATE;
  const closings = [];
  const res = new Map();
  for (const p of periods) {
    const fechadoEm = closeTimes[p] ?? closeAt(p);
    const r = computeInfluencerPeriod({ fx: noFx, tz: TZ, ...base, periodo: p, asOf: fechadoEm, prev, closings: [...closings] });
    res.set(p, r);
    closings.push({ periodo: p, fechadoEm });
    prev = r.next;
  }
  return res;
}
const S = (r, p) => r.get(p).statement.resumo;

// ---------------------------------------------------------------- N1 prejuizo seguido de lucro
{
  // RevShare 30% com carry. Jan NGR -6.000 (GGR -5.000, bonus 1.000); Fev NGR +4.000; Mar NGR +3.000.
  // Jan: base -6000 -> 0, carry -6000. Fev: base -2000 -> 0, carry -2000. Mar: base 1000 -> 300, carry 0.
  const r = run(["2026-01", "2026-02", "2026-03"], {
    influencerId: "N1", deals: [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.30", carry: true } }], players: [],
    money: [ggr("p", "2026-01-15", -5000), bonus("p", "2026-01-10", 1000), ggr("p", "2026-02-15", 4000), ggr("p", "2026-03-15", 3000)],
  });
  check("N1a", "jan total", S(r, "2026-01").total, "0.00");
  check("N1b", "jan carry", S(r, "2026-01").carryNovo, "-6000.00000000");
  check("N1c", "fev total (base -2000)", S(r, "2026-02").total, "0.00");
  check("N1d", "fev carry", S(r, "2026-02").carryNovo, "-2000.00000000");
  check("N1e", "mar total (base 1000 x 30%)", S(r, "2026-03").total, "300.00");
  check("N1f", "mar carry zerado", S(r, "2026-03").carryNovo, "0.00000000");
  // Escalonado com carry: 25% ate 10.000, 35% acima. Jan -4.000; Fev +18.000 -> base 14.000 -> 3.900
  const r2 = run(["2026-01", "2026-02"], {
    influencerId: "N1T", deals: [{ desde: "2026-01", moeda: "USD", revshare: { faixas: [{ ate: "10000", pct: "0.25" }, { ate: null, pct: "0.35" }], carry: true } }], players: [],
    money: [ggr("p", "2026-01-15", -4000), ggr("p", "2026-02-15", 18000)],
  });
  check("N1g", "escalonado: base 14.000 apos carry -4.000", S(r2, "2026-02").revshare, "3900.00");
  // Taxa admin com GGR negativo no mes de prejuizo: nao cobra taxa (GGR<=0)
  const r3 = run(["2026-01"], { influencerId: "N1A", deals: [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.3", carry: true, taxaAdminPct: "0.1" } }], players: [], money: [ggr("p", "2026-01-15", -1000)] });
  check("N1h", "taxa admin 0 com GGR negativo", S(r3, "2026-01").taxaAdmin, "0.00");
}

// ---------------------------------------------------------------- N2 estorno apos periodo fechado
const cpaDeal = { desde: "2026-01", moeda: "USD", cpa: { valor: "50", minDepositosValor: "30", minDepositosQtd: 1, carenciaDias: 14, janelaEstornoDias: 60 } };
function cpaPlayer(id, ftd, cbs = []) {
  return { playerId: id, deposits: [{ at: `${ftd}T10:00:00Z`, amount: "35", currency: "USD" }], stakes: [], chargebacks: cbs };
}
{
  // FTD 04/03 qualifica 04/03, aprovavel 18/03 -> CPA 50 em marco. Pago 05/04. Chargeback em 20/04 que so CHEGA em 10/05,
  // depois do fechamento de abril (05/05). Esperado: abril nao muda (0); maio recebe -50 com ref 2026-03.
  const pl = cpaPlayer("D", "2026-03-04", [{ at: "2026-04-20T15:00:00Z", arrivedAt: "2026-05-10T00:00:00Z" }]);
  const r = run(["2026-03", "2026-04", "2026-05"], { influencerId: "N2", deals: [cpaDeal], players: [pl], money: [], pagamentosCpa: [{ playerId: "D", pagoEm: "2026-04-05" }] });
  check("N2a", "marco CPA", S(r, "2026-03").cpa, "50.00");
  check("N2b", "abril sem estorno (chargeback ainda nao chegou)", S(r, "2026-04").estornos, "0.00");
  check("N2c", "maio recebe o estorno atrasado", S(r, "2026-05").estornos, "-50.00");
  const l = r.get("2026-05").statement.linhas.find((x) => x.tipo === "estorno");
  check("N2d", "linha de estorno referencia 2026-03", l?.periodoRef, "2026-03");
  // Mesmo chargeback, mas 70 dias depois do pagamento (14/06): fora da janela -> sem estorno
  const pl2 = cpaPlayer("D2", "2026-03-04", [{ at: "2026-06-14T15:00:00Z" }]);
  const r2 = run(["2026-03", "2026-04", "2026-05", "2026-06"], { influencerId: "N2b", deals: [cpaDeal], players: [pl2], money: [], pagamentosCpa: [{ playerId: "D2", pagoEm: "2026-04-05" }] });
  check("N2e", "chargeback 70 dias apos pagamento -> sem estorno", S(r2, "2026-06").estornos, "0.00");
  // DEFEITO? CPA contado em marco e NUNCA marcado como pago; chargeback 1 ano depois -> estorno mesmo assim (janela sem fim)
  const pl3 = cpaPlayer("D3", "2026-03-04", [{ at: "2027-03-20T15:00:00Z" }]);
  const ps = ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03"];
  const r3 = run(ps, { influencerId: "N2c", deals: [cpaDeal], players: [pl3], money: [] });
  check("N2f", "CPA nao pago + chargeback 12 meses depois: esperado sem estorno (fora de qualquer janela de 60d)", S(r3, "2027-03").estornos, "0.00");
  // Pagamento informado so no periodo em que ocorreu: o estado (cpaContados.pagoEm) guarda a data?
  const r4 = run(["2026-03", "2026-04"], { influencerId: "N2d", deals: [cpaDeal], players: [cpaPlayer("D4", "2026-03-04")], money: [], pagamentosCpa: [{ playerId: "D4", pagoEm: "2026-04-05" }] });
  obs("N2g", "CarryState.cpaContados[].pagoEm apos o periodo do pagamento", JSON.stringify(r4.get("2026-04").next.cpaContados));
  // Pago muito tarde: pago 300 dias depois, chargeback 350 dias depois da qualificacao -> estorna (janela conta do pagamento)
  const pl5 = cpaPlayer("D5", "2026-03-04", [{ at: "2027-02-15T15:00:00Z" }]);
  const r5 = run(ps.slice(0, 12), { influencerId: "N2e", deals: [cpaDeal], players: [pl5], money: [], pagamentosCpa: [{ playerId: "D5", pagoEm: "2026-12-30" }] });
  obs("N2h", "pago em 30/12 (9 meses apos), chargeback 15/02/2027 (348d apos qualificar) -> estorno em fev/2027", S(r5, "2027-02").estornos);
}

// ---------------------------------------------------------------- N3 troca de acordo no meio do mes
{
  // v1 RevShare 30% (carry) ate 14/03; v2 RevShare 30% (carry) a partir de 15/03 — so muda, ex., o id/obs.
  // NGR do mes: +10.000 em 10/03 e -10.000 em 20/03 => NGR do mes = 0. Pela formula de §3.3 (por periodo):
  // base = 0 -> comissao 0; carry 0.
  const deals = [{ id: "v1", desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true } }, { id: "v2", desde: "2026-03-15", moeda: "USD", revshare: { pct: "0.3", carry: true } }];
  const r = run(["2026-03", "2026-04"], { influencerId: "N3", deals, players: [], money: [ggr("p", "2026-03-10", 10000), ggr("p", "2026-03-20", -10000), ggr("p", "2026-04-10", 10000)] });
  check("N3a", "mes com NGR liquido 0 e troca de versao (mesmo %): comissao", S(r, "2026-03").revshare, "0.00");
  check("N3b", "carry ao fim do mes", S(r, "2026-03").carryNovo, "0.00000000");
  obs("N3c", "soma mar+abr com segmentos (esperado por periodo: 0 + 3000 = 3000)", `${S(r, "2026-03").total} + ${S(r, "2026-04").total}`);
  // Ordem inversa (prejuizo antes, lucro depois): segmentos compensam
  const r2 = run(["2026-03"], { influencerId: "N3x", deals, players: [], money: [ggr("p", "2026-03-10", -10000), ggr("p", "2026-03-20", 10000)] });
  check("N3d", "ordem inversa (-10k, +10k): comissao", S(r2, "2026-03").revshare, "0.00");
  // v2 sem prejuizo acumulado: lucro antes, prejuizo depois -> prejuizo do mes some
  const deals3 = [{ id: "v1", desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true } }, { id: "v2", desde: "2026-03-15", moeda: "USD", revshare: { pct: "0.3", carry: false } }];
  const r3 = run(["2026-03"], { influencerId: "N3y", deals: deals3, players: [], money: [ggr("p", "2026-03-10", 10000), ggr("p", "2026-03-20", -10000)] });
  obs("N3e", "v2 sem carry, +10k/-10k: comissao paga com NGR mensal 0", S(r3, "2026-03").total);
  // Taxa admin 10% avaliada por segmento: +20.000 / -15.000 -> GGR mensal 5.000 -> taxa esperada (mensal) 500
  const deals4 = [{ id: "v1", desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true, taxaAdminPct: "0.1" } }, { id: "v2", desde: "2026-03-15", moeda: "USD", revshare: { pct: "0.3", carry: true, taxaAdminPct: "0.1" } }];
  const r4 = run(["2026-03"], { influencerId: "N3z", deals: deals4, players: [], money: [ggr("p", "2026-03-10", 20000), ggr("p", "2026-03-20", -15000)] });
  check("N3f", "taxa admin do mes (GGR mensal 5.000 x 10%)", S(r4, "2026-03").taxaAdmin, "500.00");
  // Mudanca de % no meio do mes (30% -> 40%), so lucro: +1000 antes e +1000 depois -> 300 + 400 = 700
  const deals5 = [{ id: "v1", desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true } }, { id: "v2", desde: "2026-03-15", moeda: "USD", revshare: { pct: "0.4", carry: true } }];
  const r5 = run(["2026-03"], { influencerId: "N3w", deals: deals5, players: [], money: [ggr("p", "2026-03-10", 1000), ggr("p", "2026-03-20", 1000)] });
  check("N3g", "30%->40% no dia 15, +1000/+1000", S(r5, "2026-03").revshare, "700.00");
  check("N3h", "extrato lista as 2 versoes", r5.get("2026-03").statement.versoes.join(","), "v1,v2");
  // Troca de CPA no meio do mes: valor do CPA = versao vigente na QUALIFICACAO; regras = versao vigente no FTD
  const deals6 = [{ id: "c1", desde: "2026-03", moeda: "USD", cpa: { valor: "50", minDepositosValor: "30" } }, { id: "c2", desde: "2026-03-10", moeda: "USD", cpa: { valor: "80", minDepositosValor: "30" } }];
  const pl = { playerId: "Q", deposits: [{ at: "2026-03-05T10:00:00Z", amount: "20", currency: "USD" }, { at: "2026-03-12T10:00:00Z", amount: "20", currency: "USD" }], stakes: [], chargebacks: [] };
  const r6 = run(["2026-03", "2026-04"], { influencerId: "N3c", deals: deals6, players: [pl], money: [] });
  obs("N3i", "CPA: FTD 05/03 (v1=50), qualifica 12/03 (v2=80) -> valor pago (abr: carencia ate 26/03 => mar)", `mar=${S(r6, "2026-03").cpa} abr=${S(r6, "2026-04").cpa}`);
}

// ---------------------------------------------------------------- N4 moedas diferentes no mesmo periodo
{
  // Acordo USD. GGR R$ 5.000 (5,00) + EUR 900 (EUR/USD 1,10 -> 990) ; bonus R$ 500 (5,00) -> 100.
  // GGR = 1000 + 990 = 1990; NGR = 1890; 30% = 567,00
  const fx = fxTable([
    { day: "2026-03-05", base: "USD", quote: "BRL", rate: "5.00" },
    { day: "2026-03-06", base: "USD", quote: "BRL", rate: "5.00" },
    { day: "2026-03-07", base: "EUR", quote: "USD", rate: "1.10" },
  ]);
  const r = run(["2026-03"], { influencerId: "N4", fx, deals: [{ desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true } }], players: [], money: [ggr("p", "2026-03-05", 5000, "BRL"), ggr("q", "2026-03-07", 900, "EUR"), bonus("p", "2026-03-06", 500, "BRL")] });
  check("N4a", "GGR BRL+EUR em USD", S(r, "2026-03").ggr, "1990.00");
  check("N4b", "RevShare 30% de 1.890", S(r, "2026-03").revshare, "567.00");
  // Cambio cruzado BRL->EUR via USD no mesmo dia: R$ 1.100 a 5,50 = US$ 200 = EUR 181,818181...
  const fx2 = fxTable([{ day: "2026-03-05", base: "USD", quote: "BRL", rate: "5.50" }, { day: "2026-03-05", base: "EUR", quote: "USD", rate: "1.10" }]);
  check("N4c", "cruzado BRL->EUR (1100/5,5/1,1 = 181,82)", fx2.convert("1100", "BRL", "EUR", "2026-03-05").toFixed(2), "181.82");
  // Sem taxa num dia -> o periodo inteiro falha (nao chuta). Comportamento esperado pela doc do fx.ts.
  let err = "";
  try { run(["2026-03"], { influencerId: "N4d", fx, deals: [{ desde: "2026-03", moeda: "USD", revshare: { pct: "0.3", carry: true } }], players: [], money: [ggr("p", "2026-03-09", 100, "BRL")] }); } catch (e) { err = e.name; }
  check("N4d", "dia sem taxa: erro explicito (MissingFxRateError)", err, "MissingFxRateError");
  // Override com filho em outra moeda: converte na taxa do ULTIMO dia do mes. Sem taxa em 31/03 -> erro, mesmo com taxas nos outros dias.
  const node = (id, moeda, money, extra = {}) => ({ input: { influencerId: id, periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals: [{ desde: "2026-03", moeda, revshare: { pct: "0.3", carry: true }, ...extra }], fx, prev: EMPTY_STATE, closings: [], money, players: [] }, ...extra.pai ? { paiId: extra.pai } : {} });
  let err2 = "";
  try {
    computeTreePeriod([{ ...node("PAI", "USD", [], { overridePct: "0.1" }) }, { ...node("FILHO", "BRL", [ggr("x", "2026-03-05", 10000, "BRL")]), paiId: "PAI" }]);
  } catch (e) { err2 = `${e.name}: ${e.message}`; }
  obs("N4e", "override pai USD x filho BRL sem taxa em 31/03 (havia taxa em 05/03)", err2 || "sem erro");
}

// ---------------------------------------------------------------- N5 override com filho negativo
{
  const mk = (id, deals, money, players = [], pai) => ({ input: { influencerId: id, periodo: "2026-03", tz: TZ, asOf: closeAt("2026-03"), deals, fx: noFx, prev: EMPTY_STATE, closings: [], money, players }, ...(pai ? { paiId: pai } : {}) });
  const pai = mk("P", [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.2", carry: true }, overridePct: "0.1" }], [ggr("pp", "2026-03-10", 1000)]);
  // Filho S1: NGR -5.000 (comissao 0) ; Filho S2: NGR +2.000 (comissao 600). Override = 10% x 600 = 60 (S1 nao desconta).
  const s1 = mk("S1", [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.3", carry: true } }], [ggr("a", "2026-03-10", -5000)], [], "P");
  const s2 = mk("S2", [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.3", carry: true } }], [ggr("b", "2026-03-10", 2000)], [], "P");
  const r = computeTreePeriod([pai, s1, s2]);
  check("N5a", "override com 1 filho negativo e 1 positivo", r.get("P").statement.resumo.override, "60.00");
  check("N5b", "total do pai = 200 proprio + 60", r.get("P").statement.resumo.total, "260.00");
  check("N5c", "nenhuma linha de override para o filho negativo", r.get("P").statement.linhas.filter((l) => l.filhoId === "S1").length, 0);
  // Filho com CPA 50 + RevShare 0 (carry negativo) -> base override 50 -> 5,00
  const s3deal = [{ desde: "2026-01", moeda: "USD", revshare: { pct: "0.3", carry: true }, cpa: { valor: "50", minDepositosValor: "30" } }];
  const s3 = mk("S3", s3deal, [ggr("c", "2026-03-10", -3000)], [cpaPlayer("c", "2026-03-02")], "P3");
  const p3 = mk("P3", [{ desde: "2026-01", moeda: "USD", overridePct: "0.1" }], []);
  const r3 = computeTreePeriod([p3, s3]);
  check("N5d", "filho com CPA 50 e NGR negativo: override 5,00", r3.get("P3").statement.resumo.override, "5.00");
  // Filho que so tem fixo (sem jogo): override 0
  const s4 = mk("S4", [{ desde: "2026-01", moeda: "USD", fixo: { valor: "1000", periodicidade: "mes" } }], [], [], "P4");
  const p4 = mk("P4", [{ desde: "2026-01", moeda: "USD", overridePct: "0.1" }], []);
  check("N5e", "filho so com fixo (nao e jogo real): override 0", computeTreePeriod([p4, s4]).get("P4").statement.resumo.override, "0.00");
  // Filho com estorno -50 e nada mais no mes: o override pago no mes do CPA (5,00) nao e recuperado
  const pl = cpaPlayer("e", "2026-03-04", [{ at: "2026-04-20T15:00:00Z" }]);
  let prevS = EMPTY_STATE, prevP = EMPTY_STATE; const closings = []; const ov = [];
  for (const per of ["2026-03", "2026-04"]) {
    const fe = closeAt(per);
    const sN = { input: { influencerId: "S5", periodo: per, tz: TZ, asOf: fe, deals: [{ desde: "2026-01", moeda: "USD", cpa: { valor: "50", minDepositosValor: "30" } }], fx: noFx, prev: prevS, closings: [...closings], money: [], players: [pl], pagamentosCpa: [{ playerId: "e", pagoEm: "2026-04-05" }] }, paiId: "P5" };
    const pN = { input: { influencerId: "P5", periodo: per, tz: TZ, asOf: fe, deals: [{ desde: "2026-01", moeda: "USD", overridePct: "0.1" }], fx: noFx, prev: prevP, closings: [...closings], money: [], players: [] } };
    const rr = computeTreePeriod([pN, sN]);
    ov.push(`${per}: filho ${rr.get("S5").statement.resumo.total}, override ${rr.get("P5").statement.resumo.override}`);
    prevS = rr.get("S5").next; prevP = rr.get("P5").next; closings.push({ periodo: per, fechadoEm: fe });
  }
  obs("N5f", "CPA do filho estornado: override do pai nunca e estornado", ov.join(" | "));
}

// ---------------------------------------------------------------- N6 empate de atendentes na janela
{
  const dep = { transactionId: "t", playerId: "X", at: "2026-03-12T10:00:00Z", isFtd: false, amount: "100", currency: "USD" };
  const cA = { agentId: "A", playerId: "X", at: "2026-03-11T10:00:00Z", valido: true };
  const cB = { agentId: "B", playerId: "X", at: "2026-03-11T10:00:00Z", valido: true };
  const cfg = { ultimoContatoVence: true };
  const r1 = attributeDeposit(dep, { contacts: [cA, cB], portfolio: [], config: cfg });
  const r2 = attributeDeposit(dep, { contacts: [cB, cA], portfolio: [], config: cfg });
  check("N6a", "empate exato A/B: resultado independe da ordem de entrada", `${r1.agentId}|${r2.agentId}`, (g) => g.split("|")[0] === g.split("|")[1]);
  // Empate no FTD com dono de carteira: idem
  const ftd = { ...dep, isFtd: true };
  const f1 = attributeDeposit(ftd, { contacts: [cA, cB], portfolio: [], config: {} });
  const f2 = attributeDeposit(ftd, { contacts: [cB, cA], portfolio: [], config: {} });
  check("N6b", "empate exato no FTD: independe da ordem", `${f1.agentId}|${f2.agentId}`, (g) => g.split("|")[0] === g.split("|")[1]);
  // Contato EXATAMENTE no instante do deposito e exatamente 72h antes
  check("N6c", "contato no mesmo instante do deposito conta", attributeDeposit(dep, { contacts: [{ ...cA, at: dep.at }], portfolio: [], config: cfg }).resultado, "atendente");
  check("N6d", "contato 72h00m00s antes conta", attributeDeposit(dep, { contacts: [{ ...cA, at: "2026-03-09T10:00:00Z" }], portfolio: [], config: cfg }).resultado, "atendente");
  check("N6e", "contato 72h00m01s antes = organico", attributeDeposit(dep, { contacts: [{ ...cA, at: "2026-03-09T09:59:59Z" }], portfolio: [], config: cfg }).resultado, "organico");
  // Contato com offset de fuso (+08:00) equivalente
  check("N6f", "contato com offset +08:00 (equivale a 11/03 02:00Z)", attributeDeposit(dep, { contacts: [{ ...cA, at: "2026-03-11T10:00:00+08:00" }], portfolio: [], config: cfg }).resultado, "atendente");
  // janela fora da faixa 24–168 e grampeada
  check("N6g", "janela 500h grampeada em 168h (contato 8 dias antes -> organico)", attributeDeposit(dep, { contacts: [{ ...cA, at: "2026-03-04T09:00:00Z" }], portfolio: [], config: { janelaHoras: 500 } }).resultado, "organico");
}

// ---------------------------------------------------------------- N7 jogador autoexcluido
{
  const dep = { transactionId: "t", playerId: "X", at: "2026-03-12T10:00:00Z", isFtd: false, amount: "100", currency: "USD" };
  const c = [{ agentId: "A", playerId: "X", at: "2026-03-11T10:00:00Z", valido: true }];
  const ae = (changes) => attributeDeposit(dep, { contacts: c, portfolio: [], eligibility: { autoexclusao: changes }, config: { ultimoContatoVence: true } });
  check("N7a", "autoexcluido antes do deposito -> nao_elegivel", ae([{ at: "2026-03-01T00:00:00Z", value: true }]).resultado, "nao_elegivel");
  check("N7b", "autoexclusao no MESMO instante do deposito -> nao_elegivel", ae([{ at: dep.at, value: true }]).resultado, "nao_elegivel");
  check("N7c", "autoexclusao depois do deposito -> atendente", ae([{ at: "2026-03-12T10:00:01Z", value: true }]).resultado, "atendente");
  check("N7d", "autoexclusao encerrada antes do deposito -> atendente", ae([{ at: "2026-03-01T00:00:00Z", value: true }, { at: "2026-03-10T00:00:00Z", value: false }]).resultado, "atendente");
  // 提成: deposito nao elegivel fica fora da base
  const deps = [
    { transactionId: "a", playerId: "X", at: "2026-03-05T10:00:00Z", isFtd: false, amount: "1000", currency: "USD", attribution: { transactionId: "a", resultado: "atendente", agentId: "A" } },
    { transactionId: "b", playerId: "X", at: "2026-03-06T10:00:00Z", isFtd: false, amount: "500", currency: "USD", attribution: { transactionId: "b", resultado: "nao_elegivel", motivo: "autoexclusao" } },
  ];
  const tc = computeTeamCommission({ periodo: "2026-03", tz: TZ, moeda: "USD", fx: noFx, regra: { tipo: "pct_depositos", pct: "0.02" }, deposits: deps });
  check("N7e", "提成 2% ignora deposito de autoexcluido (base 1000 -> 20)", tc[0]?.valor, "20.00");
  // Saque atrasado de periodo fechado no 提成 liquido: deposito atrasado vira ajuste; e o saque?
  const depsL = [{ transactionId: "c", playerId: "Y", at: "2026-03-20T10:00:00Z", isFtd: false, amount: "1000", currency: "USD", attribution: { transactionId: "c", resultado: "atendente", agentId: "A" } }];
  const wd = [{ playerId: "Y", at: "2026-03-25T10:00:00Z", amount: "800", currency: "USD", arrivedAt: "2026-04-10T00:00:00Z" }];
  const closings = [{ periodo: "2026-03", fechadoEm: "2026-04-05T00:00:00Z" }];
  const mar = computeTeamCommission({ periodo: "2026-03", tz: TZ, moeda: "USD", fx: noFx, regra: { tipo: "pct_liquido", pct: "0.1" }, deposits: depsL, withdrawals: wd, closings, asOf: "2026-04-05T00:00:00Z" });
  const abr = computeTeamCommission({ periodo: "2026-04", tz: TZ, moeda: "USD", fx: noFx, regra: { tipo: "pct_liquido", pct: "0.1" }, deposits: depsL, withdrawals: wd, closings, asOf: "2026-05-05T00:00:00Z" });
  obs("N7f", "liquido: saque de marco que chega depois do fechamento — marco / abril", `mar saques=${mar[0]?.saques} valor=${mar[0]?.valor}; abr=${JSON.stringify(abr)}`);
  // Influenciador: NGR de jogador autoexcluido continua na base do RevShare (spec nao exclui)
  obs("N7g", "RevShare de influenciador nao tem filtro de autoexclusao (spec fase 3 nao pede)", "sem campo de elegibilidade em InfluencerPeriodInput");
}

// ---------------------------------------------------------------- N8 fraude descartada depois do fechamento
{
  const deal = [{ desde: "2026-01", moeda: "USD", cpa: { valor: "50", minDepositosValor: "30" } }];
  const pl = { playerId: "C", deposits: [{ at: "2026-03-03T10:00:00Z", amount: "100", currency: "USD" }], stakes: [], chargebacks: [], fraude: { abertoEm: "2026-03-03T11:00:00Z", decisao: "descartar", decididoEm: "2026-04-10T00:00:00Z" } };
  const r = run(["2026-03", "2026-04"], { influencerId: "N8", deals: deal, players: [pl], money: [] });
  check("N8a", "marco: em revisao, CPA 0", S(r, "2026-03").cpa, "0.00");
  check("N8b", "abril: CPA 50 (descartada em 10/04)", S(r, "2026-04").cpa, "50.00");
  const l = r.get("2026-04").statement.linhas.find((x) => x.tipo === "cpa");
  check("N8c", "descricao nao deve dizer 'teto' (nao ha teto no acordo)", l?.descricao, (g) => !String(g).includes("teto"));
  check("N8d", "ajustesRef do extrato de abril inclui 2026-03", r.get("2026-04").statement.ajustesRef.join(","), "2026-03");
}

// ---------------------------------------------------------------- N9 minimo garantido x estorno (decisao do autor)
{
  // Minimo 500. Marco: CPA 50 -> pago 500 (complemento 450). Abril: so o estorno de -50 -> 500 - 50 = 450 (o minimo nao absorve).
  // Maio: RevShare 30% de 3.000 = 900 e estorno de outro CPA -50 -> 850 (sem complemento).
  const deal = [{ desde: "2026-01", moeda: "USD", minimo: "500", revshare: { pct: "0.3", carry: true }, cpa: { valor: "50", minDepositosValor: "30" } }];
  const pa = cpaPlayer("A", "2026-03-04", [{ at: "2026-04-20T15:00:00Z" }]);
  const pb = cpaPlayer("B", "2026-04-02", [{ at: "2026-05-20T15:00:00Z" }]);
  const r = run(["2026-03", "2026-04", "2026-05"], { influencerId: "N9", deals: deal, players: [pa, pb], money: [ggr("x", "2026-05-10", 3000)], pagamentosCpa: [{ playerId: "A", pagoEm: "2026-04-05" }, { playerId: "B", pagoEm: "2026-05-05" }] });
  check("N9a", "marco: 50 + complemento 450", `${S(r, "2026-03").complemento}|${S(r, "2026-03").total}`, "450.00|500.00");
  // abril: CPA do B (aprovavel 16/04) = 50, estorno do A = -50 -> calculada 50, complemento 450, total 450
  check("N9b", "abril: CPA 50 + complemento 450 - estorno 50", `${S(r, "2026-04").complemento}|${S(r, "2026-04").estornos}|${S(r, "2026-04").total}`, "450.00|-50.00|450.00");
  check("N9c", "maio: 900 - 50 = 850, sem complemento", `${S(r, "2026-05").complemento}|${S(r, "2026-05").total}`, "0.00|850.00");
}

mkdirSync(new URL("./out/", import.meta.url), { recursive: true });
writeFileSync(new URL("./out/a2-fase2-commission.json", import.meta.url), JSON.stringify(out, null, 2));
const f = out.filter((x) => x.ok === false).length;
console.log(`\n${out.filter((x) => x.ok).length} OK, ${f} FALHA, ${out.filter((x) => x.ok === null).length} OBS`);
