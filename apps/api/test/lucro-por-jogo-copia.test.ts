/**
 * Lucro por jogo + recomendacao (margem so desempata entre RTP equivalente) + {jogo_recomendado} + copia de automacao provada para outras casas.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { rankGames, type GameCandidate, type PlayerTaste } from "../src/games/reco-math.js";
import { GamesService } from "../src/games/games.service.js";
import { playerVariables } from "../src/automation/outbound.service.js";
import { replaceAmountInText } from "../src/uplift/copy.service.js";
import { DbService } from "../src/db/db.service.js";

const taste = (g: Record<string, number> = {}): PlayerTaste => ({ byGame: new Map(Object.entries(g)), byProvider: new Map(), byCategory: new Map() });
const game = (id: string, o: Partial<GameCandidate> = {}): GameCandidate => ({ gameId: id, name: id, provider: "pg", category: "slots", rtp: 96, royaltyPct: 10, creator: false, popularity: 0.5, ...o });
const ON = { prioritizeNoRoyalty: true, rtpTolerancePp: 0.5 };
const top = (c: GameCandidate[], t = taste(), o = ON) => rankGames(c, t, o, 3)[0]!;

describe("recomendacao: margem so como desempate entre RTP equivalente", () => {
  test("RTP igual e afinidade empatada: jogo do criador (royalty 0) vence quando a prioridade esta ligada", () => {
    const r = top([game("a-pg"), game("z-criador", { creator: true, royaltyPct: 0, provider: "caiyuan-originals" })]);
    assert.equal(r.gameId, "z-criador");
    assert.equal(r.reason, "margem_desempate");
  });
  test("sem jogo do criador: menor royalty primeiro entre RTP igual", () => {
    assert.equal(top([game("a", { royaltyPct: 15 }), game("b", { royaltyPct: 8 })]).gameId, "b");
  });
  test("REGRA DURA: jogo do criador com RTP menor (mesmo dentro da tolerancia) nao e preferido por margem", () => {
    assert.equal(top([game("a-pg", { rtp: 96 }), game("z-criador", { rtp: 94, creator: true, royaltyPct: 0 })]).gameId, "a-pg");
    assert.equal(top([game("a-pg", { rtp: 96 }), game("z-criador", { rtp: 95.8, creator: true, royaltyPct: 0 })]).gameId, "a-pg", "diferenca 0,2 p.p. (equivalente) ainda e RTP menor");
  });
  test("RTP maior ou igual do criador dentro da tolerancia: pode ganhar por margem", () => {
    assert.equal(top([game("a-pg", { rtp: 96 }), game("z-criador", { rtp: 96.3, creator: true, royaltyPct: 0 })]).gameId, "z-criador");
  });
  test("o vencedor por margem nunca tem RTP menor que outra alternativa equivalente do grupo", () => {
    const r = top([game("a", { rtp: 96.0 }), game("m", { rtp: 96.4, royaltyPct: 10 }), game("z-criador", { rtp: 96.0, creator: true, royaltyPct: 0 })]);
    assert.notEqual(r.gameId, "z-criador");
  });
  test("prioridade DESLIGADA: margem nao entra", () => {
    const r = top([game("a-pg"), game("z-criador", { creator: true, royaltyPct: 0 })], taste(), { prioritizeNoRoyalty: false, rtpTolerancePp: 0.5 });
    assert.equal(r.gameId, "a-pg");
    assert.equal(r.reason, "afinidade");
  });
  test("afinidade manda: jogo muito mais afim vence mesmo com margem pior; RTP desconhecido nunca entra na margem", () => {
    const c = [game("favorito", { royaltyPct: 15 }), game("z-criador", { creator: true, royaltyPct: 0 })];
    assert.equal(top(c, taste({ favorito: 100 })).gameId, "favorito");
    assert.equal(top([game("a-pg", { rtp: 96 }), game("z-criador", { rtp: null, creator: true, royaltyPct: 0 })]).gameId, "a-pg");
  });
  test("tolerancia ajustavel: com tolerancia 0 so RTP identico e equivalente", () => {
    const c = [game("a-pg", { rtp: 96 }), game("z-criador", { rtp: 96.3, creator: true, royaltyPct: 0 })];
    // 96.3 e maior: ja vem primeiro pelo RTP (ordem base); a margem nao decide
    const r = top(c, taste(), { prioritizeNoRoyalty: true, rtpTolerancePp: 0 });
    assert.equal(r.reason, "afinidade");
  });
  test("troca de valor do bonus no texto", () => {
    assert.equal(replaceAmountInText("100% ate R$ 200", "200", "36"), "100% ate R$ 36");
    assert.equal(replaceAmountInText("bonus de 1.200", "200", "36"), null);
  });
});

// ------------------------------------------------------------------ banco
let ctx: TestCtx, owner: string, ownerB: string;
const A = () => ctx.a.tenantId;
const q = (s: string, p: unknown[] = [], t = A()) => ownerQuery(t, s, p);
const post = (p: string, body: unknown = {}, c = owner) => api(ctx.url, c, p, { method: "POST", body: JSON.stringify(body) });
const put = (p: string, body: unknown, c = owner) => api(ctx.url, c, p, { method: "PUT", body: JSON.stringify(body) });
const tx = <T>(fn: (t: any) => Promise<T>, tenant = A()): Promise<T> => ctx.app.get(DbService).withTenant(tenant, fn);
const brand = (i: number) => ctx.a.brands[i]!;

before(async () => {
  ctx = await setup();
  owner = await login(ctx.url, ctx.a.users.find((u) => u.role === "owner")!.email, ctx.a.users.find((u) => u.role === "owner")!.password);
  ownerB = await login(ctx.url, ctx.b.users.find((u) => u.role === "owner")!.email, ctx.b.users.find((u) => u.role === "owner")!.password);
});
after(async () => { await ctx.close(); });

describe("recomendacao no banco + variavel {jogo_recomendado}", () => {
  let playerId: string;
  const setRtp = (g: string, rtp: number) => q(`update cost_games set rtp = $1 where game_id = $2`, [rtp, g]);
  before(async () => {
    const t = A();
    await q(`insert into cost_providers (tenant_id, provider, name, royalty_pct, is_creator_studio) values ($1,'pgsoft','PG',10,false), ($1,'caiyuan-originals','CAIYUAN',0,true)`, [t]);
    await q(`insert into cost_games (tenant_id, game_id, provider, name, rtp, category) values ($1,'a-tigre','pgsoft','Tigre PG',96,'slots'), ($1,'z-dragao','caiyuan-originals','Dragao Criador',96,'slots')`, [t]);
    playerId = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1,$2,'reco-1') returning id`, [t, brand(0).id]))[0].id;
  });
  const reco = async () => (await api(ctx.url, owner, `/games/recommend/${playerId}?limit=2`)).body;

  test("prioridade ligada + RTP igual: criador primeiro, com RTP exibido; criador com RTP menor: nao", async () => {
    assert.equal((await put(`/games/policy/${brand(0).id}`, { prioritizeNoRoyalty: true })).status, 200);
    let r = await reco();
    assert.equal(r.games[0].gameId, "z-dragao");
    assert.equal(r.games[0].rtp, 96);
    assert.match(r.games[0].label, /RTP 96\.0%/);
    await setRtp("z-dragao", 94);
    r = await reco();
    assert.equal(r.games[0].gameId, "a-tigre", "criador com RTP menor nao e preferido por margem");
    await setRtp("z-dragao", 96);
  });

  test("prioridade desligada: sem preferencia de margem", async () => {
    await put(`/games/policy/${brand(0).id}`, { prioritizeNoRoyalty: false });
    assert.equal((await reco()).games[0].gameId, "a-tigre");
  });

  test("a prioridade e por casa (outra casa nao muda) e exige profit.manage", async () => {
    await put(`/games/policy/${brand(0).id}`, { prioritizeNoRoyalty: true });
    assert.equal((await api(ctx.url, owner, `/games/policy/${brand(1).id}`)).body.prioritizeNoRoyalty, false);
    assert.equal((await put(`/games/policy/${brand(0).id}`, { prioritizeNoRoyalty: "x" })).status, 400);
    assert.equal((await put(`/games/policy/${ctx.b.brands[0]!.id}`, { prioritizeNoRoyalty: true })).status, 404);
  });

  test("variavel {jogo_recomendado} so e calculada quando usada, e inclui o RTP", async () => {
    const p = await tx((t) => t.execute(`select 1`).then(() => null).catch(() => null));
    void p;
    const text = await tx(async (t) => {
      const { one } = await import("../src/db/db.service.js");
      const { sql } = await import("drizzle-orm");
      const pl = await one(t, sql`select * from players where id = ${playerId}`);
      const withVar = await playerVariables(t, pl!, null, new Date(), ["Jogue {jogo_recomendado}"]);
      const without = await playerVariables(t, pl!, null, new Date(), ["Oi {nome}"]);
      return { withVar: withVar.jogo_recomendado, without: without.jogo_recomendado };
    });
    assert.equal(text.withVar, "Dragao Criador (RTP 96.0%)");
    assert.equal(text.without, "");
  });

  test("autoexcluido nao recebe recomendacao; endpoint do site nao expoe royalty e marca o jogo do criador", async () => {
    const site = await ctx.app.get(GamesService).forSite(A(), brand(0).id, playerId, 2);
    assert.equal((site.games as any[])[0].creatorGame, true);
    assert.equal(JSON.stringify(site).includes("royalty"), false);
    await q(`update players set self_excluded = true where id = $1`, [playerId]);
    assert.deepEqual((await ctx.app.get(GamesService).forSite(A(), brand(0).id, playerId, 2)).games, []);
    assert.equal((await reco()).eligible, false);
    await q(`update players set self_excluded = false where id = $1`, [playerId]);
  });

  test("historico manda: quem joga o jogo de terceiro recebe esse jogo mesmo com prioridade ligada", async () => {
    await q(`insert into bet_daily (tenant_id, brand_id, player_id, date, bets_count, stake, payout, currency, by_game) values ($1,$2,$3,current_date,10,500,400,'BRL',$4::jsonb)`,
      [A(), brand(0).id, playerId, JSON.stringify([{ game_id: "a-tigre", provider: "pgsoft", stake: "500", payout: "400", bets_count: 10 }])]);
    assert.equal((await reco()).games[0].gameId, "a-tigre");
  });

  test("pagina Lucro por jogo: lista jogos/provedores, selo do criador e link do cenario", async () => {
    const r = await api(ctx.url, owner, `/games/overview`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.games) && Array.isArray(r.body.providers));
    assert.equal(r.body.scenarioHref, "/profit");
    assert.ok(r.body.policies.length >= 3);
  });
});

describe("levar automacao provada para outras casas", () => {
  let jid: string, bonusId: string, rate: number;
  const proof = (id: string, state: string) => q(`insert into automation_proof (tenant_id, brand_id, automation_kind, automation_id, day, state, n_treated, n_control, diff) values ($1,$2,'journey',$3,current_date,$4,500,60,3.2)`, [A(), brand(0).id, id, state]);
  const mk = async (name: string) => {
    const j = (await q(`insert into journeys (tenant_id, brand_id, name, status, trigger_type, active_version) values ($1,$2,$3,'ativa','cadastro',1) returning id`, [A(), brand(0).id, name]))[0].id as string;
    const def = { trigger: { type: "cadastro" }, steps: [{ type: "mensagem", body: { "pt-BR": "Oi {nome}, {bonus}" }, bonusId, channels: ["email", "whatsapp"], linkUrl: "https://casa.br/promo" }] };
    await q(`insert into journey_versions (tenant_id, journey_id, version, definition) values ($1,$2,1,$3::jsonb)`, [A(), j, JSON.stringify(def)]);
    return j;
  };
  before(async () => {
    bonusId = (await q(`insert into bonus_catalog (tenant_id, brand_id, name, type, value, code, amount, amount_currency) values ($1,$2,'Boas-vindas','deposito','100% ate R$ 200','BR200',200,'BRL') returning id`, [A(), brand(0).id]))[0].id;
    const fx = await q(`select currency, rate_to_base::float8 r from fx_rates where date = (select max(date) from fx_rates) and currency in ('BRL','PHP')`);
    const r = (c: string) => fx.find((x) => x.currency === c)!.r as number;
    rate = r("BRL") / r("PHP");
    jid = await mk("Boas-vindas BR");
    await proof(jid, "provado_lucro");
  });

  test("so automacao com estado 'provado lucro' pode ser levada", async () => {
    const j2 = await mk("Ainda aprendendo");
    await proof(j2, "aprendendo");
    assert.equal((await post(`/uplift/automations/${j2}/copy`, { brandIds: [brand(1).id] })).status, 409);
    assert.equal((await post(`/uplift/automations/${j2}/copy/preview`, { brandIds: [brand(1).id] })).status, 409);
  });

  test("previa mostra idioma, moeda convertida, bonus, canais e regras locais sem gravar nada", async () => {
    const before = (await q(`select count(*)::int n from journeys`))[0].n;
    const r = await post(`/uplift/automations/${jid}/copy/preview`, { brandIds: [brand(1).id] });
    assert.equal(r.status, 200);
    const t = r.body.targets[0];
    assert.equal(t.ok, true);
    assert.equal(t.currency.from, "BRL");
    assert.equal(t.currency.to, "PHP");
    assert.equal(t.language[0].to, "en");
    assert.equal(t.language[0].mode, "revisao", "sem tradutor de IA configurado: marca para revisao");
    assert.equal(t.bonuses[0].toAmount, (200 * rate).toFixed(2));
    assert.equal(t.localRules.quietHours.start, 22);
    assert.equal((await q(`select count(*)::int n from journeys`))[0].n, before);
  });

  test("copia cria RASCUNHO com holdout proprio novo, bonus convertido e inativo, textos para revisar e vinculo", async () => {
    const r = await post(`/uplift/automations/${jid}/copy`, { brandIds: [brand(1).id, brand(2).id] });
    assert.equal(r.status, 200);
    const [r1, r2] = r.body.results;
    assert.equal(r1.ok, true); assert.equal(r2.ok, true);
    const c = (await q(`select * from journeys where id = $1`, [r1.copyId]))[0];
    assert.equal(c.status, "rascunho");
    assert.equal(c.brand_id, brand(1).id);
    assert.equal(c.active_version, null);
    const def = (await q(`select definition from journey_versions where journey_id = $1`, [r1.copyId]))[0].definition;
    const st = def.steps[0];
    assert.ok(st.body.en && st.body["pt-BR"], "idioma da casa de destino presente (placeholder)");
    assert.ok(r1.flags.some((f: string) => f.includes("texto_para_revisar")));
    assert.equal(st.linkUrl, null);
    assert.deepEqual(st.channels, ["whatsapp"], "e-mail nao esta habilitado no destino");
    const nb = (await q(`select * from bonus_catalog where id = $1`, [st.bonusId]))[0];
    assert.equal(nb.brand_id, brand(1).id);
    assert.equal(nb.active, false);
    assert.equal(nb.amount_currency, "PHP");
    assert.equal(Number(nb.amount).toFixed(2), (200 * rate).toFixed(2));
    // re-medicao obrigatoria: nada herdado
    assert.equal((await q(`select count(*)::int n from automation_proof where automation_id = $1`, [r1.copyId]))[0].n, 0);
    assert.equal((await q(`select count(*)::int n from automation_assignments where automation_id = $1`, [r1.copyId]))[0].n, 0);
    const ctl = (await q(`select control_pct::float8 as p from automation_controls where automation_id = $1`, [r1.copyId]))[0];
    assert.ok(ctl && ctl.p >= 2, "holdout local proprio com o controle padrao");
    // vinculo origem -> copias, com estado proprio de cada copia
    const l = await api(ctx.url, owner, `/uplift/automations/${jid}/copies`);
    assert.equal(l.body.items.length, 2);
    assert.ok(l.body.items.every((x: any) => x.proofState === "aprendendo" && x.status === "rascunho" && x.originId === jid));
    assert.equal((await q(`select count(*)::int n from audit_log where action = 'automation.copy'`))[0].n, 2);
    // USD (Golden Vegas): conversao BRL->USD
    const usd = (await q(`select amount from bonus_catalog where brand_id = $1 and name = 'Boas-vindas'`, [brand(2).id]))[0];
    assert.ok(Number(usd.amount) > 0 && Number(usd.amount) < 200);
  });

  test("bonus convertido e limitado pelo teto da casa de destino", async () => {
    await put(`/games/policy/${brand(1).id}`, { bonusCap: 100 });
    const r = await post(`/uplift/automations/${jid}/copy`, { brandIds: [brand(1).id] });
    const st = (await q(`select definition from journey_versions where journey_id = $1`, [r.body.results[0].copyId]))[0].definition.steps[0];
    const nb = (await q(`select amount from bonus_catalog where id = $1`, [st.bonusId]))[0];
    assert.equal(Number(nb.amount).toFixed(2), "100.00");
    assert.equal(r.body.results[0].bonuses[0].capped, true);
  });

  test("RLS: nao copia para casa de outro dono; dono B nao ve nem copia a automacao do dono A", async () => {
    const jBefore = (await q(`select count(*)::int n from journeys`))[0].n;
    const r = await post(`/uplift/automations/${jid}/copy`, { brandIds: [brand(1).id, ctx.b.brands[0]!.id] });
    assert.equal(r.status, 404);
    assert.equal((await q(`select count(*)::int n from journeys`))[0].n, jBefore, "nada foi criado, nem para a casa valida");
    assert.equal((await q(`select count(*)::int n from journeys`, [], ctx.b.tenantId))[0].n, 0);
    assert.equal((await post(`/uplift/automations/${jid}/copy`, { brandIds: [ctx.b.brands[0]!.id] }, ownerB)).status, 404);
    assert.equal((await api(ctx.url, ownerB, `/uplift/copies`)).body.items.length, 0);
  });

  test("copia para a propria casa e recusada", async () => {
    const r = await post(`/uplift/automations/${jid}/copy`, { brandIds: [brand(0).id] });
    assert.equal(r.body.results[0].ok, false);
  });
});
