/**
 * Simulador de lucro antes do disparo (faixa p10-p90, prior conservador, "estimativa fraca", exclusao de risco), prometido x entregue
 * e Fila de dinheiro (ordenacao por valor esperado x confianca, execucao de 1 clique com confirmacao e log, "se pagou N vezes").
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
// helpers primeiro: define as variaveis de ambiente (banco de teste) antes de qualquer modulo da API ler a configuracao
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { DEFAULT_PRIOR, forecast, promisedVsDelivered, segmentEffect, Z80, type HistUnit, type SegmentInput } from "../src/forecast/forecast-math.js";
import { CONFIDENCE, generatedInMonth, paidTimes, rankActions } from "../src/money-queue/ranking.js";
import { seedUpliftScenario, simulateUplift } from "../src/uplift/uplift-sim.js";
import { DbService } from "../src/db/db.service.js";

// ------------------------------------------------------------------ matematica pura
const units = (nT: number, nC: number, dT: number, dC: number, retT: number, retC: number): HistUnit[] => {
  const out: HistUnit[] = [];
  // desvio fixo: valores alternados em torno da media
  for (let i = 0; i < nT; i++) out.push({ treated: true, net: dT + (i % 2 ? 5 : -5), bc: 2, returned: i < nT * retT, depCount: i < nT * retT ? 2 : 0, depValue: i < nT * retT ? 100 : 0 });
  for (let i = 0; i < nC; i++) out.push({ treated: false, net: dC + (i % 2 ? 5 : -5), bc: 0, returned: i < nC * retC, depCount: i < nC * retC ? 2 : 0, depValue: i < nC * retC ? 100 : 0 });
  return out;
};

describe("previsao com faixa", () => {
  test("segmentEffect: so com o minimo de jogadores por braco; diferenca bruta soma o bonus de volta", () => {
    assert.equal(segmentEffect(units(50, 200, 10, 0, 0.3, 0.2), 100), null, "tratados abaixo do minimo");
    const e = segmentEffect(units(400, 400, 10, 0, 0.3, 0.2), 100, 0)!;
    assert.ok(Math.abs(e.gross.diff - 12) < 0.01, `bruto = liquido (10) + bonus (2): ${e.gross.diff}`);
    assert.ok(Math.abs(e.ret.diff - 0.1) < 0.01);
    assert.ok(e.gross.se > 0);
    assert.ok(Math.abs(e.bonusPerT - 2) < 1e-9);
  });

  const seg = (audience: number, effect: SegmentInput["effect"], basis: SegmentInput["basis"]): SegmentInput => ({ key: "quente", audience, ticket: 100, effect, basis });

  test("faixa p10 < p50 < p90, p50 = n x diferenca - bonus - mensagens, e a faixa estreita com mais historico", () => {
    const small = segmentEffect(units(120, 120, 10, 0, 0.3, 0.2), 100, 0)!;
    const big = segmentEffect(units(4000, 4000, 10, 0, 0.3, 0.2), 100, 0)!;
    const a = forecast({ segments: [seg(1000, small, "historico_similar")], prior: DEFAULT_PRIOR, offerCostPerPlayer: 3, messageCost: 50 });
    const b = forecast({ segments: [seg(1000, big, "historico_similar")], prior: DEFAULT_PRIOR, offerCostPerPlayer: 3, messageCost: 50 });
    for (const r of [a, b]) {
      assert.ok(r.netIncremental.p10 < r.netIncremental.p50 && r.netIncremental.p50 < r.netIncremental.p90);
      assert.equal(r.bonusCost.p50, 3000, "custo do bonus = n x custo por jogador da oferta escolhida");
      assert.equal(r.messageCost, 50);
      assert.ok(Math.abs(r.netIncremental.p50 - (r.grossIncremental.p50 - 3000 - 50)) < 0.02);
      assert.ok(r.incrementalReturners.p10 >= 0, "retorno nunca negativo");
    }
    assert.ok(Math.abs(b.grossIncremental.p50 - 12_000) < 50);
    assert.ok(b.netIncremental.p90 - b.netIncremental.p10 < a.netIncremental.p90 - a.netIncremental.p10, "mais historico = faixa mais estreita");
    assert.equal(b.weak, false);
    assert.equal(b.coveragePct, 100);
    assert.ok(Z80 > 1.28 && Z80 < 1.29);
  });

  test("sem historico: prior conservador (p10 negativo), marcado estimativa fraca, e soma priors de forma correlacionada", () => {
    const r = forecast({ segments: [seg(1000, null, "prior")], prior: DEFAULT_PRIOR, offerCostPerPlayer: null, messageCost: 0 });
    assert.equal(r.weak, true);
    assert.equal(r.coveragePct, 0);
    assert.ok(r.netIncremental.p10 < 0, "o pior caso do prior perde dinheiro (bonus pago a quem voltaria igual)");
    assert.ok(r.incrementalReturners.p10 === 0 && r.incrementalReturners.p50 === 15 && r.incrementalReturners.p90 === 30, "1,5% com piso 0 e teto 2x");
    assert.equal(r.returners.p50, 55, "5,5% voltam (4% sem a oferta + 1,5% pela oferta)");
    assert.equal(r.deposits.count.p50, 137.5);
    // dobrar o publico dobra tudo (sem historico nao ha ruido estatistico para raiz-quadrada)
    const r2 = forecast({ segments: [seg(2000, null, "prior")], prior: DEFAULT_PRIOR, offerCostPerPlayer: null, messageCost: 0 });
    assert.ok(Math.abs(r2.netIncremental.p50 - 2 * r.netIncremental.p50) < 0.05);
    // prior editavel pelo dono
    const aggressive = forecast({ segments: [seg(1000, null, "prior")], prior: { ...DEFAULT_PRIOR, returnPct: 5 }, offerCostPerPlayer: null, messageCost: 0 });
    assert.ok(aggressive.netIncremental.p50 > r.netIncremental.p50);
  });

  test("cobertura mista: historico em parte do publico; menos de 50% coberto = fraca", () => {
    const e = segmentEffect(units(400, 400, 10, 0, 0.3, 0.2), 100, 0)!;
    const mixed = forecast({ segments: [seg(300, e, "historico_geral"), { ...seg(700, null, "prior"), key: "frio" }], prior: DEFAULT_PRIOR, offerCostPerPlayer: null, messageCost: 0 });
    assert.equal(mixed.coveragePct, 30);
    assert.equal(mixed.weak, true);
    assert.equal(mixed.segments.length, 2);
    const mostly = forecast({ segments: [seg(700, e, "historico_geral"), { ...seg(300, null, "prior"), key: "frio" }], prior: DEFAULT_PRIOR, offerCostPerPlayer: null, messageCost: 0 });
    assert.equal(mostly.weak, false);
  });
});

describe("prometido x entregue (puro)", () => {
  const band = { p10: 100, p50: 500, p90: 900 };
  test("dentro da faixa, acima, abaixo e aprendendo; mensagens saem do entregue", () => {
    const d = (incremental: number, state = "provado_lucro") => ({ incremental, ciLow: null, ciHigh: null, state, daysObserved: 14 });
    assert.equal(promisedVsDelivered(band, 50, d(650)).status, "dentro_da_faixa");
    assert.equal(promisedVsDelivered(band, 50, d(650)).delivered, 600);
    assert.equal(promisedVsDelivered(band, 50, d(650)).gap, 100);
    assert.equal(promisedVsDelivered(band, 0, d(2000)).status, "acima");
    assert.equal(promisedVsDelivered(band, 0, d(-300, "prejuizo_provado")).status, "abaixo");
    assert.equal(promisedVsDelivered(band, 0, d(120)).status, "dentro_da_faixa");
    assert.equal(promisedVsDelivered(band, 0, d(60)).status, "abaixo", "60 < p10");
    assert.equal(promisedVsDelivered(band, 0, d(400, "aprendendo")).status, "aprendendo");
    assert.equal(promisedVsDelivered(band, 0, null).status, "aprendendo");
    assert.equal(promisedVsDelivered(null, 0, d(10)).status, "sem_previsao");
  });
});

describe("fila de dinheiro (puro)", () => {
  test("ordena por valor esperado x confianca; empate: maior valor; ignora valor <= 0", () => {
    const mk = (key: string, mid: number, confidence: number) => ({ key, value: { low: 0, mid, high: mid * 2 }, confidence, mode: "open" as const });
    const r = rankActions([mk("a", 1000, 0.35), mk("b", 500, 0.9), mk("c", 0, 0.9), mk("d", 400, 0.9), mk("e", -50, 0.9), mk("f", 700, 0.5)]);
    assert.deepEqual(r.map((x) => x.key), ["b", "d", "a", "f"], "b=450, d=360, a=f=350 (empate: maior valor esperado primeiro)");
    assert.deepEqual(r.map((x) => x.score), [450, 360, 350, 350]);
  });
  test("prova por holdout pesa mais que heuristica com o mesmo valor", () => {
    const base = { value: { low: 0, mid: 1000, high: 2000 }, mode: "open" as const };
    const r = rankActions([{ key: "heuristica", confidence: CONFIDENCE.baleia, ...base }, { key: "holdout", confidence: CONFIDENCE.provadoHoldout, ...base }]);
    assert.equal(r[0]!.key, "holdout");
  });
  test("'o CAIYUAN ja gerou X': so provado por holdout e so o que entrou no mes; 'se pagou N vezes'", () => {
    const g = generatedInMonth([
      { state: "provado_lucro", latest: 1000, beforeMonth: 400 },
      { state: "provado_lucro", latest: 300, beforeMonth: null },
      { state: "sem_prova", latest: 9999, beforeMonth: 0 },
      { state: "prejuizo_provado", latest: -500, beforeMonth: 0 },
    ]);
    assert.equal(g, 900);
    assert.equal(paidTimes(g, 300), 3);
    assert.equal(paidTimes(g, 250), 3.6);
    assert.equal(paidTimes(g, null), null);
    assert.equal(paidTimes(g, 0), null);
  });
});

// ------------------------------------------------------------------ API + banco
let ctx: TestCtx;
let owner = "", agent = "", ownerB = "";
const A = () => ctx.a.tenantId;
const B = () => ctx.b.tenantId;
const q = (sqlText: string, params: unknown[] = [], t = A()) => ownerQuery(t, sqlText, params);
const today = new Date().toISOString().slice(0, 10);
const post = (p: string, body: unknown = {}, c = owner) => api(ctx.url, c, p, { method: "POST", body: JSON.stringify(body) });
const put = (p: string, body: unknown, c = owner) => api(ctx.url, c, p, { method: "PUT", body: JSON.stringify(body) });
const get = (p: string, c = owner) => api(ctx.url, c, p);
const tx = <T>(fn: (t: any) => Promise<T>, tenant = A()): Promise<T> => ctx.app.get(DbService).withTenant(tenant, fn);
const brandA = () => ctx.a.brands[0]!.id;

before(async () => {
  ctx = await setup({ keepControlMin: true });
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const ag = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, ag.email, ag.password);
  const ob = ctx.b.users.find((u) => u.role === "owner")!;
  ownerB = await login(ctx.url, ob.email, ob.password);
});
after(async () => { await ctx?.close(); });

const mkJourney = async (name: string) => (await q(`insert into journeys (tenant_id, brand_id, name, status, trigger_type) values ($1, $2, $3, 'ativa', 'temperatura') returning id`, [A(), brandA(), name]))[0].id as string;
const mkCampaign = async (name: string, message: object, extra = "") =>
  (await q(`insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2, $3, 'rascunho', '{}', $4::jsonb, 10 ${extra ? ", " + extra.split("=")[1] : ""}) returning id`, [A(), brandA(), name, JSON.stringify(message)]))[0].id as string;

describe("simulador: historico da casa, risco, rodadas gratis e salvar", () => {
  let jHist = "", camp = "", bonusFs = "";
  before(async () => {
    jHist = await mkJourney("Historico");
    await tx((t) => seedUpliftScenario(t, { tenantId: A(), brandId: brandA(), automationId: jHist, kind: "journey", today, windowDays: 7, players: simulateUplift({ seed: 7, scale: 0.5 }), prefix: "fc" }));
    // jogo com RTP 96% e taxa de provedor 3%; bonus de 50 rodadas de 0,20
    await q(`insert into cost_providers (tenant_id, provider, name, royalty_pct) values ($1, 'pgx', 'PGX', 12)`, [A()]);
    await q(`insert into cost_games (tenant_id, game_id, provider, name, rtp, fs_provider_fee_pct) values ($1, 'slot-9', 'pgx', 'Slot 9', 96, 3)`, [A()]);
    bonusFs = (await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value, fs_game_id, fs_rounds, fs_value_per_round, fs_currency) values ($1, $2, '50 rodadas', 'rodadas_gratis', '50 rodadas', 'slot-9', 50, 0.20, 'USD') returning id`, [A(), brandA()]))[0].id;
    camp = await mkCampaign("Reativar quentes", { body: { "pt-BR": "oi" }, bonusId: bonusFs });
  });

  test("usa o historico por segmento (holdout); sem historico no segmento pequeno cai no prior; faixa p10<p50<p90", async () => {
    const r = await post("/forecast/simulate", { automationId: camp, kind: "campaign" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const f = r.body;
    const by = new Map<string, any>(f.result.segments.map((s: any) => [s.key, s]));
    assert.equal(by.get("quente").basis, "historico_geral", "oferta de rodadas gratis ainda sem campanha parecida: historico geral da casa");
    assert.equal(by.get("novo").basis, "prior", "segmento com poucos controles: prior");
    assert.ok(by.get("quente").p10 > 0, `quente e persuadivel: ${JSON.stringify(by.get("quente"))}`);
    assert.ok(by.get("frio").p90 < 0, "frio reage mal ao bonus: prejuizo ate no p90");
    assert.ok(f.result.netIncremental.p10 < f.result.netIncremental.p50 && f.result.netIncremental.p50 < f.result.netIncremental.p90);
    assert.equal(f.weak, false, "mais da metade do publico tem historico");
    assert.ok(f.result.coveragePct > 80);
    assert.equal(f.history.similarAutomations, 0);
  });

  test("custo do bonus de rodadas gratis = rodadas x valor x (RTP + taxa do provedor), vezes os tratados", async () => {
    const f = (await post("/forecast/simulate", { automationId: camp, kind: "campaign" })).body;
    // 50 x 0,20 = 10 apostados; RTP 96% => 9,60; taxa 3% => 0,30; total 9,90 por jogador
    assert.equal(f.offer.type, "rodadas_gratis");
    assert.equal(f.offer.costSource, "rodadas_gratis");
    assert.ok(Math.abs(f.offer.costPerPlayer - 9.9) < 1e-9, String(f.offer.costPerPlayer));
    assert.ok(Math.abs(f.result.bonusCost.p50 - 9.9 * f.audience.treated) < 1, `${f.result.bonusCost.p50} vs ${9.9 * f.audience.treated}`);
    // jogo do criador (taxa 0, RTP 96): so o pagamento esperado
    await q(`update cost_providers set is_creator_studio = true where provider = 'pgx'`);
    const c = (await post("/forecast/simulate", { automationId: camp, kind: "campaign" })).body;
    assert.ok(Math.abs(c.offer.costPerPlayer - 9.6) < 1e-9);
    await q(`update cost_providers set is_creator_studio = false where provider = 'pgx'`);
    // custo informado pelo dono tem prioridade
    const o = (await post("/forecast/simulate", { automationId: camp, kind: "campaign", bonusCostPerPlayer: 4 })).body;
    assert.equal(o.offer.costSource, "informado");
    assert.ok(Math.abs(o.result.bonusCost.p50 - 4 * o.audience.treated) < 1);
  });

  test("autoexcluidos e risco de dano saem ANTES do calculo", async () => {
    const before1 = (await post("/forecast/simulate", { automationId: camp, kind: "campaign" })).body;
    assert.equal(before1.audience.excluded, 0);
    await q(`update players set self_excluded = true where id in (select id from players where brand_id = $1 and temperature = 'quente' order by id limit 300)`, [brandA()]);
    await q(`update players set rg_level = 2 where id in (select id from players where brand_id = $1 and temperature = 'quente' and not self_excluded order by id limit 200)`, [brandA()]);
    await q(`update players set rg_hold_until = now() + interval '3 days' where id in (select id from players where brand_id = $1 and temperature = 'morno' order by id limit 100)`, [brandA()]);
    const after1 = (await post("/forecast/simulate", { automationId: camp, kind: "campaign" })).body;
    assert.equal(after1.audience.excluded, 600);
    assert.equal(after1.audience.eligible, before1.audience.eligible - 600);
    assert.ok(after1.audience.treated < before1.audience.treated);
    const qb = new Map<string, any>(after1.audience.byTemperature.map((s: any) => [s.key, s]));
    const qa = new Map<string, any>(before1.audience.byTemperature.map((s: any) => [s.key, s]));
    assert.equal(qa.get("quente").eligible - qb.get("quente").eligible, 500);
    assert.equal(qa.get("morno").eligible - qb.get("morno").eligible, 100);
  });

  test("salvar congela o previsto (prometido) e o simulador exige acesso: agente sem profit.read leva 403", async () => {
    assert.equal((await post("/forecast/simulate", { automationId: camp, save: true }, agent)).status, 403);
    assert.equal((await post("/forecast/simulate", { brandId: brandA(), save: true })).status, 400, "salvar exige a automacao");
    const s = await post("/forecast/simulate", { automationId: camp, save: true });
    assert.equal(s.status, 200);
    assert.ok(s.body.snapshotId);
    const [row] = await q(`select net_p10::float8 p10, net_p50::float8 p50, net_p90::float8 p90, weak from forecast_snapshots where id = $1`, [s.body.snapshotId]);
    assert.ok(Math.abs(row.p50 - s.body.result.netIncremental.p50) < 0.01);
    assert.equal(row.weak, false);
    // outro tenant nao enxerga a automacao
    assert.equal((await post("/forecast/simulate", { automationId: camp }, ownerB)).status, 404);
  });

  test("prometido x entregue: compara o holdout medido (liquido de mensagens) com a faixa congelada", async () => {
    const [snap] = await q(`select net_p10::float8 p10, net_p50::float8 p50, net_p90::float8 p90, message_cost::float8 m from forecast_snapshots where automation_id = $1 order by created_at desc limit 1`, [camp]);
    const insertProof = (day: string, state: string, inc: number) => q(`
      insert into automation_proof (tenant_id, brand_id, automation_kind, automation_id, day, state, n_treated, n_control, diff, ci_low, ci_high, incremental_total, days_observed)
      values ($1, $2, 'campaign', $3, $4::date, $5, 1000, 100, $6 / 1000.0, $6 / 1000.0 - 0.1, $6 / 1000.0 + 0.1, $6, 14) on conflict (automation_id, day) do update set state = $5, incremental_total = $6`,
      [A(), brandA(), camp, day, state, inc]);
    const read = async () => (await get(`/forecast/delivered?automationId=${camp}`)).body.items[0];
    await insertProof(today, "aprendendo", snap.p50);
    assert.equal((await read()).status, "aprendendo");
    await insertProof(today, "provado_lucro", snap.p50 + snap.m);
    let it = await read();
    assert.equal(it.status, "dentro_da_faixa");
    assert.ok(Math.abs(it.gap) < 0.05, "entregue = incremental - mensagens; igual ao p50 prometido");
    assert.equal(it.snapshotId.length, 36);
    await insertProof(today, "provado_lucro", snap.p90 + 10_000);
    assert.equal((await read()).status, "acima");
    await insertProof(today, "prejuizo_provado", snap.p10 - 10_000);
    it = await read();
    assert.equal(it.status, "abaixo");
    assert.ok(it.delivered < 0);
    assert.equal((await get(`/forecast/delivered?automationId=${camp}`, ownerB)).body.items.length, 0, "RLS");
  });

  test("disparo congela o previsto sozinho quando nao ha simulacao previa", async () => {
    const c2 = await mkCampaign("Sem simulacao", { body: { "pt-BR": "oi" } });
    assert.equal((await q(`select count(*)::int n from forecast_snapshots where automation_id = $1`, [c2]))[0].n, 0);
    const { captureCampaignForecast } = await import("../src/forecast/forecast-core.js");
    const user = { id: "00000000-0000-0000-0000-000000000000", tenantId: A(), name: "s", email: "", role: "owner", permissions: ["profit.read"], locale: "pt-BR", brandIds: "all" } as any;
    await tx(async (t) => {
      const [c] = (await t.execute((await import("drizzle-orm")).sql`select * from campaigns where id = ${c2}`)).rows;
      await captureCampaignForecast(t, user, c);
      await captureCampaignForecast(t, user, c);
    });
    const [r] = await q(`select count(*)::int n, min(source) s from forecast_snapshots where automation_id = $1`, [c2]);
    assert.equal(r.n, 1, "uma so vez");
    assert.equal(r.s, "disparo");
  });
});

describe("simulador: sem historico (prior conservador, estimativa fraca)", () => {
  test("casa sem holdout: tudo prior, fraca, p10 negativo; ajuste do dono muda o prior", async () => {
    const bB = ctx.b.brands[0]!.id;
    await q(`insert into players (tenant_id, brand_id, external_id, temperature, country, deposit_count, total_deposited_base)
             select $1, $2, 'b-' || g, 'frio', 'PH', 3, 300 from generate_series(1, 60) g`, [B(), bB], B());
    const camp = (await q(`insert into campaigns (tenant_id, brand_id, name, status, filters, message, control_pct) values ($1, $2, 'B1', 'rascunho', '{}', '{"body":{"en":"hi"}}', 10) returning id`, [B(), bB], B()))[0].id;
    const r = (await post("/forecast/simulate", { automationId: camp }, ownerB)).body;
    assert.equal(r.weak, true);
    assert.equal(r.result.coveragePct, 0);
    assert.equal(r.result.segments[0].basis, "prior");
    assert.ok(r.result.netIncremental.p10 < 0 && r.result.netIncremental.p50 > 0 && r.result.netIncremental.p90 > r.result.netIncremental.p50);
    assert.ok(r.notes.some((n: string) => n.includes("estimativa fraca")));
    // dono endurece o prior (retorno 0%): p50 deixa de ser positivo
    assert.equal((await put("/money/settings", { priorReturnPct: 0 }, ownerB)).status, 200);
    const r0 = (await post("/forecast/simulate", { automationId: camp }, ownerB)).body;
    assert.ok(r0.result.netIncremental.p50 < 0);
    // canal pago sem estimativa: avisa e nao inventa custo
    const bm = (await post("/forecast/simulate", { automationId: camp, channel: "bm" }, ownerB)).body;
    assert.equal(bm.messages.missing, true);
    assert.equal(bm.messages.source, "sem_estimativa");
    const bm2 = (await post("/forecast/simulate", { automationId: camp, channel: "bm", messageCost: 25 }, ownerB)).body;
    assert.equal(bm2.messages.cost, 25);
    assert.ok(Math.abs(bm2.result.netIncremental.p50 - (r0.result.netIncremental.p50 - 25)) < 0.05);
  });
});

describe("Fila de dinheiro", () => {
  let jLoss = "";
  before(async () => {
    // regua com prejuizo provado (simulador) e piloto sem auto-pausa para a acao aparecer na fila
    jLoss = await mkJourney("Regua com prejuizo");
    await tx((t) => seedUpliftScenario(t, { tenantId: A(), brandId: brandA(), automationId: jLoss, kind: "journey", today, windowDays: 7, players: simulateUplift({ seed: 42, scale: 0.5 }), prefix: "ql" }));
    assert.equal((await put("/uplift/settings", { autoPause: false, minDays: 7, minPlayersArm: 100 })).status, 200);
    assert.equal((await post("/uplift/run")).status, 200);
  });

  test("ordenada por valor esperado x confianca, com faixa e destino da acao", async () => {
    const r = await get("/money-queue");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const items = r.body.items as any[];
    assert.ok(items.length >= 2, JSON.stringify(items.map((i) => i.kind)));
    for (let i = 1; i < items.length; i++) assert.ok(items[i - 1].score >= items[i].score, "ordem por score");
    for (const it of items) {
      assert.ok(it.value.low <= it.value.mid && it.value.mid <= it.value.high, `${it.kind} faixa`);
      assert.ok(it.value.mid > 0);
      assert.ok(Math.abs(it.score - it.value.mid * it.confidence) < 0.02);
      assert.ok(["execute", "open"].includes(it.mode));
    }
    const kinds = new Set(items.map((i) => i.kind));
    assert.ok(kinds.has("pausar_automacao_prejuizo"), [...kinds].join());
    const pause = items.find((i) => i.kind === "pausar_automacao_prejuizo" && i.args.automationId === jLoss);
    assert.equal(pause.confidence, CONFIDENCE.provadoHoldout);
    assert.equal(pause.basis, "holdout");
    assert.equal(pause.mode, "execute");
    // a prova pesa: acao provada por holdout vem antes de heuristica de valor parecido
    assert.ok(r.body.totalExpected.mid > 0);
  });

  test("1 clique: sem confirmar devolve 409 com o resumo; confirmando executa, registra no log e a acao some", async () => {
    const key = `pausar:${jLoss}`;
    assert.equal((await post(`/money-queue/actions/${encodeURIComponent(key)}/run`, { confirm: true }, agent)).status, 403);
    const no = await post(`/money-queue/actions/${encodeURIComponent(key)}/run`, {});
    assert.equal(no.status, 409);
    assert.equal(no.body.error.code, "confirmation_required");
    assert.equal(no.body.error.details.action.kind, "pausar_automacao_prejuizo");
    assert.equal((await q(`select status from journeys where id = $1`, [jLoss]))[0].status, "ativa", "nada executado sem confirmacao");
    assert.equal((await q(`select count(*)::int n from money_queue_log`))[0].n, 0);
    const ok = await post(`/money-queue/actions/${encodeURIComponent(key)}/run`, { confirm: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.mode, "executada");
    assert.equal((await q(`select status from journeys where id = $1`, [jLoss]))[0].status, "pausada");
    const [log] = await q(`select kind, mode, actor, expected_mid::float8 mid, confidence::float8 conf, summary from money_queue_log`);
    assert.equal(log.kind, "pausar_automacao_prejuizo");
    assert.equal(log.mode, "executada");
    assert.ok(log.mid > 0 && log.conf === 0.9);
    assert.equal((await q(`select count(*)::int n from audit_log where action = 'money_queue.run'`))[0].n, 1);
    const after = (await get("/money-queue")).body;
    assert.ok(!after.items.some((i: any) => i.key === key), "acao executada sai da fila");
    assert.ok(after.recent.some((r: any) => r.key === key && r.mode === "executada"));
    // acao que nao existe mais: 409 stale
    assert.equal((await post(`/money-queue/actions/${encodeURIComponent(key)}/run`, { confirm: true })).status, 409);
  });

  test("parar bonus desperdicado executa pela fila (regra reversivel) e acao 'abrir' devolve destino preenchido", async () => {
    const items = (await get("/money-queue")).body.items as any[];
    const waste = items.find((i) => i.kind === "parar_bonus_desperdicado");
    if (waste) {
      assert.equal(waste.mode, "execute");
      assert.equal(waste.basis, "holdout");
      const r = await post(`/money-queue/actions/${encodeURIComponent(waste.key)}/run`, { confirm: true });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.result.created, 1);
      assert.equal((await q(`select count(*)::int n from bonus_suppression_rules where active and source = 'detector'`))[0].n, 1);
    }
    // acao de abrir: usa as baleias (cria jogadores ouro esfriando)
    await q(`insert into players (tenant_id, brand_id, external_id, temperature, value_tier, risk_score, revenue_at_risk_base, deposit_count, total_deposited_base)
             select $1, $2, 'whale-' || g, 'frio', 'ouro', 80, 500, 10, 5000 from generate_series(1, 3) g`, [A(), brandA()]);
    const w = ((await get("/money-queue")).body.items as any[]).find((i) => i.kind === "contatar_baleia");
    assert.ok(w, "baleias esfriando viram acao");
    assert.equal(w.mode, "open");
    assert.equal(w.args.players, 3);
    assert.ok(Math.abs(w.value.mid - 1500 * 0.15) < 0.02, "valor em risco x % de recuperacao editavel");
    const o = await post(`/money-queue/actions/${encodeURIComponent(w.key)}/run`, { confirm: true });
    assert.equal(o.status, 200);
    assert.equal(o.body.mode, "aberta");
    assert.equal(o.body.open.route, "/queue");
    assert.equal((await q(`select count(*)::int n from money_queue_log where mode = 'aberta'`))[0].n, 1);
    // aberta nao some da fila ate ser resolvida, mas mostra quando foi aberta
    assert.ok(((await get("/money-queue")).body.items as any[]).find((i) => i.key === w.key)?.openedAt);
    // ajuste do dono: % de recuperacao da baleia muda o valor
    assert.equal((await put("/money/settings", { whaleRecoverPct: 30 })).status, 200);
    const w2 = ((await get("/money-queue")).body.items as any[]).find((i) => i.kind === "contatar_baleia");
    assert.ok(Math.abs(w2.value.mid - 1500 * 0.3) < 0.02);
  });

  test("'o CAIYUAN ja gerou X' x custo da licenca = 'se pagou N vezes' (campo ajustavel)", async () => {
    const id = "11111111-2222-3333-4444-555555555555";
    const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 15)).toISOString().slice(0, 10);
    const ins = (day: string, inc: number) => q(`insert into automation_proof (tenant_id, brand_id, automation_kind, automation_id, day, state, incremental_total) values ($1, $2, 'journey', $3, $4::date, 'provado_lucro', $5)`, [A(), brandA(), id, day, inc]);
    await ins(lastMonth, 400);
    await ins(today, 1000);
    assert.equal((await put("/money/settings", { licenseCostMonth: 200 })).status, 200);
    const s = (await get("/money-queue/summary")).body;
    assert.equal(s.generated, 600, "1000 acumulado - 400 de antes do mes (so provado por holdout)");
    assert.equal(s.licenseCostMonth, 200);
    assert.equal(s.paidTimes, 3);
    assert.equal((await put("/money/settings", { licenseCostMonth: null })).status, 200);
    assert.equal((await get("/money-queue/summary")).body.paidTimes, null);
    assert.equal((await put("/money/settings", { licenseCostMonth: 100 }, agent)).status, 403);
    assert.equal((await get("/money-queue/summary", ownerB)).body.generated, 0, "RLS: outro tenant nao soma");
  });
});
