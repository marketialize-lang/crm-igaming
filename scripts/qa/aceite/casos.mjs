/**
 * Testes de aceite (A2) — definicao dos casos.
 * Fonte: docs/specs/fase3-influenciadores-pixel.md §3.9 (Ex. 1–9) e docs/specs/fase4-camada-de-dinheiro.md §10 (提成).
 *
 * Cada caso = linha do tempo (eventos do contrato v1 + acoes de CRM, NA ORDEM em que acontecem/chegam) + resultado esperado.
 * Os valores esperados sao os DA SPEC (copiados a mao), nao calculados — a referencia (referencia.mjs) audita a spec.
 * `node scripts/qa/aceite/gerar-casos.mjs` grava cada caso em casos/<id>.json.
 */

// ------------------------------------------------------------------ construtores de eventos (contrato v1)
let n = 0;
const eid = (p) => `${p}-${(++n).toString().padStart(4, "0")}`;
const at = (d, h = "12:00") => `${d}T${h}:00Z`; // d = "2026-03-05"; fuso UTC salvo indicacao

export const ev = {
  cadastro: (player, ref, d, extra = {}) => ({ event_id: eid("reg"), type: "cadastro", occurred_at: at(d, "08:00"), player_id: player, name: `Jogador ${player}`, phone: `+55119${(10000000 + n).toString().slice(-8)}`, ...(ref ? { ref_id: ref } : {}), marketing_consent: { whatsapp: true }, ...extra }),
  deposito: (player, d, amount, currency = "USD", h = "12:00", tx) => ({ event_id: eid("dep"), type: "deposito", occurred_at: at(d, h), player_id: player, transaction_id: tx ?? eid("tx"), amount: String(amount), currency }),
  resumo: (player, d, { stake, payout, valid, currency = "USD" }) => ({ event_id: eid("sum"), type: "resumo_apostas", occurred_at: at(d, "23:30"), player_id: player, date: d, bets_count: 10, stake: String(stake), payout: String(payout), currency, ...(valid !== undefined ? { valid_stake: String(valid) } : {}) }),
  bonus: (player, d, amount, currency = "USD") => ({ event_id: eid("bon"), type: "bonus_concedido", occurred_at: at(d, "10:00"), player_id: player, bonus_grant_id: eid("bg"), amount: String(amount), currency }),
  chargeback: (player, d, tx, amount, currency = "USD") => ({ event_id: eid("cb"), type: "chargeback", occurred_at: at(d, "15:00"), player_id: player, transaction_id: tx, amount: String(amount), currency }),
  login: (player, d, device) => ({ event_id: eid("log"), type: "login", occurred_at: at(d, "09:00"), player_id: player, device_id: device }),
};

/** GGR mensal como resumo_apostas de um jogador "agregado" (stake - payout = ggr; stake sempre >= 0). */
function ggrDia(player, d, ggr, currency = "USD") {
  const stake = Math.max(ggr, 0) + 10000;
  return ev.resumo(player, d, { stake: stake.toFixed(2), payout: (stake - ggr).toFixed(2), currency });
}
const E = (e) => ({ evento: e });
const A = (a) => ({ acao: a });

// ------------------------------------------------------------------ comissao (Fase 3 §3.9)
const rs = (pct, extra = {}) => ({ revshare: { pct, carry: true, taxaAdminPct: 0, impostoPct: 0, ...extra } });
const acordo = (desde, corpo) => ({ desde, moeda: "USD", ...corpo });

function mesesRevshare(id, titulo, fonte, ref, meses, acordoV, esperado, notas = []) {
  const p = `${id}-agg`;
  const tl = [E(ev.cadastro(p, ref, "2025-12-20")), E(ev.deposito(p, "2025-12-20", 100))];
  for (const m of meses) {
    tl.push(E(ggrDia(p, `${m.periodo}-15`, m.ggr)));
    if (m.bonus) tl.push(E(ev.bonus(p, `${m.periodo}-10`, m.bonus)));
    if (m.cb) { const tx = `${id}-cbtx-${m.periodo}`; tl.push(E(ev.deposito(p, `${m.periodo}-02`, m.cb, "USD", "12:00", tx)), E(ev.chargeback(p, `${m.periodo}-20`, tx, m.cb))); }
  }
  return { id, tipo: "comissao", titulo, fonte, notas, casa: { moeda: "USD", fuso: "UTC" }, influenciadores: [{ ref, nome: titulo, acordos: [acordoV] }], periodos: meses.map((m) => m.periodo), linhaDoTempo: tl, esperado };
}

export const casosComissao = [
  mesesRevshare("ex1", "RevShare 30% com prejuizo acumulado", "fase3 §3.9 Ex.1", "INF-EX1",
    [{ periodo: "2026-01", ggr: 10000, bonus: 2000 }, { periodo: "2026-02", ggr: -5000, bonus: 1000 }, { periodo: "2026-03", ggr: 12000, bonus: 1000 }],
    acordo("2026-01", rs(0.3)),
    { "INF-EX1": {
      "2026-01": { ggr: 10000, bonus: 2000, chargebacks: 0, ngr: 8000, carryAnterior: 0, base: 8000, revshare: 2400, carryNovo: 0, total: 2400 },
      "2026-02": { ggr: -5000, bonus: 1000, chargebacks: 0, ngr: -6000, carryAnterior: 0, base: -6000, revshare: 0, carryNovo: -6000, total: 0 },
      "2026-03": { ggr: 12000, bonus: 1000, chargebacks: 0, ngr: 11000, carryAnterior: -6000, base: 5000, revshare: 1500, carryNovo: 0, total: 1500 } } }),
  mesesRevshare("ex1b", "RevShare 30% SEM prejuizo acumulado", "fase3 §3.9 Ex.1 (variante)", "INF-EX1B",
    [{ periodo: "2026-01", ggr: 10000, bonus: 2000 }, { periodo: "2026-02", ggr: -5000, bonus: 1000 }, { periodo: "2026-03", ggr: 12000, bonus: 1000 }],
    acordo("2026-01", rs(0.3, { carry: false })),
    { "INF-EX1B": { "2026-03": { ngr: 11000, carryAnterior: 0, base: 11000, revshare: 3300, carryNovo: 0, total: 3300 } } }),
  mesesRevshare("ex2", "Taxa admin 10% e imposto 5%", "fase3 §3.9 Ex.2", "INF-EX2",
    [{ periodo: "2026-03", ggr: 20000, bonus: 3000, cb: 500 }],
    acordo("2026-03", rs(0.25, { taxaAdminPct: 0.1, impostoPct: 0.05 })),
    { "INF-EX2": { "2026-03": { ggr: 20000, bonus: 3000, chargebacks: 500, taxaAdmin: 2000, imposto: 1000, ngr: 13500, revshare: 3375, total: 3375 } } }),
  (() => {
    // Ex.3 — CPA com qualificacao, carencia e estorno
    const ref = "INF-EX3";
    const txD = "ex3-tx-D-ftd";
    const tl = [
      E(ev.cadastro("ex3-A", ref, "2026-03-01")), E(ev.deposito("ex3-A", "2026-03-01", 20, "USD", "10:00")),
      E(ev.resumo("ex3-A", "2026-03-03", { stake: 120, payout: 100, valid: 120 })),
      E(ev.deposito("ex3-A", "2026-03-05", 20, "USD", "10:00")),
      E(ev.cadastro("ex3-B", ref, "2026-03-02")), E(ev.deposito("ex3-B", "2026-03-02", 10, "USD", "10:00")),
      E(ev.resumo("ex3-B", "2026-03-04", { stake: 300, payout: 280, valid: 300 })),
      E(ev.cadastro("ex3-C", ref, "2026-03-03", { device_id: "dev-shared-CE" })), E(ev.login("ex3-C", "2026-03-03", "dev-shared-CE")),
      E(ev.deposito("ex3-C", "2026-03-03", 100, "USD", "10:00")), E(ev.resumo("ex3-C", "2026-03-04", { stake: 200, payout: 150, valid: 200 })),
      E(ev.cadastro("ex3-E", ref, "2026-03-03", { device_id: "dev-shared-CE" })), E(ev.login("ex3-E", "2026-03-03", "dev-shared-CE")),
      E(ev.deposito("ex3-E", "2026-03-03", 30, "USD", "11:00")), E(ev.resumo("ex3-E", "2026-03-04", { stake: 50, payout: 40, valid: 50 })),
      E(ev.cadastro("ex3-D", ref, "2026-03-04")), E(ev.deposito("ex3-D", "2026-03-04", 35, "USD", "10:00", txD)),
      E(ev.resumo("ex3-D", "2026-03-04", { stake: 60, payout: 30, valid: 60 })),
      A({ tipo: "decisao_fraude", ref, player: "ex3-E", decisao: "confirmar", em: "2026-03-10" }),
      A({ tipo: "fechar_periodo", periodo: "2026-03", em: "2026-04-05T00:00:00Z" }),
      A({ tipo: "pagar_linha_cpa", ref, player: "ex3-D", periodo: "2026-03", pagoEm: "2026-04-05" }),
      E(ev.chargeback("ex3-D", "2026-04-20", txD, 35)),
    ];
    return {
      id: "ex3", tipo: "comissao", titulo: "CPA com qualificacao, carencia e estorno", fonte: "fase3 §3.9 Ex.3",
      notas: ["Qualificacao = data em que o ULTIMO criterio e cumprido; carencia conta a partir dela.", "C fica 'em revisao' (sinal de fraude aberto, sem decisao)."],
      casa: { moeda: "USD", fuso: "UTC" },
      influenciadores: [{ ref, nome: "Ex3", acordos: [acordo("2026-03", { cpa: { valor: 50, minDepositos: 30, minQtd: 1, minApostaValida: 50, janelaQualificacaoDias: 30, carenciaDias: 14, janelaEstornoDias: 60 } })] }],
      periodos: ["2026-03", "2026-04"], linhaDoTempo: tl,
      esperado: { [ref]: {
        "2026-03": { cpa: 100, total: 100, linhasCpa: { "ex3-A": { status: "aprovavel", qualificadoEm: "2026-03-05", aprovavelEm: "2026-03-19" }, "ex3-B": { status: "nao_qualificado" }, "ex3-C": { status: "em_revisao" }, "ex3-D": { status: "aprovavel", qualificadoEm: "2026-03-04", aprovavelEm: "2026-03-18" }, "ex3-E": { status: "cancelada" } } },
        "2026-04": { cpa: 0, estornos: -50, total: -50 } } },
    };
  })(),
  (() => {
    // Ex.4 — Hibrido: 3 qualificados + RevShare 15% de NGR 4.000
    const ref = "INF-EX4";
    const tl = [];
    for (const p of ["ex4-p1", "ex4-p2", "ex4-p3"]) tl.push(E(ev.cadastro(p, ref, "2026-03-01")), E(ev.deposito(p, "2026-03-01", 50)));
    tl.push(E(ggrDia("ex4-p1", "2026-03-20", 4000)));
    return {
      id: "ex4", tipo: "comissao", titulo: "Hibrido CPA 30 + RevShare 15%", fonte: "fase3 §3.9 Ex.4", notas: [],
      casa: { moeda: "USD", fuso: "UTC" },
      influenciadores: [{ ref, nome: "Ex4", acordos: [acordo("2026-03", { cpa: { valor: 30, minDepositos: 20, minQtd: 1, minApostaValida: 0, janelaQualificacaoDias: 30, carenciaDias: 14, janelaEstornoDias: 60 }, ...rs(0.15) })] }],
      periodos: ["2026-03"], linhaDoTempo: tl,
      esperado: { [ref]: { "2026-03": { ngr: 4000, cpa: 90, revshare: 600, total: 690 } } },
    };
  })(),
  mesesRevshare("ex5", "Minimo garantido US$ 500", "fase3 §3.9 Ex.5", "INF-EX5",
    [{ periodo: "2026-01", ggr: 1200 }, { periodo: "2026-02", ggr: -800 }, { periodo: "2026-03", ggr: 3000 }],
    acordo("2026-01", { ...rs(0.25), minimo: 500 }),
    { "INF-EX5": {
      "2026-01": { ngr: 1200, revshare: 300, complemento: 200, carryNovo: 0, total: 500 },
      "2026-02": { ngr: -800, revshare: 0, complemento: 500, carryNovo: -800, total: 500 },
      "2026-03": { ngr: 3000, carryAnterior: -800, base: 2200, revshare: 550, complemento: 0, carryNovo: 0, total: 550 } } }),
  (() => {
    // Ex.6 — Hierarquia: pai P (RevShare 20%, override 10%), filho S (RevShare 30%; minimo 500 a partir do mes 3)
    const tl = [E(ev.cadastro("ex6-s1", "INF-EX6-S", "2025-12-20")), E(ev.deposito("ex6-s1", "2025-12-20", 100))];
    tl.push(E(ggrDia("ex6-s1", "2026-01-15", 10000)));
    for (let i = 0; i < 40; i++) tl.push(E(ev.cadastro(`ex6-m2-${i}`, "INF-EX6-S", "2026-02-10")));
    tl.push(E(ggrDia("ex6-s1", "2026-03-15", 333.34)));
    return {
      id: "ex6", tipo: "comissao", titulo: "Hierarquia: override do pai", fonte: "fase3 §3.9 Ex.6",
      notas: ["Mes 3: NGR do filho 333,34 → 30% = 100,00 (spec: 'calculado 100'); o complemento de minimo do filho nao entra no override.", "Mes 2: 40 cadastros sem deposito → override 0 (nunca paga por recrutar)."],
      casa: { moeda: "USD", fuso: "UTC" },
      influenciadores: [
        { ref: "INF-EX6-P", nome: "Pai", acordos: [acordo("2026-01", { ...rs(0.2), overridePct: 0.1 })] },
        { ref: "INF-EX6-S", nome: "Filho", pai: "INF-EX6-P", acordos: [acordo("2026-01", rs(0.3)), acordo("2026-03", { ...rs(0.3), minimo: 500 })] },
      ],
      periodos: ["2026-01", "2026-02", "2026-03"], linhaDoTempo: tl,
      esperado: {
        "INF-EX6-S": { "2026-01": { revshare: 3000, total: 3000 }, "2026-02": { revshare: 0, total: 0 }, "2026-03": { revshare: 100, complemento: 400, total: 500 } },
        "INF-EX6-P": { "2026-01": { override: 300, total: 300 }, "2026-02": { override: 0, total: 0 }, "2026-03": { override: 10, total: 10 } },
      },
    };
  })(),
  (() => {
    // Ex.7 — Moeda: casa BRL, acordo USD, cambio do dia do evento
    const ref = "INF-EX7"; const p = "ex7-agg";
    const tl = [
      A({ tipo: "cambio", data: "2026-03-05", moeda: "BRL", porUSD: "5.00" }),
      A({ tipo: "cambio", data: "2026-03-06", moeda: "BRL", porUSD: "5.00" }),
      A({ tipo: "cambio", data: "2026-03-20", moeda: "BRL", porUSD: "5.50" }),
      E(ev.cadastro(p, ref, "2026-03-01")), E(ev.deposito(p, "2026-03-01", 100, "BRL")),
      E(ggrDia(p, "2026-03-05", 5000, "BRL")), E(ggrDia(p, "2026-03-20", 2200, "BRL")),
      E(ev.bonus(p, "2026-03-06", 500, "BRL")),
    ];
    return {
      id: "ex7", tipo: "comissao", titulo: "Moeda: casa BRL, acordo USD", fonte: "fase3 §3.9 Ex.7",
      notas: ["Taxa expressa como BRL por 1 USD. O GGR usa a taxa do DIA do resumo_apostas (campo date)."],
      casa: { moeda: "BRL", fuso: "UTC" },
      influenciadores: [{ ref, nome: "Ex7", acordos: [acordo("2026-03", rs(0.3))] }],
      periodos: ["2026-03"], linhaDoTempo: tl,
      esperado: { [ref]: { "2026-03": { ggr: 1400, bonus: 100, ngr: 1300, revshare: 390, total: 390 } } },
    };
  })(),
  (() => {
    // Ex.8 — Evento atrasado apos fechamento → ajuste no periodo seguinte. Abril tem NGR proprio de 2.000.
    const ref = "INF-EX8"; const p = "ex8-agg";
    const tl = [
      E(ev.cadastro(p, ref, "2026-02-20")), E(ev.deposito(p, "2026-02-20", 100)),
      E(ggrDia(p, "2026-03-15", 8000)),
      A({ tipo: "fechar_periodo", periodo: "2026-03", em: "2026-04-05T00:00:00Z" }),
      E(ggrDia(p, "2026-04-08", 2000)),
      E(ggrDia(p, "2026-03-28", 1000)), // chega em 10/04, depois do fechamento de marco
    ];
    return {
      id: "ex8", tipo: "comissao", titulo: "Evento atrasado apos fechamento", fonte: "fase3 §3.9 Ex.8",
      notas: ["Abril com NGR proprio 2.000 (a spec nao fixa): base = 2.000 + ajuste 1.000 = 3.000 → 900."],
      casa: { moeda: "USD", fuso: "UTC" },
      influenciadores: [{ ref, nome: "Ex8", acordos: [acordo("2026-03", rs(0.3))] }],
      periodos: ["2026-03", "2026-04"], linhaDoTempo: tl,
      esperado: { [ref]: {
        "2026-03": { ngr: 8000, revshare: 2400, total: 2400, fechado: true },
        "2026-04": { ngr: 2000, ajustes: 1000, base: 3000, revshare: 900, total: 900, ajustesRef: ["2026-03"] } } },
    };
  })(),
  (() => {
    // Ex.8b — mesma situacao com abril NEGATIVO: o ajuste NAO vale +300 cheio (ver nota de revisao R4)
    const ref = "INF-EX8B"; const p = "ex8b-agg";
    const tl = [
      E(ev.cadastro(p, ref, "2026-02-20")), E(ev.deposito(p, "2026-02-20", 100)),
      E(ggrDia(p, "2026-03-15", 8000)),
      A({ tipo: "fechar_periodo", periodo: "2026-03", em: "2026-04-05T00:00:00Z" }),
      E(ggrDia(p, "2026-04-08", -500)),
      E(ggrDia(p, "2026-03-28", 1000)),
    ];
    return {
      id: "ex8b", tipo: "comissao", titulo: "Evento atrasado com abril negativo", fonte: "fase3 §3.9 Ex.8 (variante A2)",
      notas: ["Base de abril = -500 + 1.000 = 500 → comissao 150 (nao 300)."],
      casa: { moeda: "USD", fuso: "UTC" },
      influenciadores: [{ ref, nome: "Ex8b", acordos: [acordo("2026-03", rs(0.3))] }],
      periodos: ["2026-03", "2026-04"], linhaDoTempo: tl,
      esperado: { [ref]: { "2026-04": { ngr: -500, ajustes: 1000, base: 500, revshare: 150, total: 150, carryNovo: 0 } } },
    };
  })(),
  mesesRevshare("ex9", "RevShare escalonado 25% ate 10.000, 35% acima", "fase3 §3.9 Ex.9", "INF-EX9",
    [{ periodo: "2026-03", ggr: 14000 }],
    acordo("2026-03", { revshare: { pct: null, carry: true, taxaAdminPct: 0, impostoPct: 0, faixas: [{ ate: 10000, pct: 0.25 }, { ate: null, pct: 0.35 }] } }),
    { "INF-EX9": { "2026-03": { base: 14000, revshare: 3900, total: 3900 } } }),
];

// ------------------------------------------------------------------ 提成 (Fase 4 §10)
const cfgTc = { janelaHoras: 72, ultimoContatoVence: true, base: "depositos_atribuidos", pct: 0.02 };
const contato = (atendente, player, quando, canal = "ligacao") => A({ tipo: "contato", atendente, player, at: quando, canal, valido: true });
const dep = (player, quando, amount, tx) => E({ event_id: eid("dep"), type: "deposito", occurred_at: quando, player_id: player, transaction_id: tx, amount: String(amount), currency: "USD" });

export const casosTicheng = [
  {
    id: "tc-x", tipo: "ticheng", titulo: "Janela de 72h", fonte: "fase4 §10 aceite, jogador X",
    notas: ["Correcao A2 (R7): a spec diz '14/03 11:00 (73h)'; 14/03 11:00 fica a 97h de 10/03 10:00. 73h = 13/03 11:00. Os dois devem dar 'organico'."],
    config: cfgTc, atendentes: ["A"],
    linhaDoTempo: [
      E(ev.cadastro("tc-X", null, "2026-03-01")), dep("tc-X", "2026-03-01T12:00:00Z", 100, "tcx-ftd"),
      contato("A", "tc-X", "2026-03-10T10:00:00Z"),
      dep("tc-X", "2026-03-12T09:00:00Z", 100, "tcx-47h"),
      dep("tc-X", "2026-03-13T11:00:00Z", 100, "tcx-73h"),
      dep("tc-X", "2026-03-14T11:00:00Z", 100, "tcx-97h"),
    ],
    esperado: { atribuicoes: { "tcx-ftd": "organico", "tcx-47h": "A", "tcx-73h": "organico", "tcx-97h": "organico" } },
  },
  {
    id: "tc-y", tipo: "ticheng", titulo: "Ultimo contato vence", fonte: "fase4 §10 aceite, jogador Y",
    notas: ["Deposito seguinte (nao FTD) com 'ultimo contato vence' LIGADO (ver R8: a regra do FTD/manutencao torna o exemplo ambiguo sem essa configuracao)."],
    config: cfgTc, atendentes: ["A", "B"],
    linhaDoTempo: [
      E(ev.cadastro("tc-Y", null, "2026-03-01")), dep("tc-Y", "2026-03-01T12:00:00Z", 100, "tcy-ftd"),
      A({ tipo: "dono_carteira", player: "tc-Y", atendente: "A", at: "2026-03-01T13:00:00Z" }),
      contato("A", "tc-Y", "2026-03-10T10:00:00Z"),
      contato("B", "tc-Y", "2026-03-11T10:00:00Z"),
      dep("tc-Y", "2026-03-12T10:00:00Z", 100, "tcy-dep"),
    ],
    esperado: { atribuicoes: { "tcy-dep": "B" } },
  },
  {
    id: "tc-z", tipo: "ticheng", titulo: "Risco de dano nivel 3 → nao elegivel", fonte: "fase4 §10 aceite, jogador Z",
    notas: [], config: cfgTc, atendentes: ["A"],
    linhaDoTempo: [
      E(ev.cadastro("tc-Z", null, "2026-03-01")), dep("tc-Z", "2026-03-01T12:00:00Z", 100, "tcz-ftd"),
      contato("A", "tc-Z", "2026-03-10T10:00:00Z"),
      A({ tipo: "risco_dano", player: "tc-Z", nivel: 3, at: "2026-03-10T12:00:00Z" }),
      dep("tc-Z", "2026-03-11T10:00:00Z", 100, "tcz-dep"),
    ],
    esperado: { atribuicoes: { "tcz-dep": "nao_elegivel" } },
  },
  {
    id: "tc-transf", tipo: "ticheng", titulo: "Transferir carteira A → C", fonte: "fase4 §10 aceite, transferencia",
    notas: ["Com contato de C na janela apos a transferencia (ver R9: sem contato, a spec nao diz se o dono da carteira recebe)."],
    config: cfgTc, atendentes: ["A", "C"],
    linhaDoTempo: [
      E(ev.cadastro("tc-T", null, "2026-03-01")), dep("tc-T", "2026-03-01T12:00:00Z", 100, "tct-ftd"),
      A({ tipo: "dono_carteira", player: "tc-T", atendente: "A", at: "2026-03-01T13:00:00Z" }),
      contato("A", "tc-T", "2026-03-02T10:00:00Z"),
      dep("tc-T", "2026-03-03T10:00:00Z", 200, "tct-antes"),
      A({ tipo: "transferir_carteira", de: "A", para: "C", at: "2026-03-05T10:00:00Z" }),
      contato("C", "tc-T", "2026-03-06T10:00:00Z"),
      dep("tc-T", "2026-03-07T10:00:00Z", 300, "tct-depois"),
    ],
    esperado: { atribuicoes: { "tct-antes": "A", "tct-depois": "C" } },
  },
  {
    id: "tc-2pct", tipo: "ticheng", titulo: "提成 2% sobre US$ 10.000 atribuidos", fonte: "fase4 §10 aceite",
    notas: [], config: cfgTc, atendentes: ["A"],
    linhaDoTempo: [
      E(ev.cadastro("tc-W", null, "2026-03-01")), dep("tc-W", "2026-03-01T12:00:00Z", 50, "tcw-ftd"),
      ...[2, 6, 10, 14].flatMap((d, i) => [contato("A", "tc-W", `2026-03-${String(d).padStart(2, "0")}T10:00:00Z`), dep("tc-W", `2026-03-${String(d + 1).padStart(2, "0")}T10:00:00Z`, 2500, `tcw-${i}`)]),
    ],
    esperado: { atribuicoes: { "tcw-ftd": "organico", "tcw-0": "A", "tcw-1": "A", "tcw-2": "A", "tcw-3": "A" }, ticheng: { "2026-03": { A: { base: 10000, valor: 200 } } } },
  },
];

export const todosOsCasos = [...casosComissao, ...casosTicheng];
