/**
 * Motores 2 e 3 + rodadas gratis: holdout estavel, intervalo sequencial, piloto automatico, Thompson, supressao por segmento,
 * jogo responsavel, custo de rodadas gratis, acao de saida assinada (assinatura, retentativas, idempotencia) e RLS.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
// helpers primeiro: define as variaveis de ambiente (banco de teste) antes de qualquer modulo da API ler a configuracao
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { verifySignature } from "@crm/shared";
import {
  armStats, bandOf, classifySegment, decileCuts, effectiveControlPct, freeRoundsCost, inGlobalHoldout, inLocalControl, mulberry32, pickVariant,
  proofState, responsibleGameFilter, ruleMatches, sequentialCI, shouldAutoPause, stableBucket, thompsonAllocate, winsorizeArms, type ProofState,
} from "../src/uplift/stats.js";
import { backoffMinutes, buildSignedRequest, MAX_ATTEMPTS, type FreeRoundsPayload } from "../src/uplift/actions.service.js";
import { DEMO_SEGMENTS, seedUpliftScenario, simulateUplift } from "../src/uplift/uplift-sim.js";
import { DbService } from "../src/db/db.service.js";

// ------------------------------------------------------------------ matematica pura
describe("holdout estavel por hash", () => {
  test("mesmo jogador cai sempre no mesmo balde; subir o % so adiciona (monotonico)", () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `p-${i}`);
    assert.deepEqual(ids.map((i) => stableBucket("holdout:t1", i)), ids.map((i) => stableBucket("holdout:t1", i)));
    const at5 = new Set(ids.filter((i) => inGlobalHoldout("t1", i, 5)));
    const at10 = new Set(ids.filter((i) => inGlobalHoldout("t1", i, 10)));
    for (const i of at5) assert.ok(at10.has(i), "quem estava no controle continua nele");
    assert.ok(at10.size > at5.size);
  });
  test("proporcao proxima do % pedido (5%) e independente entre global e local", () => {
    const ids = Array.from({ length: 40_000 }, (_, i) => `player-${i}`);
    const g = ids.filter((i) => inGlobalHoldout("tenant-x", i, 5)).length / ids.length;
    assert.ok(Math.abs(g - 0.05) < 0.005, `global ${g}`);
    const l1 = ids.filter((i) => inLocalControl("auto-1", i, 10)), l2 = new Set(ids.filter((i) => inLocalControl("auto-2", i, 10)));
    assert.ok(Math.abs(l1.length / ids.length - 0.1) < 0.008);
    const overlap = l1.filter((i) => l2.has(i)).length / l1.length;
    assert.ok(overlap < 0.14, `controle local deveria ser independente entre automacoes (sobreposicao ${overlap})`);
  });
  test("controle local nunca fica abaixo do minimo (padrao 10%, minimo 2%)", () => {
    assert.equal(effectiveControlPct(null, 10, 2), 10);
    assert.equal(effectiveControlPct(0, 10, 2), 2);
    assert.equal(effectiveControlPct(1, 10, 2), 2);
    assert.equal(effectiveControlPct(15, 10, 2), 15);
  });
});

describe("intervalo sequencial (mSPRT) e winsorizacao", () => {
  const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  /** Cauda pesada: 2% com 10x de variacao. */
  const draw = (r: () => number, mean: number) => mean + gauss(r) * (r() < 0.02 ? 10 : 1);

  test("efeito ZERO: falso positivo controlado mesmo olhando 20 vezes (nominal 5%)", () => {
    const r = mulberry32(12345);
    const sims = 400;
    let fp = 0;
    for (let s = 0; s < sims; s++) {
      const t: number[] = [], c: number[] = [];
      let hit = false;
      for (let look = 1; look <= 20 && !hit; look++) {
        for (let k = 0; k < 50; k++) { t.push(draw(r, 0)); c.push(draw(r, 0)); }
        const w = winsorizeArms(t, c, 1);
        const ci = sequentialCI(armStats(w.t), armStats(w.c), { alpha: 0.05, nRef: 100 });
        if (ci && (ci.lower > 0 || ci.upper < 0)) hit = true;
      }
      if (hit) fp++;
    }
    assert.ok(fp / sims <= 0.07, `falso positivo ${fp}/${sims}`);
  });

  test("com efeito real (0,5 desvio) o intervalo exclui zero; o intervalo e mais largo que o de uma olhada so", () => {
    const r = mulberry32(777);
    const t = Array.from({ length: 600 }, () => draw(r, 0.5)), c = Array.from({ length: 600 }, () => draw(r, 0));
    const w = winsorizeArms(t, c, 1);
    const ci = sequentialCI(armStats(w.t), armStats(w.c), { alpha: 0.05, nRef: 100 })!;
    assert.ok(ci.lower > 0, `lower ${ci.lower}`);
    assert.ok(ci.upper - ci.lower > 2 * 1.96 * ci.se, "sequencial e mais conservador que o IC fixo");
  });

  test("winsorizacao corta as caudas (VIP) nos dois bracos juntos", () => {
    const t = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100000], c = [1, 2, 3, 4, 5, 6, 7, 8, 9, -100000];
    const w = winsorizeArms(t, c, 10);
    assert.ok(Math.max(...w.t) < 1000 && Math.min(...w.c) > -1000);
    assert.deepEqual(winsorizeArms(t, c, 0).t, t);
  });

  test("estados: aprendendo ate os minimos; depois provado / sem prova / prejuizo", () => {
    const mk = (lower: number, upper: number, n = 500) => ({ diff: (lower + upper) / 2, se: 1, lower, upper, nT: n, nC: n });
    const mins = { minDays: 7, minPlayersPerArm: 100 };
    assert.equal(proofState(null, 30, mins), "aprendendo");
    assert.equal(proofState(mk(1, 5), 3, mins), "aprendendo", "poucos dias");
    assert.equal(proofState(mk(1, 5, 50), 30, mins), "aprendendo", "poucos jogadores");
    assert.equal(proofState(mk(1, 5), 30, mins), "provado_lucro");
    assert.equal(proofState(mk(-1, 5), 30, mins), "sem_prova");
    assert.equal(proofState(mk(-5, -1), 30, mins), "prejuizo_provado");
  });

  test("auto-pausa so com prejuizo provado, ligada e sem soneca", () => {
    const today = "2026-11-24";
    assert.equal(shouldAutoPause("prejuizo_provado", true, null, today), true);
    for (const s of ["aprendendo", "sem_prova", "provado_lucro"] as ProofState[]) assert.equal(shouldAutoPause(s, true, null, today), false);
    assert.equal(shouldAutoPause("prejuizo_provado", false, null, today), false, "auto-pausa desligada");
    assert.equal(shouldAutoPause("prejuizo_provado", true, "2026-12-01", today), false, "soneca depois de desfazer");
    assert.equal(shouldAutoPause("prejuizo_provado", true, "2026-11-01", today), true);
  });
});

describe("Thompson sampling com exploracao minima e teto", () => {
  const V = (id: string, n: number, mean: number, capPct?: number) => ({ id, n, mean, variance: 400, capPct });
  test("a melhor variante recebe mais, mas todas ficam acima do piso de exploracao e abaixo do teto", () => {
    const w = thompsonAllocate([V("a", 2000, 12), V("b", 2000, 2), V("c", 2000, -4)], { explorationPct: 5, defaultCapPct: 70, seed: "k1" });
    const sum = [...w.values()].reduce((s, x) => s + x, 0);
    assert.ok(Math.abs(sum - 1) < 1e-9);
    assert.ok(w.get("a")! > w.get("b")! && w.get("b")! >= w.get("c")!);
    for (const x of w.values()) assert.ok(x >= 0.05 / 3 - 1e-9, `piso violado: ${x}`);
    assert.ok(w.get("a")! <= 0.7 + 1e-9, `teto violado: ${w.get("a")}`);
    assert.ok(Math.abs(w.get("a")! - 0.7) < 1e-6, "a melhor bate no teto");
  });
  test("exploracao ajustavel e teto por variante; deterministico para a mesma semente", () => {
    const a = thompsonAllocate([V("a", 3000, 50), V("b", 3000, 0, 40)], { explorationPct: 20, defaultCapPct: 90, seed: "s" });
    const b = thompsonAllocate([V("a", 3000, 50), V("b", 3000, 0, 40)], { explorationPct: 20, defaultCapPct: 90, seed: "s" });
    assert.deepEqual([...a], [...b]);
    assert.ok(a.get("b")! >= 0.1 - 1e-9, "piso 20%/2");
    assert.ok(a.get("a")! <= 0.9 + 1e-9);
  });
  test("sem dados todas ficam equilibradas; escolha por hash e estavel e respeita os pesos", () => {
    const w = thompsonAllocate([V("a", 0, 0), V("b", 0, 0)], { explorationPct: 5, defaultCapPct: 70, seed: "z" });
    assert.ok(Math.abs(w.get("a")! - 0.5) < 0.2);
    const weights = [{ id: "a", weight: 0.8 }, { id: "b", weight: 0.2 }];
    const picks = Array.from({ length: 10_000 }, (_, i) => pickVariant(weights, "camp", `p${i}`));
    const share = picks.filter((x) => x === "a").length / picks.length;
    assert.ok(Math.abs(share - 0.8) < 0.02, `${share}`);
    assert.equal(pickVariant(weights, "camp", "p1"), pickVariant(weights, "camp", "p1"));
  });
});

describe("segmentos, supressao e jogo responsavel", () => {
  const ci = (lo: number, hi: number) => ({ diff: (lo + hi) / 2, se: 1, lower: lo, upper: hi, nT: 500, nC: 500 });
  test("classificacao: persuadivel, compraria igual, nao responde, reage mal e sem dados (amostra minima)", () => {
    const base = { nT: 500, nC: 500 };
    assert.equal(classifySegment({ ...base, net: ci(2, 9), gross: ci(10, 20), controlGrossMean: 5 }, 100), "persuadivel");
    assert.equal(classifySegment({ ...base, net: ci(-9, -2), gross: ci(-3, 4), controlGrossMean: 25 }, 100), "compraria_igual");
    assert.equal(classifySegment({ ...base, net: ci(-9, -2), gross: ci(-3, 4), controlGrossMean: 0 }, 100), "nao_responde");
    assert.equal(classifySegment({ ...base, net: ci(-30, -20), gross: ci(-20, -5), controlGrossMean: 10 }, 100), "reage_mal");
    assert.equal(classifySegment({ ...base, net: ci(-3, 5), gross: ci(-2, 6), controlGrossMean: 10 }, 100), "sem_dados", "inconclusivo");
    assert.equal(classifySegment({ nT: 40, nC: 500, net: ci(2, 9), gross: ci(10, 20), controlGrossMean: 5 }, 100), "sem_dados", "amostra minima");
  });
  test("faixas de valor por decis e regra de supressao por segmento (editavel: inativa nao vale)", () => {
    const cuts = decileCuts(Array.from({ length: 100 }, (_, i) => i));
    assert.equal(bandOf(5, cuts), "baixo");
    assert.equal(bandOf(50, cuts), "medio");
    assert.equal(bandOf(95, cuts), "alto");
    const seg = { brandId: "b1", temperature: "quente", valueBand: "medio", country: "BR" };
    const rule = { active: true, temperature: "quente", valueBand: "medio", country: null, brandId: null };
    assert.equal(ruleMatches(rule, seg), true);
    assert.equal(ruleMatches({ ...rule, active: false }, seg), false);
    assert.equal(ruleMatches({ ...rule, valueBand: "alto" }, seg), false);
    assert.equal(ruleMatches({ ...rule, country: "br" }, seg), true);
    assert.equal(ruleMatches({ ...rule, brandId: "outra" }, seg), false);
  });
  test("jogo responsavel: autoexcluido, risco de dano, gatilho de perda e teto de bonus bloqueiam sempre", () => {
    assert.equal(responsibleGameFilter({ self_excluded: true }), "autoexcluido");
    assert.equal(responsibleGameFilter({ rg_level: 2 }), "risco_de_dano");
    assert.equal(responsibleGameFilter({ rg_level: "3" }), "risco_de_dano");
    assert.equal(responsibleGameFilter({}, { lossTrigger: true }), "gatilho_de_perda");
    assert.equal(responsibleGameFilter({}, { recentLoss: 500, lossBlockAmount: 300 }), "gatilho_de_perda");
    assert.equal(responsibleGameFilter({}, { recentLoss: 100, lossBlockAmount: 300 }), null);
    assert.equal(responsibleGameFilter({}, { bonus30d: 90, offerValue: 20, bonusCap30d: 100 }), "teto_de_bonus");
    assert.equal(responsibleGameFilter({}, { bonus30d: 50, offerValue: 20, bonusCap30d: 100 }), null);
    assert.equal(responsibleGameFilter({ rg_level: 1 }), null);
  });
});

describe("rodadas gratis: custo esperado", () => {
  test("custo = rodadas x valor x RTP + rodadas x valor x taxa do provedor", () => {
    // 100 rodadas x 0,50 = 50 apostados; RTP 96% => 48,00 de premio esperado; taxa 5% => 2,50
    const third = freeRoundsCost({ rounds: 100, valuePerRound: "0.5", rtpPct: "96", providerFeePct: "5" });
    assert.deepEqual(third, { stake: "50.00", expectedPayout: "48.00", providerFee: "2.50", total: "50.50" });
    const creator = freeRoundsCost({ rounds: 100, valuePerRound: "0.5", rtpPct: "96", providerFeePct: "0" });
    assert.equal(creator.total, "48.00");
    assert.equal((Number(third.total) - Number(creator.total)).toFixed(2), "2.50");
    assert.equal(freeRoundsCost({ rounds: 3, valuePerRound: "0.10", rtpPct: "99.9", providerFeePct: "0" }).total, "0.30");
  });
});

describe("acao de saida assinada", () => {
  const payload: FreeRoundsPayload = {
    action: "conceder_rodadas_gratis", action_id: "a1", idempotency_key: "frs:b:p:m", occurred_at: "2026-11-24T10:00:00.000Z", brand_id: "br",
    player: { external_id: "P1" }, free_rounds: { game_id: "cy-koi", provider: "caiyuan-originals", rounds: 20, value_per_round: "0.5", currency: "BRL", bonus_id: "b", bonus_name: "20 rodadas", expires_at: null },
  };
  test("HMAC-SHA256 igual ao contrato de eventos: verifica com o segredo, falha com outro segredo ou corpo adulterado", () => {
    const ts = Math.floor(Date.now() / 1000);
    const r = buildSignedRequest("whsec_x", payload, ts);
    assert.deepEqual(verifySignature("whsec_x", r.headers["x-timestamp"], r.headers["x-signature"], r.raw), { ok: true });
    assert.equal(verifySignature("outro", r.headers["x-timestamp"], r.headers["x-signature"], r.raw).ok, false);
    assert.equal(verifySignature("whsec_x", r.headers["x-timestamp"], r.headers["x-signature"], r.raw + " ").ok, false);
    assert.equal(r.headers["x-idempotency-key"], "frs:b:p:m");
  });
  test("backoff exponencial com teto e numero maximo de tentativas", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(backoffMinutes), [1, 2, 4, 8, 16, 32, 64]);
    assert.equal(backoffMinutes(20), 360);
    assert.equal(MAX_ATTEMPTS, 8);
  });
});

// ------------------------------------------------------------------ banco: API, RLS, piloto automatico
let ctx: TestCtx, owner: string, ownerB: string, agent: string;
let hook: Server | null = null;
const A = () => ctx.a.tenantId;
const q = (sqlText: string, params: unknown[] = [], t = A()) => ownerQuery(t, sqlText, params);
const today = new Date().toISOString().slice(0, 10);
const put = (p: string, body: unknown, c = owner) => api(ctx.url, c, p, { method: "PUT", body: JSON.stringify(body) });
const post = (p: string, body: unknown = {}, c = owner) => api(ctx.url, c, p, { method: "POST", body: JSON.stringify(body) });
const run = async () => assert.equal((await post("/uplift/run")).status, 200);
const mkJourney = async (name: string, status = "ativa") => (await q(`insert into journeys (tenant_id, brand_id, name, status, trigger_type) values ($1, $2, $3, $4, 'temperatura') returning id`, [A(), ctx.a.brands[0]!.id, name, status]))[0].id as string;
const tx = <T>(fn: (t: any) => Promise<T>, tenant = A()): Promise<T> => ctx.app.get(DbService).withTenant(tenant, fn);

before(async () => {
  ctx = await setup({ keepControlMin: true });
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const ag = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, ag.email, ag.password);
  const ob = ctx.b.users.find((u) => u.role === "owner")!;
  ownerB = await login(ctx.url, ob.email, ob.password);
});
after(async () => {
  hook?.close();
  await ctx?.close();
});

describe("configuracao do dono", () => {
  test("padroes: controle global 5%, controle local 10% (minimo 2%), auto-pausa ligada, exploracao 5%", async () => {
    const r = await api(ctx.url, owner, "/uplift/settings");
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.globalHoldoutPct, r.body.defaultControlPct, r.body.minControlPct, r.body.autoPause, r.body.explorationPct], [5, 10, 2, true, 5]);
  });
  test("limites: holdout global 0-20%, controle >= minimo; agente nao altera; mudancas vao para a auditoria", async () => {
    assert.equal((await put("/uplift/settings", { globalHoldoutPct: 25 })).status, 400);
    assert.equal((await put("/uplift/settings", { globalHoldoutPct: -1 })).status, 400);
    assert.equal((await put("/uplift/settings", { defaultControlPct: 1 })).status, 400);
    assert.equal((await put("/uplift/settings", { minControlPct: 20 })).status, 400, "padrao 10 < minimo 20");
    assert.equal((await put("/uplift/settings", { globalHoldoutPct: 7 }, agent)).status, 403);
    const ok = await put("/uplift/settings", { globalHoldoutPct: 5, windowDays: 7, minDays: 7, minPlayersArm: 100, segMinPlayers: 100, monthlyBudget: null });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const [a] = await q(`select count(*)::int n from audit_log where action = 'uplift.settings'`);
    assert.ok(a.n >= 1);
  });
});

describe("RLS", () => {
  test("outro tenant nao ve configuracao, bracos, prova, log nem acoes; sem tenant (crm_app) nao ve nada", async () => {
    const j = await mkJourney("RLS");
    const brand = ctx.a.brands[0]!;
    const [pl] = await q(`insert into players (tenant_id, brand_id, external_id) values ($1, $2, 'rls-1') returning id`, [A(), brand.id]);
    await q(`insert into automation_assignments (tenant_id, brand_id, automation_kind, automation_id, player_id, grp, assigned_on) values ($1, $2, 'journey', $3, $4, 'controle', current_date)`, [A(), brand.id, j, pl.id]);
    await q(`insert into autopilot_log (tenant_id, kind, actor, summary) values ($1, 'configuracao', 'x', 'segredo do A')`, [A()]);
    assert.equal((await q(`select count(*)::int n from automation_assignments`, [], ctx.b.tenantId))[0].n, 0);
    assert.equal((await q(`select count(*)::int n from autopilot_log`, [], ctx.b.tenantId))[0].n, 0);
    const logB = await api(ctx.url, ownerB, "/uplift/log");
    assert.equal(logB.status, 200);
    assert.equal(logB.body.some((l: any) => l.summary === "segredo do A"), false);
    const proofB = await api(ctx.url, ownerB, "/uplift/proof");
    assert.equal(proofB.body.items.length, 0);
    const { default: pg } = await import("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const t of ["automation_assignments", "uplift_settings", "autopilot_log", "bonus_suppression_rules", "outbound_actions", "action_endpoints", "automation_proof", "offer_variants"]) {
        assert.equal((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, 0, `${t} sem tenant deve ser vazio`);
      }
    } finally { await c.end(); }
    const other = await api(ctx.url, ownerB, `/uplift/automations/${j}/controls`, { method: "PUT", body: JSON.stringify({ controlPct: 5 }) });
    assert.equal(other.status, 404);
  });
});

describe("prova de lucro, piloto automatico e bonus desperdicado (simulador)", () => {
  let j1 = "", j2 = "";
  before(async () => {
    j1 = await mkJourney("Reativacao A");
    j2 = await mkJourney("Reativacao B");
    const brand = ctx.a.brands[0]!;
    for (const [j, seed, prefix] of [[j1, 42, "sa"], [j2, 43, "sb"]] as const) {
      await tx((t) => seedUpliftScenario(t, { tenantId: A(), brandId: brand.id, automationId: j, kind: "journey", today, windowDays: 7, players: simulateUplift({ seed, scale: 0.5 }), prefix }));
    }
  });

  test("minimos nao atingidos: aprendendo e NAO pausa, mesmo com prejuizo evidente", async () => {
    assert.equal((await put("/uplift/settings", { minPlayersArm: 100_000 })).status, 200);
    await run();
    const p = await api(ctx.url, owner, "/uplift/proof");
    for (const id of [j1, j2]) {
      const it = p.body.items.find((x: any) => x.automationId === id);
      assert.equal(it.state, "aprendendo");
      assert.equal(it.status, "ativa");
    }
    assert.equal((await put("/uplift/settings", { minPlayersArm: 100_000, minDays: 1 })).status, 200);
    assert.equal((await put("/uplift/settings", { minPlayersArm: 100, minDays: 400 })).status, 400, "minimo de dias fora do limite");
    assert.equal((await put("/uplift/settings", { minPlayersArm: 100, minDays: 365 })).status, 200);
    await run();
    assert.equal((await api(ctx.url, owner, "/uplift/proof")).body.items.find((x: any) => x.automationId === j1).state, "aprendendo", "poucos dias");
    assert.equal((await q(`select status from journeys where id = $1`, [j1]))[0].status, "ativa");
  });

  test("prejuizo provado com minimos: pausa sozinho a regua, avisa o dono (alerta) e grava log com desfazer", async () => {
    assert.equal((await put("/uplift/settings", { minPlayersArm: 100, minDays: 7 })).status, 200);
    // a regua B tem auto-pausa desligada so para ela
    assert.equal((await put(`/uplift/automations/${j2}/controls`, { autoPause: false, controlPct: 10 })).status, 200);
    await run();
    const p = await api(ctx.url, owner, "/uplift/proof");
    const a = p.body.items.find((x: any) => x.automationId === j1), b = p.body.items.find((x: any) => x.automationId === j2);
    assert.equal(a.state, "prejuizo_provado", JSON.stringify(a));
    assert.ok(a.ciHigh < 0 && a.diff < 0);
    assert.ok(a.nTreated >= 100 && a.nControl >= 100);
    assert.equal(a.pausedByAutopilot, true);
    assert.equal(a.status, "pausada");
    assert.equal(b.state, "prejuizo_provado");
    assert.equal(b.status, "ativa", "auto-pausa desligada nesta regua");
    // T29: margem incremental = lucro incremental − chargebacks incrementais − canal pago; intervalo deslocado pelos custos; custos faltantes listados
    assert.equal(a.margin.windowDays > 0, true);
    assert.equal(a.margin.incrementalProfit, a.incrementalTotal);
    assert.ok(Math.abs(a.margin.margin - (a.margin.incrementalProfit - a.margin.chargebacks - a.margin.channelCost)) < 1e-6, JSON.stringify(a.margin));
    assert.ok(a.margin.low <= a.margin.margin + 1e-6 && a.margin.margin <= a.margin.high + 1e-6 || a.margin.low === null, JSON.stringify(a.margin));
    assert.ok(Array.isArray(a.margin.missing));
    const [cbPlayer] = await q(`select a.player_id, a.brand_id, a.assigned_on from automation_assignments a where a.automation_id = $1 and a.grp = 'tratado' limit 1`, [j1]);
    await q(`insert into transactions (tenant_id, brand_id, player_id, transaction_id, kind, status, state_rank, amount, currency, amount_base, occurred_at, first_seen_at)
      select p.tenant_id, p.brand_id, p.id, 'cb-t29', 'chargeback', 'registrado', 1, 500, 'USD', 500, $2::date + interval '1 day', now()
      from players p where p.id = $1`, [cbPlayer.player_id, cbPlayer.assigned_on]);
    const a2 = (await api(ctx.url, owner, "/uplift/proof")).body.items.find((x: any) => x.automationId === j1);
    assert.ok(a2.margin.chargebacks > a.margin.chargebacks, "chargeback de um tratado aumenta o custo incremental");
    assert.ok(a2.margin.margin < a.margin.margin);
    assert.equal((await q(`select status from journeys where id = $1`, [j1]))[0].status, "pausada");
    const [al] = await q(`select details from money_alerts where kind = 'auto_pausa'`);
    assert.ok(al, "notificacao no painel (money_alerts)");
    assert.equal(al.details.name, "Reativacao A");
    const log = (await api(ctx.url, owner, "/uplift/log")).body.find((l: any) => l.kind === "auto_pausa");
    assert.equal(log.actor, "autopilot");
    assert.equal(log.undoable, true);
  });

  test("desfazer: reativa a regua e o piloto nao pausa de novo logo em seguida (soneca)", async () => {
    const log = (await api(ctx.url, owner, "/uplift/log")).body.find((l: any) => l.kind === "auto_pausa" && l.undoable);
    assert.equal((await post(`/uplift/log/${log.id}/undo`, {}, agent)).status, 403);
    assert.equal((await post(`/uplift/log/${log.id}/undo`)).status, 200);
    assert.equal((await post(`/uplift/log/${log.id}/undo`)).status, 409, "so desfaz uma vez");
    assert.equal((await q(`select status from journeys where id = $1`, [j1]))[0].status, "ativa");
    await run();
    assert.equal((await q(`select status from journeys where id = $1`, [j1]))[0].status, "ativa", "soneca apos desfazer");
  });

  test("Bonus desperdicado: classifica os segmentos do simulador, soma o dinheiro e respeita a amostra minima", async () => {
    const r = await api(ctx.url, owner, "/uplift/waste");
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    const by = (k: string) => r.body.items.find((i: any) => i.key.endsWith(`|${k}`));
    const brand = ctx.a.brands[0]!.id;
    const seg = (t: string, b: string, c: string) => r.body.items.find((i: any) => i.key === `${brand}|${t}|${b}|${c}`);
    assert.equal(seg("quente", "alto", "BR")?.klass, "persuadivel", JSON.stringify(r.body.items.map((i: any) => [i.key, i.klass, i.nTreated, i.nControl])));
    assert.equal(seg("quente", "medio", "BR")?.klass, "compraria_igual");
    assert.equal(seg("morno", "baixo", "BR")?.klass, "nao_responde");
    assert.equal(seg("frio", "medio", "PH")?.klass, "reage_mal");
    assert.equal(seg("novo", "baixo", "PH")?.klass, "sem_dados");
    assert.ok(by("BR"));
    const waste = seg("quente", "medio", "BR");
    assert.ok(Number(waste.wasted) > 0);
    assert.equal(r.body.totals.wastedBuyAnyway, waste.wasted, "o desperdicio em dinheiro = custo de bonus dos que comprariam igual");
    assert.ok(Number(seg("quente", "alto", "BR").incrementalLow) > 0);
    // o jogo responsavel vem antes do modelo: ninguem sem atribuicao entra no relatorio
    assert.ok(r.body.items.every((i: any) => i.nTreated + i.nControl > 0));
  });

  test("'parar bonus para estes segmentos': cria regras reversiveis; so os nao persuadiveis provados; desfazer reverte", async () => {
    const s = await post("/uplift/waste/suppress", {});
    assert.equal(s.status, 200);
    assert.equal(s.body.created, 3, "compraria igual + nao responde + reage mal");
    const rules = (await api(ctx.url, owner, "/uplift/rules")).body;
    assert.equal(rules.filter((x: any) => x.active).length, 3);
    assert.ok(rules.every((x: any) => x.source === "detector"));
    const after = await api(ctx.url, owner, "/uplift/waste");
    assert.equal(after.body.items.filter((i: any) => i.alreadySuppressed).length, 3);
    assert.equal((await post("/uplift/waste/suppress", {})).body.created, 0, "idempotente");

    // enforcement: jogador do segmento "quente x medio x BR" nao recebe bonus; persuadivel continua
    await run(); // atualiza os cortes dos decis
    const brand = ctx.a.brands[0]!.id;
    const [bn] = await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value) values ($1, $2, 'B', 'deposito', '100%') returning id`, [A(), brand]);
    const { decideOffer } = await import("../src/uplift/holdout.js");
    const one = async (temp: string, country: string, band: string, jid: string) => {
      const [p] = await q(`select pl.* from players pl join automation_assignments a on a.player_id = pl.id where a.automation_id = $1 and a.temperature = $2 and a.country = $3 and pl.external_id like 'sa-%' and a.grp = 'controle'
        and (select sum(net_profit) from player_profit_daily where player_id = pl.id) ${band === "medio" ? "between 0 and 200" : "> 300"} limit 1`, [j1, temp, country]);
      assert.ok(p, `jogador ${temp}/${country}/${band}`);
      return tx((t) => decideOffer(t, p, { tenantId: A(), brandId: brand, sourceType: "journey", sourceId: jid, bonusId: bn.id }, new Date()));
    };
    assert.equal(await one("quente", "BR", "medio", j2), "supressao_segmento");
    assert.notEqual(await one("quente", "BR", "alto", j2), "supressao_segmento");

    // desfazer: regras desativadas e dinheiro volta a poder ser ofertado
    const log = (await api(ctx.url, owner, "/uplift/log")).body.find((l: any) => l.kind === "supressao" && l.undoable);
    assert.equal((await post(`/uplift/log/${log.id}/undo`)).status, 200);
    assert.equal((await api(ctx.url, owner, "/uplift/rules")).body.filter((x: any) => x.active).length, 0);
    assert.notEqual(await one("quente", "BR", "medio", j2), "supressao_segmento");
    // regra manual editavel: cria, desativa
    const m = await post("/uplift/rules", { temperature: "quente", valueBand: "medio" });
    assert.ok([200, 201].includes(m.status), JSON.stringify(m.body));
    assert.equal((await api(ctx.url, owner, `/uplift/rules/${m.body.id}`, { method: "PATCH", body: JSON.stringify({ active: false }) })).body.active, false);
  });
});

describe("decisao por oferta: jogo responsavel primeiro, holdout global e controle local", () => {
  let jA = "", jB = "", bonus = "";
  const brandId = () => ctx.a.brands[0]!.id;
  before(async () => {
    jA = await mkJourney("Holdout A");
    jB = await mkJourney("Holdout B");
    [{ id: bonus }] = await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value) values ($1, $2, 'H', 'deposito', '50%') returning id`, [A(), brandId()]);
    await q(`insert into players (tenant_id, brand_id, external_id, temperature, country) select $1, $2, 'ho-' || g, 'quente', 'BR' from generate_series(1, 1200) g`, [A(), brandId()]);
    await q(`update players set self_excluded = true where external_id = 'ho-1'`);
    await q(`update players set rg_level = 2 where external_id = 'ho-2'`);
  });
  const decide = async (jid: string, ext: string) => {
    const [p] = await q(`select * from players where external_id = $1`, [ext]);
    const { decideOffer } = await import("../src/uplift/holdout.js");
    return tx((t) => decideOffer(t, p, { tenantId: A(), brandId: brandId(), sourceType: "journey", sourceId: jid, bonusId: bonus }, new Date()));
  };
  test("jogo responsavel bloqueia antes de qualquer braco: nao grava atribuicao", async () => {
    assert.equal(await decide(jA, "ho-1"), "jogo_responsavel");
    assert.equal(await decide(jA, "ho-2"), "jogo_responsavel");
    assert.equal((await q(`select count(*)::int n from automation_assignments where automation_id = $1 and player_id in (select id from players where external_id in ('ho-1','ho-2'))`, [jA]))[0].n, 0);
    // teto de bonus por jogador (30 dias): configuravel pelo dono
    await put("/uplift/settings", { bonusCap30d: 10 });
    const [p3] = await q(`select id from players where external_id = 'ho-3'`);
    await q(`insert into bonus_grants (tenant_id, brand_id, player_id, bonus_grant_id, status, amount_base, granted_at) values ($1, $2, $3, 'g1', 'concedido', 50, now())`, [A(), brandId(), p3.id]);
    assert.equal(await decide(jA, "ho-3"), "jogo_responsavel");
    await put("/uplift/settings", { bonusCap30d: null });
  });
  test("controle global 5% fixo por jogador (igual em TODAS as automacoes); local 10% por automacao; resto tratado", async () => {
    const res: Record<string, string | null> = {}, resB: Record<string, string | null> = {};
    for (let i = 4; i <= 603; i++) { res[`ho-${i}`] = await decide(jA, `ho-${i}`); resB[`ho-${i}`] = await decide(jB, `ho-${i}`); }
    const ids = Object.keys(res);
    const g = ids.filter((i) => res[i] === "holdout_global"), gB = ids.filter((i) => resB[i] === "holdout_global");
    assert.deepEqual(g, gB, "o controle global e o mesmo em todas as automacoes");
    assert.ok(g.length / ids.length > 0.02 && g.length / ids.length < 0.09, `global ${g.length}/600`);
    const l = ids.filter((i) => res[i] === "controle_automacao");
    assert.ok(l.length / ids.length > 0.05 && l.length / ids.length < 0.16, `local ${l.length}`);
    assert.ok(ids.some((i) => res[i] === null), "tratados");
    assert.notDeepEqual(l, ids.filter((i) => resB[i] === "controle_automacao"), "controle local e por automacao");
    // estavel: decidir de novo nao muda; e nenhum do holdout global recebe bonus
    for (const i of ids.slice(0, 40)) assert.equal(await decide(jA, i), res[i]);
    const [{ n }] = await q(`select count(*)::int n from automation_assignments where automation_id = $1 and grp = 'holdout_global'`, [jA]);
    assert.equal(n, g.length);
  });
  test("global 0% desliga o holdout global; orcamento esgotado suspende ofertas; auto-pausa suprime a automacao", async () => {
    await put("/uplift/settings", { globalHoldoutPct: 0 });
    const r = [] as (string | null)[];
    for (let i = 700; i < 800; i++) r.push(await decide(jA, `ho-${i}`));
    assert.equal(r.includes("holdout_global"), false);
    await put("/uplift/settings", { globalHoldoutPct: 5, monthlyBudget: 0 });
    await run();
    assert.equal(await decide(jA, "ho-900"), "orcamento_esgotado");
    await put("/uplift/settings", { monthlyBudget: null });
    await run();
    assert.notEqual(await decide(jA, "ho-901"), "orcamento_esgotado");
    await q(`insert into automation_controls (tenant_id, automation_id, automation_kind, paused_by_autopilot) values ($1, $2, 'journey', true) on conflict (automation_id) do update set paused_by_autopilot = true`, [A(), jB]);
    assert.equal(await decide(jB, "ho-902"), "automacao_pausada");
  });
  test("controle minimo de 2%: ajuste por automacao abaixo do minimo e recusado", async () => {
    assert.equal((await put(`/uplift/automations/${jA}/controls`, { controlPct: 1 })).status, 400);
    assert.equal((await put(`/uplift/automations/${jA}/controls`, { controlPct: 2 })).status, 200);
  });
});

describe("variantes de oferta (Thompson) com log e desfazer", () => {
  test("realocacao diaria: melhor variante cresce, piso de exploracao e teto respeitados, desfazer restaura", async () => {
    const brand = ctx.a.brands[0]!.id;
    const [c] = await q(`insert into campaigns (tenant_id, brand_id, name, status, message) values ($1, $2, 'Camp', 'concluida', '{}') returning id`, [A(), brand]);
    const bn: string[] = [];
    for (const n of ["V1", "V2"]) bn.push((await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value) values ($1, $2, $3, 'deposito', 'x') returning id`, [A(), brand, n]))[0].id);
    const v = await put(`/uplift/variants/${c.id}`, { variants: bn.map((b) => ({ bonusId: b })) });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.deepEqual(v.body.map((x: any) => x.weight), [0.5, 0.5]);
    const mk = (seed: number, effect: number, prefix: string) => simulateUplift({ seed, scale: 0.15, controlPct: 0, holdoutPct: 0, segments: [{ ...DEMO_SEGMENTS[0]!, effect }] });
    for (const [i, effect] of [[0, 60], [1, -20]] as const) {
      await tx((t) => seedUpliftScenario(t, { tenantId: A(), brandId: brand, automationId: c.id, kind: "campaign", today, windowDays: 7, players: mk(100 + i, effect, `v${i}`), prefix: `var${i}` }));
      const vid = v.body[i].id;
      await q(`update automation_assignments set variant_id = $1 where automation_id = $2 and player_id in (select id from players where external_id like $3)`, [vid, c.id, `var${i}-%`]);
    }
    const r = await post(`/uplift/variants/${c.id}/reallocate`);
    assert.equal(r.status, 200);
    const [w1, w2] = r.body.map((x: any) => x.weight) as number[];
    assert.ok(Math.abs(w1! + w2! - 1) < 1e-6);
    assert.ok(w1! > w2!, `melhor variante recebe mais: ${w1} x ${w2}`);
    assert.ok(w2! >= 0.025 - 1e-6, "exploracao minima 5% (2,5% por variante)");
    assert.ok(w1! <= 0.7 + 1e-6, "teto por variante");
    const log = (await api(ctx.url, owner, "/uplift/log")).body.find((l: any) => l.kind === "realocacao" && l.undoable);
    assert.ok(log);
    assert.equal((await post(`/uplift/log/${log.id}/undo`)).status, 200);
    assert.deepEqual((await api(ctx.url, owner, `/uplift/variants/${c.id}`)).body.map((x: any) => x.weight), [0.5, 0.5]);
    // teto por variante ajustavel: 40% (soma 100% fica inviavel com 2 variantes <50%: o teto sobe para o minimo viavel)
    assert.equal((await put(`/uplift/variants/${c.id}`, { variants: bn.map((b) => ({ bonusId: b, capPct: 60 })) })).status, 200);
    const r2 = await post(`/uplift/variants/${c.id}/reallocate`);
    assert.ok(Math.max(...r2.body.map((x: any) => x.weight)) <= 0.6 + 1e-6);
  });
});

describe("rodadas gratis em jogos do criador", () => {
  const brand = () => ctx.a.brands[0]!;
  test("RTP ajustavel por jogo (50 a 99,9) e taxa do provedor; comparacao criador x terceiro mostra a economia", async () => {
    assert.equal((await post("/profit/costs/games", { gameId: "cy-koi", provider: "caiyuan-originals", name: "Koi", rtp: "96" })).status, 200);
    assert.equal((await post("/profit/costs/games", { gameId: "pg-tiger", provider: "pgsoft", name: "Tiger", rtp: "96", fsProviderFeePct: "5" })).status, 200);
    assert.equal((await post("/profit/costs/games", { gameId: "bad", provider: "pgsoft", rtp: "40" })).status, 400);
    assert.equal((await post("/profit/costs/games", { gameId: "bad", provider: "pgsoft", rtp: "99.95" })).status, 400);
    assert.equal((await post("/profit/costs/games", { gameId: "ok", provider: "pgsoft", rtp: "99.9" })).status, 200);
    const c = await api(ctx.url, owner, "/free-rounds/compare?rounds=100&valuePerRound=0.5&gameId=cy-koi&otherGameId=pg-tiger");
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.selected.total, "48.00");
    assert.equal(c.body.comparisons[0].other.total, "50.50");
    assert.equal(c.body.comparisons[0].saving, "2.50");
    const g = await api(ctx.url, owner, "/free-rounds/games");
    assert.equal(g.body.creatorPriority, true);
    assert.equal(g.body.items.find((x: any) => x.gameId === "cy-koi").suggested, true);
    assert.equal((await put("/uplift/settings", { creatorPriority: false })).body.creatorPriority, false, "o dono liga/desliga a prioridade");
    assert.equal((await api(ctx.url, owner, "/free-rounds/games")).body.items.find((x: any) => x.gameId === "cy-koi").suggested, false);
  });

  test("bonus rodadas_gratis exige jogo cadastrado, rodadas e valor", async () => {
    const base = { name: "20 rodadas", type: "rodadas_gratis", value: "20 rodadas" };
    assert.equal((await post(`/brands/${brand().id}/bonuses`, base)).status, 400);
    assert.equal((await post(`/brands/${brand().id}/bonuses`, { ...base, freeRounds: { gameId: "nao-existe", rounds: 20, valuePerRound: "0.5" } })).status, 400);
    const r = await post(`/brands/${brand().id}/bonuses`, { ...base, freeRounds: { gameId: "cy-koi", rounds: 20, valuePerRound: "0.5", currency: "BRL" } });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    assert.deepEqual(r.body.freeRounds, { gameId: "cy-koi", rounds: 20, valuePerRound: "0.5", currency: "BRL" });
  });

  test("entrega: assinada, idempotente, com retentativas (500 -> repete), rejeicao 4xx definitiva e sem URL fica esperando", async () => {
    const { enqueueFreeRoundsForOffer, OutboundActionsService } = await import("../src/uplift/actions.service.js");
    const svc = ctx.app.get(OutboundActionsService);
    const [bn] = await q(`select id from bonus_catalog where type = 'rodadas_gratis' limit 1`);
    const [pl] = await q(`insert into players (tenant_id, brand_id, external_id) values ($1, $2, 'frs-1') returning id`, [A(), brand().id]);
    const msg = "11111111-1111-4111-8111-111111111111";
    const enq = () => tx((t) => enqueueFreeRoundsForOffer(t, { tenantId: A(), brandId: brand().id, playerId: pl.id, bonusId: bn.id, messageId: msg }));
    const id = await enq();
    assert.ok(id);
    assert.equal(await enq(), null, "mesma oferta = mesma chave: nao duplica");
    assert.equal((await q(`select count(*)::int n from outbound_actions`))[0].n, 1);
    const [a0] = await q(`select * from outbound_actions where id = $1`, [id]);
    assert.equal(a0.payload.free_rounds.value_per_round, "0.5");
    assert.equal(a0.payload.player.external_id, "frs-1");
    assert.equal(Number(a0.expected_cost), 9.6); // 20 x 0,5 x 96%

    // sem URL: espera
    assert.equal((await svc.deliver(A(), id!)).status, "sem_endpoint");

    // servidor da casa: 1a tentativa 500, 2a 200
    const seen: { key: string; ok: boolean; raw: string }[] = [];
    let secret = "";
    let mode: "500" | "200" | "422" = "500";
    hook = createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const ok = verifySignature(secret, String(req.headers["x-timestamp"]), String(req.headers["x-signature"]), raw).ok;
        seen.push({ key: String(req.headers["x-idempotency-key"]), ok, raw });
        res.statusCode = ok ? Number(mode) : 401;
        res.end("{}");
      });
    });
    await new Promise<void>((r) => hook!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(hook.address() as { port: number }).port}/grant`;
    process.env.ACTIONS_ALLOW_HTTP = "1";
    process.env.ACTIONS_ALLOW_PRIVATE_HOSTS = "1";
    assert.equal((await put(`/brands/${brand().id}/actions-endpoint`, { url: "ftp://x" })).status, 400);
    const e = await put(`/brands/${brand().id}/actions-endpoint`, { url });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    assert.match(e.body.secret, /^whsec_/);
    secret = e.body.secret;
    assert.equal((await put(`/brands/${brand().id}/actions-endpoint`, { url })).body.secret, null, "segredo so aparece ao criar/girar");
    assert.equal((await q(`select status from outbound_actions where id = $1`, [id]))[0].status, "pendente", "voltou para a fila ao salvar a URL");

    const r1 = await svc.deliver(A(), id!);
    assert.deepEqual([r1.status, r1.httpStatus], ["pendente", 500]);
    let [row] = await q(`select attempts, next_attempt_at > now() as later from outbound_actions where id = $1`, [id]);
    assert.equal(row.attempts, 1);
    assert.equal(row.later, true, "backoff agendado");
    await q(`update outbound_actions set next_attempt_at = now() where id = $1`, [id]);
    mode = "200";
    const r2 = await svc.deliver(A(), id!);
    assert.equal(r2.status, "enviada");
    assert.equal(seen.length, 2);
    assert.ok(seen.every((s) => s.ok), "toda tentativa chega assinada");
    assert.equal(seen[0]!.key, seen[1]!.key, "a mesma chave de idempotencia em todas as tentativas");
    assert.equal(JSON.parse(seen[1]!.raw).action, "conceder_rodadas_gratis");
    assert.equal((await svc.deliver(A(), id!)).status, "ignorada", "ja enviada: nao reenvia");

    // 4xx definitivo
    mode = "422";
    const [pl2] = await q(`insert into players (tenant_id, brand_id, external_id) values ($1, $2, 'frs-2') returning id`, [A(), brand().id]);
    const id2 = await tx((t) => enqueueFreeRoundsForOffer(t, { tenantId: A(), brandId: brand().id, playerId: pl2.id, bonusId: bn.id, messageId: "22222222-2222-4222-8222-222222222222" }));
    assert.equal((await svc.deliver(A(), id2!)).status, "rejeitada");
    // dispatchTenant pega o que estiver vencido
    mode = "200";
    assert.equal((await post(`/actions/${id2}/retry`)).status, 200);
    assert.equal(await svc.dispatchTenant(A()), 1);
    assert.equal((await q(`select status from outbound_actions where id = $1`, [id2]))[0].status, "enviada");
    assert.equal((await api(ctx.url, owner, "/actions")).body.length, 2);
  });
});
