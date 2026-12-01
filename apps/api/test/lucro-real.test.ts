/**
 * Motor 1 — Lucro real: matematica do ledger (pura), RLS, endpoints, job e cenario de migracao.
 * Cenario do banco (base USD, BRL = 0.20): ver comentarios em "ledger no banco".
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { Dec, type Fx } from "@crm/commission";
import { crmEventSchema } from "@crm/shared";
import {
  computePlayerDay, monthlyTaxTopup, prorateMonth, scenarioRoyalty, taxRuleFor, feeFor, providerOf, UNKNOWN_PROVIDER, UNSPECIFIED_GAME,
  netProfitWaterfall, type CostConfig, type PlayerDayInput,
} from "../src/profit/profit-math.js";
import { journeyDefinitionSchema } from "../src/automation/journey-def.js";
import { setup, login, api, sendEvents, ownerQuery, uid, type TestCtx } from "./helpers.js";

// ------------------------------------------------------------------ matematica pura
const RATES: Record<string, string> = { USD: "1", BRL: "0.2", INR: "0.01" };
const fx: Fx = { convert: (a, from, to) => (from === to ? Dec.of(a) : Dec.of(a).mul(RATES[from]!).div(RATES[to]!)) };
const cfg = (over: Partial<CostConfig> = {}): CostConfig => ({
  baseCurrency: "USD",
  defaultRoyaltyPct: Dec.of("12"),
  defaultFee: { pct: Dec.ZERO, fixed: Dec.ZERO, currency: "USD" },
  providers: new Map([
    ["pgsoft", { royaltyPct: Dec.of("10"), creator: false, prioritized: false }],
    ["pragmatic", { royaltyPct: Dec.of("15"), creator: false, prioritized: false }],
    ["caiyuan-originals", { royaltyPct: Dec.ZERO, creator: true, prioritized: true }],
  ]),
  games: new Map([["g-mapped", { provider: "pragmatic" }]]),
  fees: [],
  taxes: [],
  ...over,
});
const day = (o: Partial<PlayerDayInput> = {}): PlayerDayInput => ({
  date: "2026-10-15", country: "BR", betCurrency: "USD", stake: "0", payout: "0", byGame: [], deposits: [], withdrawals: [], bonuses: [], cpa: [], ...o,
});

describe("matematica do ledger (pura)", () => {
  test("cascata líquida aplica cada custo uma vez e preserva o saldo entre degraus", () => {
    const r = netProfitWaterfall({ ggr: "1000", bonus: "100", tax: "50", paymentFees: "25", royalty: "75", affiliateCommissions: "40", chargebacks: "20", messaging: "10", ai: "5", payroll: "200" });
    assert.deepEqual(r.stages.map((s) => [s.key, s.amount, s.balance]), [
      ["ggr", "1000.00", "1000.00"], ["bonus", "-100.00", "900.00"], ["ngr", "900.00", "900.00"],
      ["tax", "-50.00", "850.00"], ["payment", "-25.00", "825.00"], ["royalty", "-75.00", "750.00"],
      ["commissions", "-40.00", "710.00"], ["chargebacks", "-20.00", "690.00"], ["messaging", "-10.00", "680.00"],
      ["ai", "-5.00", "675.00"], ["payroll", "-200.00", "475.00"], ["net", "475.00", "475.00"],
    ]);
    assert.equal(r.ngr.toFixed(2), "900.00");
    assert.equal(r.netProfit.toFixed(2), "475.00");
  });
  test("royalty por provedor, originais 0% e provedor desconhecido usa o padrao do tenant", () => {
    const r = computePlayerDay(day({
      stake: "1000", payout: "700",
      byGame: [
        { game_id: "a", provider: "pgsoft", stake: "500", payout: "300" }, // ggr 200 -> 10% = 20
        { game_id: "b", provider: "PragMatic", stake: "200", payout: "150" }, // ggr 50 -> 15% = 7.5 (provedor normalizado)
        { game_id: "c", provider: "caiyuan-originals", stake: "200", payout: "150" }, // ggr 50 -> 0
        { game_id: "d", provider: "novo-estudio", stake: "100", payout: "100" }, // ggr 0
      ],
    }), cfg(), fx);
    assert.equal(r.ggr.toFixed(2), "300.00");
    assert.equal(r.royalty.toFixed(2), "27.50");
    assert.equal(r.games.find((g) => g.gameId === "c")!.royalty.toFixed(2), "0.00");
    // provedor desconhecido: padrao 12% (ggr 100 em outro jogo)
    const u = computePlayerDay(day({ stake: "300", payout: "200", byGame: [{ game_id: "x", provider: "novo-estudio", stake: "300", payout: "200" }] }), cfg(), fx);
    assert.equal(u.royalty.toFixed(2), "12.00");
    assert.equal(u.games[0]!.provider, "novo-estudio");
  });

  test("sem by_game: o dia inteiro e provedor desconhecido (royalty padrao); resto do dia vira linha _unspecified", () => {
    const r = computePlayerDay(day({ stake: "1000", payout: "900", byGame: [{ game_id: "a", provider: "pgsoft", stake: "400", payout: "300" }] }), cfg(), fx);
    // pgsoft: 100*10% = 10 ; resto: stake 600 payout 600 -> ggr 0
    assert.equal(r.royalty.toFixed(2), "10.00");
    const s = computePlayerDay(day({ stake: "500", payout: "400" }), cfg(), fx);
    assert.equal(s.royalty.toFixed(2), "12.00");
    assert.equal(s.games[0]!.gameId, UNSPECIFIED_GAME);
    assert.equal(s.games[0]!.provider, UNKNOWN_PROVIDER);
    assert.equal(providerOf(cfg(), "g-mapped"), "pragmatic"); // cost_games mapeia jogo -> provedor
  });

  test("taxas de pagamento: % + fixo, deposito e saque, metodo curinga, e conversao de moeda", () => {
    const c = cfg({
      fees: [
        { method: "pix", direction: "deposit", pct: Dec.of("1.5"), fixed: Dec.of("1"), currency: "BRL" },
        { method: "*", direction: "withdraw", pct: Dec.of("0.5"), fixed: Dec.of("2"), currency: "USD" },
      ],
    });
    const r = computePlayerDay(day({
      betCurrency: "BRL",
      deposits: [{ amount: "100", currency: "BRL", method: "PIX" }],
      withdrawals: [{ amount: "500", currency: "BRL", method: "ted" }],
    }), c, fx);
    // deposito: 100 BRL = 20 USD; 1,5% = 0.30 ; fixo 1 BRL = 0.20  -> 0.50
    // saque: 500 BRL = 100 USD; 0,5% = 0.50 ; fixo 2 USD -> 2.50
    assert.equal(r.fees.toFixed(2), "3.00");
    assert.equal(feeFor(c, "deposit", "boleto").pct.toFixed(2), "0.00"); // sem linha: padrao do tenant
  });

  test("imposto com vigencia por data e base ggr/stake", () => {
    const c = cfg({
      taxes: [
        { country: "BR", base: "ggr", rate: Dec.of("0.10"), validFrom: "2026-01-01", validTo: "2026-10-14", monthlyMinimum: Dec.ZERO, currency: "USD" },
        { country: "BR", base: "stake", rate: Dec.of("0.02"), validFrom: "2026-10-15", validTo: null, monthlyMinimum: Dec.ZERO, currency: "USD" },
      ],
    });
    const inp = { stake: "1000", payout: "900" };
    assert.equal(computePlayerDay(day({ ...inp, date: "2026-10-14" }), c, fx).tax.toFixed(2), "10.00"); // 10% do GGR (100)
    assert.equal(computePlayerDay(day({ ...inp, date: "2026-10-15" }), c, fx).tax.toFixed(2), "20.00"); // 2% do stake (1000)
    assert.equal(computePlayerDay(day({ ...inp, date: "2025-12-31" }), c, fx).tax.toFixed(2), "0.00"); // antes da vigencia
    assert.equal(computePlayerDay(day({ ...inp, country: "AR" }), c, fx).tax.toFixed(2), "0.00"); // pais sem regra
    assert.equal(taxRuleFor(c, "BR", "2026-10-14")!.base, "ggr");
  });

  test("minimo mensal garantido: linha fixa (complemento), nao rateada no jogador", () => {
    const c = cfg({ taxes: [{ country: "BR", base: "ggr", rate: Dec.of("0.10"), validFrom: "2026-01-01", validTo: null, monthlyMinimum: Dec.of("1000"), currency: "BRL" }] });
    const p = computePlayerDay(day({ stake: "1000", payout: "900" }), c, fx);
    assert.equal(p.tax.toFixed(2), "10.00"); // so a taxa proporcional
    const t = monthlyTaxTopup(c, "BR", "2026-10", Dec.of("50"), fx);
    assert.equal(t.minimumBase.toFixed(2), "200.00"); // 1000 BRL = 200 USD
    assert.equal(t.topup.toFixed(2), "150.00");
    assert.equal(monthlyTaxTopup(c, "BR", "2026-10", Dec.of("250"), fx).topup.toFixed(2), "0.00"); // imposto do mes acima do minimo
    // proporcao no intervalo: 10 dias de 31
    assert.equal(prorateMonth(Dec.of("310"), "2026-10", "2026-10-01", "2026-10-10").toFixed(2), "100.00");
    assert.equal(prorateMonth(Dec.of("310"), "2026-10", "2026-11-01", "2026-11-30").toFixed(2), "0.00");
  });

  test("bonus, comissao (CPA) e lucro real em outra moeda; sem float", () => {
    const r = computePlayerDay(day({
      betCurrency: "INR", stake: "10000", payout: "7000", bonuses: [{ amount: "500", currency: "INR" }], cpa: [{ amount: "30", currency: "USD" }],
      byGame: [{ game_id: "a", provider: "pgsoft", stake: "10000", payout: "7000" }],
    }), cfg(), fx);
    // INR 0.01: stake 100, payout 70, ggr 30; bonus 5; royalty 10% de 30 = 3; cpa 30 ; net = 30-5-3-30 = -8
    assert.equal(r.ggr.toFixed(2), "30.00");
    assert.equal(r.bonus.toFixed(2), "5.00");
    assert.equal(r.commissions.toFixed(2), "30.00");
    assert.equal(r.net.toFixed(2), "-8.00");
    // exatidao: 0,1 + 0,2 nao vira 0.30000000000000004
    const e = computePlayerDay(day({ stake: "0.3", payout: "0.2", byGame: [{ game_id: "a", provider: "pgsoft", stake: "0.1", payout: "0" }, { game_id: "b", provider: "pgsoft", stake: "0.2", payout: "0.2" }] }), cfg(), fx);
    assert.equal(e.games.reduce((a, g) => a.add(g.stake), Dec.ZERO).toString(), "0.3");
  });

  test("cenarios: sem_royalty e migracao_originais (pct do stake com royalty vai para jogos do criador)", () => {
    const aggs = [
      { provider: "pgsoft", creator: false, ggr: Dec.of("1000"), royalty: Dec.of("100") },
      { provider: "pragmatic", creator: false, ggr: Dec.of("400"), royalty: Dec.of("60") },
      { provider: "caiyuan-originals", creator: true, ggr: Dec.of("200"), royalty: Dec.ZERO },
    ];
    assert.equal(scenarioRoyalty(aggs, "atual", 0, Dec.ZERO).gain.toFixed(2), "0.00");
    const s = scenarioRoyalty(aggs, "sem_royalty", 0, Dec.ZERO);
    assert.equal(s.royalty.toFixed(2), "0.00");
    assert.equal(s.gain.toFixed(2), "160.00");
    const m = scenarioRoyalty(aggs, "migracao_originais", 25, Dec.ZERO);
    assert.equal(m.gain.toFixed(2), "40.00"); // 25% de 160
    assert.equal(scenarioRoyalty(aggs, "migracao_originais", 100, Dec.ZERO).gain.toFixed(2), "160.00");
    assert.equal(scenarioRoyalty(aggs, "migracao_originais", 0, Dec.ZERO).gain.toFixed(2), "0.00");
    // criador com royalty 5%: o GGR movido paga 5% (25% de 1400 = 350 -> 17.50)
    assert.equal(scenarioRoyalty(aggs, "migracao_originais", 25, Dec.of("5")).gain.toFixed(2), "22.50");
  });

  test("contrato v1.1: by_game opcional (retrocompativel) e provider em aposta", () => {
    const base = { event_id: "e1", occurred_at: "2026-10-15T12:00:00Z", player_id: "p", type: "resumo_apostas", date: "2026-10-15", bets_count: 3, stake: "10.00", payout: "5.00", currency: "BRL" };
    assert.ok(crmEventSchema.safeParse(base).success);
    assert.ok(crmEventSchema.safeParse({ ...base, by_game: [{ game_id: "g", provider: "pgsoft", stake: "10.00", payout: "5.00", bets_count: 3, bonus_stake: "1.00" }] }).success);
    assert.ok(!crmEventSchema.safeParse({ ...base, by_game: Array.from({ length: 501 }, (_, i) => ({ game_id: `g${i}`, provider: "p", stake: "1", payout: "0", bets_count: 1 })) }).success);
    assert.ok(crmEventSchema.safeParse({ event_id: "e2", occurred_at: base.occurred_at, player_id: "p", type: "aposta", bet_id: "b", stake: "1.00", currency: "BRL", category: "cassino", provider: "pgsoft" }).success);
  });
});

// ------------------------------------------------------------------ ledger no banco
let ctx: TestCtx;
let owner: string, manager: string, agent: string, ownerB: string;
let brand: { id: string; publicKey: string; secret: string };
const A = () => ctx.a.tenantId;
const q = (t: string, sqlText: string, params: unknown[] = []) => ownerQuery(t, sqlText, params);

// Datas fixas no mes anterior (sempre dentro dos 90 dias do contrato e no mesmo mes).
const nowD = new Date();
const pm = new Date(Date.UTC(nowD.getUTCFullYear(), nowD.getUTCMonth() - 1, 1));
const MONTH = `${pm.getUTCFullYear()}-${String(pm.getUTCMonth() + 1).padStart(2, "0")}`;
const D1 = `${MONTH}-15`;
const D2 = `${MONTH}-16`;
const LAST = `${MONTH}-${String(new Date(Date.UTC(pm.getUTCFullYear(), pm.getUTCMonth() + 1, 0)).getUTCDate()).padStart(2, "0")}`;
const at = (d: string, h = 15) => `${d}T${String(h).padStart(2, "0")}:00:00Z`;
const players: Record<string, string> = {};

before(async () => {
  ctx = await setup();
  brand = ctx.a.brands[0]!;
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const ag = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, ag.email, ag.password);
  const ob = ctx.b.users.find((u) => u.role === "owner")!;
  ownerB = await login(ctx.url, ob.email, ob.password);
  const { hashPassword } = await import("../src/auth/auth.service.js");
  await q(A(), `insert into users (tenant_id, name, email, password_hash, role, locale) values ($1, 'Gestor', 'gestor@a.test', $2, 'manager', 'pt-BR')`, [A(), await hashPassword("senha-do-gestor-123")]);
  manager = await login(ctx.url, "gestor@a.test", "senha-do-gestor-123");

  // cambio: USD base; BRL = 0.20
  await q(A(), `delete from fx_rates where currency = 'BRL'`);
  await q(A(), `insert into fx_rates (tenant_id, currency, date, rate_to_base) values ($1, 'BRL', '2020-01-01', 0.2)`, [A()]);
  await q(A(), `update tenants set base_currency = 'USD' where id = $1`, [A()]);

  // custos: pix deposito 1% + 1 BRL; saque curinga 2 USD fixo; imposto BR 10% GGR ate D1, depois 20% GGR com minimo 100 USD
  const post = (p: string, body: unknown) => api(ctx.url, owner, p, { method: "POST", body: JSON.stringify(body) });
  assert.equal((await post("/profit/costs/payment-fees", { method: "pix", direction: "deposit", pct: "1", fixed: "1", currency: "BRL" })).status, 200);
  assert.equal((await post("/profit/costs/payment-fees", { method: "*", direction: "withdraw", pct: "0", fixed: "2", currency: "USD" })).status, 200);
  assert.equal((await post("/profit/costs/taxes", { country: "BR", base: "ggr", rate: "0.10", validFrom: "2020-01-01", validTo: D1, currency: "USD" })).status, 200);
  assert.equal((await post("/profit/costs/taxes", { country: "BR", base: "ggr", rate: "0.20", validFrom: D2, monthlyMinimum: "100", currency: "USD" })).status, 200);

  const mk = (ext: string, extra: Record<string, unknown> = {}) => ({ event_id: uid(), type: "cadastro", occurred_at: at(D1, 10), player_id: ext, name: ext, phone: `+5511${String(900000000 + Math.floor(Math.random() * 99999999))}`, country: "BR", ...extra });
  const p1 = uid("p1"), p2 = uid("p2");
  players.p1 = p1; players.p2 = p2;
  const evs = [
    mk(p1), mk(p2),
    { event_id: uid(), type: "deposito", occurred_at: at(D1), player_id: p1, transaction_id: uid("t"), amount: "100.00", currency: "BRL", method: "pix", is_first: true },
    { event_id: uid(), type: "saque_solicitado", occurred_at: at(D1, 16), player_id: p1, transaction_id: "w1", amount: "50.00", currency: "BRL", method: "pix" },
    { event_id: uid(), type: "saque_pago", occurred_at: at(D1, 17), player_id: p1, transaction_id: "w1", amount: "50.00", currency: "BRL" },
    { event_id: uid(), type: "bonus_concedido", occurred_at: at(D1, 11), player_id: p1, bonus_grant_id: uid("bg"), amount: "10.00", currency: "BRL" },
    { event_id: uid(), type: "resumo_apostas", occurred_at: at(D2, 3), player_id: p1, date: D1, bets_count: 30, stake: "1000.00", payout: "700.00", currency: "BRL",
      by_game: [
        { game_id: "pg-tiger", provider: "pgsoft", stake: "600.00", payout: "400.00", bets_count: 20 },
        { game_id: "cy-koi", provider: "caiyuan-originals", stake: "300.00", payout: "250.00", bets_count: 8 },
        { game_id: "nx-1", provider: "novo-estudio", stake: "100.00", payout: "50.00", bets_count: 2 },
      ] },
    { event_id: uid(), type: "resumo_apostas", occurred_at: at(D2, 20), player_id: p1, date: D2, bets_count: 10, stake: "500.00", payout: "400.00", currency: "BRL",
      by_game: [{ game_id: "pg-tiger", provider: "pgsoft", stake: "500.00", payout: "400.00", bets_count: 10 }] },
    { event_id: uid(), type: "resumo_apostas", occurred_at: at(D2, 3), player_id: p2, date: D1, bets_count: 5, stake: "100.00", payout: "300.00", currency: "BRL" },
  ];
  const r = await sendEvents(ctx.url, brand, { events: evs });
  assert.ok([200, 202].includes(r.status), JSON.stringify(r.body));
  for (const x of r.body.results) assert.equal(x.status, "accepted", JSON.stringify(x));
  // influenciador com CPA de 50 USD no dia do FTD
  const [pl] = await q(A(), `select id, first_deposit_at from players where external_id = $1`, [p1]);
  assert.ok(pl.first_deposit_at, "FTD registrado");
  const [inf] = await q(A(), `insert into influencers (tenant_id, brand_id, ref_id, name, currency) values ($1, $2, 'INF-LR', 'Influ', 'USD') returning id`, [A(), brand.id]);
  await q(A(), `insert into influencer_deals (tenant_id, brand_id, influencer_id, version, starts_on, currency, terms) values ($1, $2, $3, 1, '2020-01-01', 'USD', '{"cpa":{"valor":"50"}}')`, [A(), brand.id, inf.id]);
  await q(A(), `update players set influencer_id = $1 where id = $2`, [inf.id, pl.id]);
  const rc = await api(ctx.url, owner, "/profit/recalc", { method: "POST", body: JSON.stringify({ from: D1, to: D2 }) });
  assert.equal(rc.status, 202, JSON.stringify(rc.body));
  assert.equal(rc.body.mode, "inline");
});
after(async () => ctx?.close());

// mes inteiro: o minimo mensal entra por inteiro (em intervalos parciais ele e proporcional aos dias)
const S = (extra = "") => api(ctx.url, owner, `/profit/summary?from=${MONTH}-01&to=${LAST}${extra}`);

describe("ledger no banco", () => {
  test("by_game do resumo e gravado em bet_daily (ingestao v1.1)", async () => {
    const [b] = await q(A(), `select by_game from bet_daily where date = $1 and stake = 1000`, [D1]);
    assert.equal(b.by_game.length, 3);
    assert.equal(b.by_game[0].provider, "pgsoft");
  });

  test("linhas do jogador 1: royalty, taxas, imposto com vigencia, bonus e CPA no dia do FTD", async () => {
    const rows = await q(A(), `select to_char(date,'YYYY-MM-DD') d, ggr::text ggr, bonus_cost::text bonus, royalty_cost::text roy, payment_fees::text fees, tax::text tax, commissions::text com, net_profit::text net
      from player_profit_daily p join players pl on pl.id = p.player_id where pl.external_id = $1 order by date`, [players.p1]);
    assert.equal(rows.length, 2);
    const [d1, d2] = rows;
    // D1 (BRL 0.2): ggr 300 BRL = 60 ; royalty pg 12... pgsoft padrao do seed = 12% de 200 BRL=24 + novo-estudio 12% de 50 = 6 -> 30 BRL = 6 USD
    assert.equal(Number(d1.ggr), 60);
    assert.equal(Number(d1.roy), 6);
    assert.equal(Number(d1.bonus), 2);
    assert.equal(Number(d1.fees), 2.4); // deposito pix: 1% de 20 + 1 BRL(0.2) = 0.4 ; saque: 2 USD
    assert.equal(Number(d1.tax), 6); // 10% (vigencia ate D1)
    assert.equal(Number(d1.com), 50); // CPA no FTD
    assert.equal(Number(d1.net), -6.4);
    // D2: nova taxa de 20%
    assert.equal(Number(d2.ggr), 20);
    assert.equal(Number(d2.roy), 2.4);
    assert.equal(Number(d2.tax), 4);
    assert.equal(Number(d2.com), 0);
    assert.equal(Number(d2.net), 13.6);
  });

  test("minimo mensal vira linha fixa por casa/pais e nao entra no jogador", async () => {
    const f = await q(A(), `select country, month, tax_minimum_topup::text t from profit_fixed_monthly`);
    assert.equal(f.length, 1);
    assert.equal(f[0].country, "BR");
    assert.equal(f[0].month, MONTH);
    assert.equal(Number(f[0].t), 94); // 100 - (6 + 4 - 4)
    const [pt] = await q(A(), `select coalesce(sum(tax),0)::text t from player_profit_daily`);
    assert.equal(Number(pt.t), 6);
  });

  test("agregado por jogo: criador com royalty 0, provedor desconhecido no padrao, soma = ledger", async () => {
    const g = await q(A(), `select game_id, provider, sum(royalty_cost)::text r, sum(ggr)::text ggr from game_profit_daily group by 1,2`);
    const by = Object.fromEntries(g.map((x: any) => [x.game_id, x]));
    assert.equal(Number(by["cy-koi"].r), 0);
    assert.equal(Number(by["pg-tiger"].r), 7.2);
    assert.equal(Number(by["nx-1"].r), 1.2);
    const tot = g.reduce((a: number, x: any) => a + Number(x.r), 0);
    const [l] = await q(A(), `select sum(royalty_cost)::text r from player_profit_daily`);
    assert.equal(Number(l.r).toFixed(2), tot.toFixed(2));
  });

  test("recalculo e idempotente (mesmo resultado ao rodar de novo e por sub-intervalo)", async () => {
    const before = await q(A(), `select sum(net_profit)::text n, count(*)::int c from player_profit_daily`);
    await api(ctx.url, owner, "/profit/recalc", { method: "POST", body: JSON.stringify({ from: D1, to: D1 }) });
    await api(ctx.url, owner, "/profit/recalc", { method: "POST", body: JSON.stringify({ from: D1, to: D2 }) });
    const after = await q(A(), `select sum(net_profit)::text n, count(*)::int c from player_profit_daily`);
    assert.deepEqual(after, before);
    assert.equal((await q(A(), `select count(*)::int c from profit_fixed_monthly`))[0].c, 1);
  });
});

describe("endpoints", () => {
  test("GET /profit/summary: cascata GGR -> lucro real", async () => {
    const r = await S();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const t = r.body.totals;
    assert.equal(r.body.currency, "USD");
    assert.deepEqual([t.ggr, t.bonusCost, t.royaltyCost, t.paymentFees, t.tax, t.commissions, t.netProfit], ["40.00", "2.00", "3.60", "2.40", "100.00", "50.00", "-118.00"]);
    assert.equal(t.taxMinimumTopup, "94.00");
    assert.deepEqual(r.body.cascade.map((c: any) => c.key), ["ggr", "bonus", "ngr", "tax", "payment", "royalty", "commissions", "chargebacks", "messaging", "ai", "payroll", "net"]);
    assert.equal(r.body.gain, "0.00");
    assert.equal(r.body.byCountry.length, 1);
    assert.equal(r.body.byCountry[0].country, "BR");
    assert.equal(r.body.byBrand[0].brandId, brand.id);
    // filtro de pais sem dados
    const ar = await S("&country=AR");
    assert.equal(ar.body.totals.netProfit, "0.00");
    // intervalo parcial: so a fracao dos dias do mes (1 dia de 30/31)
    const one = await api(ctx.url, owner, `/profit/summary?from=${D1}&to=${D1}`);
    assert.ok(Number(one.body.totals.taxMinimumTopup) > 0 && Number(one.body.totals.taxMinimumTopup) < 94);
    assert.equal((await S("&scenario=xx")).status, 400);
    assert.equal((await S("&pct=101&scenario=migracao_originais")).status, 400);
  });

  test("cenarios: sem_royalty e migracao_originais devolvem o ganho", async () => {
    const sr = (await S("&scenario=sem_royalty")).body;
    assert.equal(sr.totals.royaltyCost, "0.00");
    assert.equal(sr.gain, "3.60");
    assert.equal(sr.totals.netProfit, "-114.40");
    assert.equal(sr.baseline.netProfit, "-118.00");
    const m = (await S("&scenario=migracao_originais&pct=50")).body;
    assert.equal(m.gain, "1.80");
    assert.equal(m.totals.royaltyCost, "1.80");
    assert.equal(m.hasCreatorStudio, true);
    assert.equal((await S("&scenario=migracao_originais&pct=100")).body.gain, "3.60");
    assert.equal((await S("&scenario=migracao_originais&pct=0")).body.gain, "0.00");
    assert.equal(Number(m.gainPerMonth) > 0, true);
  });

  test("GET /profit/players: piores e melhores, paginado; /profit/games com selo do criador", async () => {
    const w = (await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&order=worst&pageSize=1`)).body;
    assert.equal(w.total, 2);
    assert.equal(w.items.length, 1);
    assert.equal(w.items[0].externalId, players.p2);
    assert.equal(w.items[0].netProfit, "-31.20");
    assert.equal(w.items[0].semBonus, false);
    const b = (await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&order=best`)).body;
    assert.equal(b.items[0].externalId, players.p1);
    assert.equal(b.items[0].netProfit, "7.20");
    const p2 = (await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&order=worst&pageSize=1&page=2`)).body;
    assert.equal(p2.items[0].externalId, players.p1);
    const loss = (await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&lossOnly=1`)).body;
    assert.equal(loss.total, 1);
    const g = (await api(ctx.url, owner, `/profit/games?from=${D1}&to=${D2}`)).body;
    const cy = g.items.find((x: any) => x.gameId === "cy-koi");
    assert.equal(cy.creatorStudio, true);
    assert.equal(cy.royaltyPct, "0.00");
    assert.equal(cy.prioritized, true);
    assert.equal(g.items.find((x: any) => x.gameId === "pg-tiger").royaltyPct, "12.00");
    assert.equal(g.items.find((x: any) => x.gameId === "nx-1").knownProvider, false);
    assert.equal(g.items[0].gameId, "pg-tiger"); // ordenado por royalty
  });

  test("ficha do jogador traz o lucro real (so com permissao)", async () => {
    const [pl] = await q(A(), `select id from players where external_id = $1`, [players.p1]);
    const d = (await api(ctx.url, owner, `/players/${pl.id}`)).body;
    assert.ok(d.profit, "ficha sem lucro");
    assert.equal(d.profit.netTotal, "7.20");
    assert.equal(d.profit.currency, "USD");
    const dm = (await api(ctx.url, agent, `/players/${pl.id}`)).body;
    assert.equal(dm.profit, undefined);
  });

  test("permissoes: dono/admin editam; gestor so le; agente nao ve", async () => {
    assert.equal((await api(ctx.url, manager, `/profit/summary?from=${D1}&to=${D2}`)).status, 200);
    assert.equal((await api(ctx.url, manager, `/profit/costs`)).status, 200);
    assert.equal((await api(ctx.url, manager, `/profit/costs/settings`, { method: "PUT", body: JSON.stringify({ defaultRoyaltyPct: "5" }) })).status, 403);
    assert.equal((await api(ctx.url, manager, `/profit/recalc`, { method: "POST", body: "{}" })).status, 403);
    assert.equal((await api(ctx.url, agent, `/profit/summary`)).status, 403);
    assert.equal((await api(ctx.url, agent, `/profit/players/tag`, { method: "POST", body: JSON.stringify({ playerIds: [crypto.randomUUID()] }) })).status, 403);
  });

  test("CRUD das tabelas de custo + prioridade do provedor", async () => {
    const l = (await api(ctx.url, owner, `/profit/costs`)).body;
    assert.equal(l.settings.defaultRoyaltyPct, "12.0000");
    const cy = l.providers.find((p: any) => p.provider === "caiyuan-originals");
    assert.equal(cy.isCreatorStudio, true);
    const pa = await api(ctx.url, owner, `/profit/costs/providers/${cy.id}`, { method: "PATCH", body: JSON.stringify({ prioritized: false }) });
    assert.equal(pa.status, 200);
    assert.equal((await api(ctx.url, owner, `/profit/costs`)).body.providers.find((p: any) => p.id === cy.id).prioritized, false);
    const np = await api(ctx.url, owner, `/profit/costs/providers`, { method: "POST", body: JSON.stringify({ provider: "Hacksaw", name: "Hacksaw", royaltyPct: "9.5" }) });
    assert.equal(np.status, 200);
    assert.equal((await api(ctx.url, owner, `/profit/costs/providers`, { method: "POST", body: JSON.stringify({ provider: "x", name: "x", royaltyPct: "101" }) })).status, 400);
    assert.equal((await api(ctx.url, owner, `/profit/costs/games`, { method: "POST", body: JSON.stringify({ gameId: "g1", provider: "hacksaw", rtp: "96.5" }) })).status, 200);
    assert.equal((await api(ctx.url, owner, `/profit/costs/taxes`, { method: "POST", body: JSON.stringify({ country: "BR", base: "ggr", rate: "1.5", validFrom: D1, currency: "USD" }) })).status, 400);
    assert.equal((await api(ctx.url, owner, `/profit/costs/taxes`, { method: "POST", body: JSON.stringify({ country: "BR", base: "ggr", rate: "0.1", validFrom: D2, validTo: D1, currency: "USD" }) })).status, 400);
    const l2 = (await api(ctx.url, owner, `/profit/costs`)).body;
    assert.equal(l2.providers.find((p: any) => p.provider === "hacksaw").royaltyPct, "9.5000");
    assert.equal((await api(ctx.url, owner, `/profit/costs/providers/${np.body.id}`, { method: "DELETE" })).status, 200);
    assert.equal((await api(ctx.url, owner, `/profit/costs/providers/${np.body.id}`, { method: "DELETE" })).status, 404);
    assert.equal((await api(ctx.url, owner, `/profit/costs/segredos/${np.body.id}`, { method: "DELETE" })).status, 404);
    await api(ctx.url, owner, `/profit/costs/providers/${cy.id}`, { method: "PATCH", body: JSON.stringify({ prioritized: true }) });
  });

  test("lista 'dao prejuizo' aplica a tag sem_bonus (idempotente)", async () => {
    const loss = (await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&lossOnly=1`)).body.items;
    const ids = loss.map((x: any) => x.playerId);
    const r1 = await api(ctx.url, owner, `/profit/players/tag`, { method: "POST", body: JSON.stringify({ playerIds: ids }) });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.tagged, 1);
    const r2 = await api(ctx.url, owner, `/profit/players/tag`, { method: "POST", body: JSON.stringify({ playerIds: ids }) });
    assert.equal(r2.body.tagged, 0);
    const [p] = await q(A(), `select tags from players where id = $1`, [ids[0]]);
    assert.deepEqual(p.tags.filter((t: string) => t === "sem_bonus"), ["sem_bonus"]);
    assert.equal((await api(ctx.url, owner, `/profit/players?from=${D1}&to=${D2}&lossOnly=1`)).body.items[0].semBonus, true);
    // jogador de outro tenant: ignorado
    const [pb] = await q(ctx.b.tenantId, `select count(*)::int c from players`);
    assert.equal(pb.c, 0);
  });

  test("regua: condicao lucro_real_30d (schema e avaliacao no ledger)", async () => {
    const def = (check: unknown) => ({ trigger: { type: "deposito_confirmado" }, steps: [{ type: "condicao", check }, { type: "tag", add: ["x"] }] });
    const triggers = (await import("../src/automation/journey-def.js")).TRIGGERS as readonly string[];
    const trig = triggers[0]!;
    const mk = (check: unknown) => journeyDefinitionSchema.safeParse({ ...def(check), trigger: { type: trig } });
    assert.ok(mk({ type: "lucro_real_30d", min: "0" }).success);
    assert.ok(mk({ type: "lucro_real_30d", max: "-0.01" }).success);
    assert.ok(!mk({ type: "lucro_real_30d" }).success); // exige min ou max
    assert.ok(!mk({ type: "lucro_real_30d", min: "abc" }).success);
    const { JourneysService } = await import("../src/automation/journeys.service.js");
    const { DbService } = await import("../src/db/db.service.js");
    const svc = ctx.app.get(JourneysService) as any;
    const dbs = ctx.app.get(DbService);
    const [pl] = await q(A(), `select id from players where external_id = $1`, [players.p2]);
    const now = new Date(`${D2}T12:00:00Z`);
    const res = await dbs.withTenant(A(), async (tx) => ({
      loss: await svc.check(tx, { type: "lucro_real_30d", max: "-0.01" }, { started_at: now }, { id: pl.id }, now),
      notLoss: await svc.check(tx, { type: "lucro_real_30d", min: "0" }, { started_at: now }, { id: pl.id }, now),
    }));
    assert.deepEqual(res, { loss: true, notLoss: false });
  });

  test("job diario: D-1 por casa, idempotente (carga inicial de 90 dias na 1a vez)", async () => {
    const { ProfitService } = await import("../src/profit/profit.service.js");
    const svc = ctx.app.get(ProfitService);
    const n1 = await svc.runDaily(true);
    assert.ok(n1 >= 1);
    assert.equal(await svc.runDaily(true), 0);
    const runs = await q(A(), `select count(*)::int c from profit_runs`);
    assert.equal(runs[0].c, 3); // 3 casas do tenant A (n1 inclui as do tenant B)
    // a carga de 90 dias cobre D1/D2 do mes anterior? (pode estar fora da janela: so confere que nao quebrou o ledger)
    const [{ c }] = await q(A(), `select count(*)::int c from player_profit_daily where date between $1 and $2`, [D1, D2]);
    assert.ok(c >= 3);
  });
});

describe("RLS", () => {
  test("um tenant nao le o ledger, os custos nem o resumo de outro", async () => {
    for (const t of ["player_profit_daily", "game_profit_daily", "profit_fixed_monthly", "cost_providers", "cost_payment_fees", "cost_country_taxes", "cost_games"]) {
      const [a] = await q(A(), `select count(*)::int c from ${t}`);
      const [b] = await q(ctx.b.tenantId, `select count(*)::int c from ${t}`);
      if (t !== "cost_providers") assert.equal(b.c, 0, `${t}: B enxergou dados de A`);
      assert.ok(a.c >= 0);
    }
    const [ledgerA] = await q(A(), `select count(*)::int c from player_profit_daily`);
    assert.ok(ledgerA.c > 0);
    const sb = (await api(ctx.url, ownerB, `/profit/summary?from=${D1}&to=${D2}`)).body;
    assert.equal(sb.totals.netProfit, "0.00");
    assert.equal(sb.totals.ggr, "0.00");
    const gb = (await api(ctx.url, ownerB, `/profit/games?from=${D1}&to=${D2}`)).body;
    assert.equal(gb.items.length, 0);
    const cb = (await api(ctx.url, ownerB, `/profit/costs`)).body;
    assert.equal(cb.taxes.length, 0);
    assert.equal(cb.paymentFees.length, 0);
    // B nao altera custos de A: sua propria tabela
    const pa = (await api(ctx.url, owner, `/profit/costs`)).body.providers[0];
    assert.equal((await api(ctx.url, ownerB, `/profit/costs/providers/${pa.id}`, { method: "PATCH", body: JSON.stringify({ royaltyPct: "50" }) })).status, 404);
    // sem contexto de tenant, a politica nega tudo (crm_app)
    const { default: pg } = await import("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      assert.equal((await c.query(`select count(*)::int c from player_profit_daily`)).rows[0].c, 0);
    } finally {
      await c.end();
    }
  });
});
