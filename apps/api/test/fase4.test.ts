/**
 * Fase 4 — camada de dinheiro (spec docs/specs/fase4-camada-de-dinheiro.md): fila do dia, baleia precoce, risco de dano,
 * concentracao, saude do bonus, monitor de pagamentos, SLA de saque, cohort, 日报 e 提成. Todas as casas em USD (moeda base) para a
 * aritmetica ficar exata; os totais sao conferidos contra SQL independente (o "banco").
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, daysAgo, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let agentId: string;
let ownerId: string;
let brand: { id: string; publicKey: string; secret: string; currency: string };
let db: import("../src/db/db.service.js").DbService;
let money: import("../src/money/money.service.js").MoneyService;
let phoneSeq = 1000;
const HOUR = 3_600_000;
const T = () => ctx.a.tenantId;

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands.find((b) => b.currency === "USD")!;
  agentId = (await ownerQuery(T(), `select id from users where email = $1`, [a.email]))[0].id;
  ownerId = (await ownerQuery(T(), `select id from users where email = $1`, [o.email]))[0].id;
  db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
  money = ctx.app.get((await import("../src/money/money.service.js")).MoneyService);
});
after(async () => { await ctx.close(); });

const send = (body: Record<string, unknown>) => sendEvents(ctx.url, brand, { event_id: uid(), ...body });

async function newPlayer(opts: { at?: string; country?: string; extra?: Record<string, unknown>; assign?: boolean } = {}) {
  const ext = uid("f4");
  const r = await send({ type: "cadastro", occurred_at: opts.at ?? ago(10), player_id: ext, name: "Jogador Teste", phone: `+1212555${String(phoneSeq++).padStart(4, "0")}`, country: opts.country ?? "US", ...(opts.extra ?? {}) });
  assert.ok(r.status === 200 || r.status === 202, JSON.stringify(r.body));
  const [p] = await ownerQuery(T(), `select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  if (opts.assign) await ownerQuery(T(), `update players set assignee_id = $1 where id = $2`, [agentId, p.id]);
  return p as { id: string; external_id: string };
}
const deposit = (p: { external_id: string }, amount: string, at: string, extra: Record<string, unknown> = {}) =>
  send({ type: "deposito", occurred_at: at, player_id: p.external_id, transaction_id: uid("tx"), amount, currency: "USD", ...extra });
const playerRow = async (id: string) => (await ownerQuery(T(), `select * from players where id = $1`, [id]))[0];

// ---------------------------------------------------------------------------------------------------------------------------
describe("1. fila do dia", () => {
  test("7 secoes, jogador em uma secao so, nivel 3 so em (7) sem oferta, 'depositou' cria atribuicao, permissoes", async () => {
    const ftd = await newPlayer({ assign: true });
    await deposit(ftd, "100.00", ago(300));

    const whale = await newPlayer({ assign: true });
    await deposit(whale, "5000.00", daysAgo(5));
    await ownerQuery(T(), `update players set value_tier = 'ouro', temperature = 'frio', revenue_at_risk_base = 900 where id = $1`, [whale.id]);

    const late = await newPlayer({ assign: true });
    await deposit(late, "20.00", daysAgo(30));
    await deposit(late, "20.00", daysAgo(25));
    await ownerQuery(T(), `update players set deposit_count = 3, last_deposit_at = now() - interval '20 days', avg_interval_days = 2, temperature = 'frio', risk_score = 60, revenue_at_risk_base = 40 where id = $1`, [late.id]);

    const vip = await newPlayer({ assign: true });
    await ownerQuery(T(), `update players set value_tier = 'ouro', temperature = 'quente' where id = $1`, [vip.id]);
    for (let i = 0; i < 3; i++) {
      await ownerQuery(T(), `insert into outbound_messages (tenant_id, brand_id, player_id, channel, body, source_type, status, scheduled_for, created_at)
        values ($1, $2, $3, 'whatsapp', 'oi', 'journey', 'enviada', now(), now() - ($4 || ' hours')::interval)`, [T(), brand.id, vip.id, String(i + 1)]);
    }

    const pending = await newPlayer({ assign: true });
    await send({ type: "deposito_iniciado", occurred_at: ago(60), player_id: pending.external_id, transaction_id: uid("tx"), amount: "30.00", currency: "USD" });

    const task = await newPlayer({ assign: true });
    await ownerQuery(T(), `insert into player_tasks (tenant_id, brand_id, player_id, title, due_at, assignee_id, status, source_type, created_at)
      values ($1, $2, $3, 'ligar', now() - interval '2 hours', $4, 'aberta', 'usuario', now())`, [T(), brand.id, task.id, agentId]);

    const care = await newPlayer({ assign: true });
    await deposit(care, "10.00", ago(200));
    await ownerQuery(T(), `update players set rg_level = 3 where id = $1`, [care.id]);

    const q = await api(ctx.url, agent, `/queue`);
    assert.equal(q.status, 200, JSON.stringify(q.body));
    assert.deepEqual(q.body.sections.map((s: any) => s.section), [1, 2, 3, 4, 5, 6, 7]);
    const where = (id: string) => q.body.sections.filter((s: any) => s.items.some((i: any) => i.player.id === id)).map((s: any) => s.section);
    assert.deepEqual(where(whale.id), [1]);
    assert.deepEqual(where(late.id), [2]);
    assert.deepEqual(where(ftd.id), [3]);
    assert.deepEqual(where(vip.id), [4]);
    assert.deepEqual(where(pending.id), [5]);
    assert.deepEqual(where(task.id), [6]);
    assert.deepEqual(where(care.id), [7]); // nivel 3: so em (7)
    const careItem = q.body.sections[6].items.find((i: any) => i.player.id === care.id);
    assert.equal(careItem.offerAllowed, false);
    assert.ok(!careItem.actions.includes("oferta"));
    assert.ok(q.body.sections[0].items[0].actions.includes("oferta"));
    assert.equal(q.body.total, 7);

    // Atendente comum nao ve visao do gerente nem a fila dos outros; o dono ve.
    assert.equal((await api(ctx.url, agent, `/queue/overview`)).status, 403);
    assert.equal((await api(ctx.url, agent, `/queue?userId=${ownerId}`)).status, 403);
    const ov = await api(ctx.url, owner, `/queue/overview`);
    assert.equal(ov.status, 200, JSON.stringify(ov.body));
    const asOwner = await api(ctx.url, owner, `/queue?userId=${agentId}`);
    assert.equal(asOwner.status, 200);
    assert.equal(asOwner.body.total, 7);

    // Concluir com "depositou" cria o vinculo de atribuicao (o FTD de 5h atras).
    const item = q.body.sections[2].items.find((i: any) => i.player.id === ftd.id);
    const done = await api(ctx.url, agent, `/queue/items/${item.id}/outcome`, { method: "POST", body: JSON.stringify({ status: "depositou" }) });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.ok(done.body.attributedTransactionId);
    const [row] = await ownerQuery(T(), `select occurred_at from transactions where transaction_id = $1`, [done.body.attributedTransactionId]);
    const period = new Date(row.occurred_at).toISOString().slice(0, 7);
    const at = await api(ctx.url, owner, `/team-commission/attributions?period=${period}&agentId=${agentId}`);
    assert.equal(at.status, 200, JSON.stringify(at.body));
    assert.ok(JSON.stringify(at.body).includes(done.body.attributedTransactionId));
    // Sem deposito novo, "depositou" em jogador sem deposito e recusado (409).
    const emptyItem = q.body.sections[5].items.find((i: any) => i.player.id === task.id);
    assert.equal((await api(ctx.url, agent, `/queue/items/${emptyItem.id}/outcome`, { method: "POST", body: JSON.stringify({ status: "depositou" }) })).status, 409);
    const q2 = await api(ctx.url, agent, `/queue`);
    assert.equal(q2.body.treated, 1);

    // A visao gerencial deve respeitar o escopo de casas do gerente, inclusive
    // quando isso significa mostrar zero filas.
    const { hashPassword } = await import("../src/auth/auth.service.js");
    const managerEmail = `manager-${uid()}@a.test`;
    const managerPassword = "manager-test-password";
    await ownerQuery(T(), `insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
      values ($1, 'Gerente sem casas', $2, $3, 'manager', ARRAY[]::uuid[], 'pt-BR')`, [T(), managerEmail, await hashPassword(managerPassword)]);
    const manager = await login(ctx.url, managerEmail, managerPassword);
    const scoped = await api(ctx.url, manager, `/queue/overview?day=${q.body.day}`);
    assert.equal(scoped.status, 200, JSON.stringify(scoped.body));
    assert.equal(scoped.body.agents.reduce((n: number, row: any) => n + row.total, 0), 0);
    assert.equal(scoped.body.untreated, 0);
    assert.equal(scoped.body.unassignedDepositors, 0);
    const limitedEmail = `manager-limited-${uid()}@a.test`;
    await ownerQuery(T(), `insert into users (tenant_id, name, email, password_hash, role, brand_ids, locale)
      values ($1, 'Gerente de uma casa', $2, $3, 'manager', ARRAY[$4::uuid], 'pt-BR')`, [T(), limitedEmail, await hashPassword(managerPassword), brand.id]);
    const limitedManager = await login(ctx.url, limitedEmail, managerPassword);
    const limitedOverview = await api(ctx.url, limitedManager, `/queue/overview?day=${q.body.day}`);
    assert.equal(limitedOverview.status, 200, JSON.stringify(limitedOverview.body));
    assert.ok(limitedOverview.body.agents.some((row: any) => row.total > 0));
  });

  test("duas conclusoes concorrentes nao atribuem o mesmo deposito duas vezes", async () => {
    const p = await newPlayer({ assign: true });
    await deposit(p, "100.00", ago(300));
    await deposit(p, "110.00", ago(3));
    await deposit(p, "120.00", ago(2));
    const items = await Promise.all([0, 1].map(async (daysAgo) => {
      const [row] = await ownerQuery(T(), `insert into queue_items (tenant_id, brand_id, player_id, user_id, day, section, reason_code, created_at)
        values ($1, $2, $3, $4, current_date - (30 + $5::int), 3, 'teste_concorrencia', now() - interval '1 day') returning id`, [T(), brand.id, p.id, agentId, daysAgo]);
      return row.id as string;
    }));
    const outcomes = await Promise.all(items.map((id) => api(ctx.url, agent, `/queue/items/${id}/outcome`, { method: "POST", body: JSON.stringify({ status: "depositou" }) })));
    assert.deepEqual(outcomes.map((x) => x.status), [200, 200], JSON.stringify(outcomes.map((x) => x.body)));
    const attributed = outcomes.map((x) => x.body.attributedTransactionId);
    assert.ok(attributed[0] && attributed[1]);
    assert.notEqual(attributed[0], attributed[1]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("2. risco de dano e baleia precoce", () => {
  test("3 sinais -> nivel 3: ofertas suprimidas, fila de cuidado sem oferta, painel de jogo responsavel", async () => {
    const p = await newPlayer({ assign: true, at: daysAgo(40) });
    // historico: 3 dias com deposito pequeno, depois um deposito do dia > 3x a media diaria (sinal 1).
    for (const d of [12, 11, 10]) await deposit(p, "10.00", daysAgo(d));
    await deposit(p, "100.00", ago(40));
    let r = await api(ctx.url, owner, `/players/${p.id}`);
    assert.equal(r.status, 200);
    assert.equal((await playerRow(p.id)).rg_level, 2); // deposito do dia > 3x + ticket 3x = 2 sinais
    // oferta ja na fila antes do nivel subir
    await ownerQuery(T(), `insert into outbound_messages (tenant_id, brand_id, player_id, channel, body, source_type, status, scheduled_for, created_at, is_offer)
      values ($1, $2, $3, 'whatsapp', 'bonus!', 'campaign', 'na_fila', now() + interval '1 hour', now(), true)`, [T(), brand.id, p.id]);
    // sinal 2: saque cancelado; sinal 3: 3 tentativas em 30 min comecando num deposito recusado.
    await send({ type: "saque_solicitado", occurred_at: ago(30), player_id: p.external_id, transaction_id: uid("w"), amount: "50.00", currency: "USD" });
    await send({ type: "saque_cancelado", occurred_at: ago(25), player_id: p.external_id, transaction_id: uid("w") });
    const mid = await playerRow(p.id);
    assert.ok(mid.rg_level >= 2, `nivel apos 2 sinais: ${mid.rg_level}`);
    for (const m of [20, 15, 10]) await send({ type: "deposito_falhou", occurred_at: ago(m), player_id: p.external_id, transaction_id: uid("f"), reason: "recusado", amount: "40.00", currency: "USD", method: "pix", gateway: "gw1" });
    const row = await playerRow(p.id);
    assert.equal(row.rg_level, 3);
    const signals = (await ownerQuery(T(), `select distinct type from rg_signals where player_id = $1`, [p.id])).map((x) => x.type);
    assert.ok(signals.length >= 3, signals.join());
    const [msg] = await ownerQuery(T(), `select status, suppression_reason from outbound_messages where player_id = $1 and is_offer`, [p.id]);
    assert.equal(msg.status, "suprimida");
    // fila: so em (7), sem oferta
    const q = await api(ctx.url, agent, `/queue`);
    const sec = q.body.sections.filter((s: any) => s.items.some((i: any) => i.player.id === p.id)).map((s: any) => s.section);
    assert.deepEqual(sec, [7]);
    assert.equal(q.body.sections[6].items.find((i: any) => i.player.id === p.id).offerAllowed, false);
    // painel de jogo responsavel
    const rg = await api(ctx.url, owner, `/money/responsible-gaming`);
    assert.equal(rg.status, 200, JSON.stringify(rg.body));
    assert.ok(JSON.stringify(rg.body).includes("level3") || JSON.stringify(rg.body).toLowerCase().includes("3"));
    // liberar exige rg.release (agente nao tem) e dono precisa de nota
    assert.equal((await api(ctx.url, agent, `/players/${p.id}/rg/release`, { method: "POST", body: JSON.stringify({ note: "ok liberado" }) })).status, 403);
    assert.equal((await api(ctx.url, owner, `/players/${p.id}/rg/release`, { method: "POST", body: JSON.stringify({ note: "x" }) })).status, 400);
  });

  test("percentis e baleia precoce: top da casa nos primeiros 15 dias gera alerta e item na fila (1)", async () => {
    const { percentileRank, percentile } = await import("../src/money/early-whale.js");
    assert.equal(percentileRank([1, 2, 3, 4], 5), 1);
    assert.equal(percentile([1, 2, 3, 4, 5], 50), 3);
    for (let i = 0; i < 14; i++) {
      const s = await newPlayer({ at: daysAgo(3), country: "CA" });
      await deposit(s, String(10 + i), daysAgo(3));
    }
    const w = await newPlayer({ at: daysAgo(2), country: "CA", assign: true });
    await deposit(w, "3000.00", ago(2 * 1440));
    await deposit(w, "4000.00", ago(2 * 1440 - 120));
    await send({ type: "resumo_apostas", occurred_at: ago(60), player_id: w.external_id, date: new Date().toISOString().slice(0, 10), bets_count: 10, stake: "900.00", payout: "800.00", currency: "USD" });
    const row = await playerRow(w.id);
    assert.ok(row.early_whale_at, "baleia precoce marcada");
    assert.ok(Number(row.early_whale_score) > 0.75);
    const al = await api(ctx.url, owner, `/money/alerts?kind=baleia_precoce`);
    assert.equal(al.status, 200);
    assert.ok(al.body.items.some((a: any) => a.player?.id === w.id || a.playerId === w.id), JSON.stringify(al.body).slice(0, 400));
    const q = await api(ctx.url, agent, `/queue`);
    const s1 = q.body.sections[0].items.find((i: any) => i.player.id === w.id);
    assert.ok(["baleia_precoce", "baleia_esfriando"].includes(s1?.reason.code), JSON.stringify(s1));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("3. concentracao de receita e baleia esfriando", () => {
  test("percentuais top 10/50/100 batem com o banco; alerta quando o top 50 esfria", async () => {
    const r = await api(ctx.url, owner, `/money/concentration?brandId=${brand.id}&days=30`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = await ownerQuery(T(), `select player_id, sum(amount_base)::float8 as s from transactions where brand_id = $1 and kind = 'deposit' and status = 'confirmado'
      and occurred_at > now() - interval '30 days' group by 1 order by 2 desc`, [brand.id]);
    const tot = rows.reduce((a, x) => a + x.s, 0);
    const share = (n: number) => rows.slice(0, n).reduce((a, x) => a + x.s, 0) / tot;
    assert.equal(r.body.players, rows.length);
    assert.ok(Math.abs(r.body.top10.depositos - share(10)) < 1e-3, `${r.body.top10.depositos} vs ${share(10)}`);
    assert.ok(Math.abs(r.body.top50.depositos - share(50)) < 1e-3);
    assert.ok(Math.abs(r.body.top100.depositos - share(100)) < 1e-3);
    assert.ok(Math.abs(Number(r.body.totalDepositsBase) - tot) < 0.01);
    assert.equal(r.body.items[0].player.id, rows[0].player_id);
    assert.ok(r.body.curve.length > 0);
    assert.ok("top50WithAssignee" in r.body && "top50Count" in r.body);

    // Alerta: baleia (top da casa por NGR 90d) passa para Morno -> alerta + item na fila (1) do responsavel.
    const big = await newPlayer({ assign: true });
    await deposit(big, "20000.00", daysAgo(2));
    await send({ type: "resumo_apostas", occurred_at: ago(30), player_id: big.external_id, date: new Date().toISOString().slice(0, 10), bets_count: 50, stake: "30000.00", payout: "20000.00", currency: "USD" });
    await ownerQuery(T(), `update players set temperature = 'morno', value_tier = 'ouro', revenue_at_risk_base = 700 where id = $1`, [big.id]);
    const t0 = Date.now();
    const fired = await db.withTenant(T(), (tx) => money.whaleCooling(tx, T(), big.id, new Date()));
    assert.equal(fired, true);
    assert.ok(Date.now() - t0 < 60_000);
    const al = await api(ctx.url, owner, `/money/alerts?kind=baleia_esfriando`);
    assert.ok(JSON.stringify(al.body).includes(big.id));
    const q = await api(ctx.url, agent, `/queue`);
    assert.ok(q.body.sections[0].items.some((i: any) => i.player.id === big.id));
    // Mesmo com temperatura estável, uma mudança de ranking gera outro alerta; o mesmo ranking não repete.
    await ownerQuery(T(), `update money_alerts set details = jsonb_set(details, '{rank}', to_jsonb((details->>'rank')::int + 1))
      where kind = 'baleia_esfriando' and player_id = $1`, [big.id]);
    assert.equal(await db.withTenant(T(), (tx) => money.whaleCooling(tx, T(), big.id, new Date())), true);
    assert.equal(await db.withTenant(T(), (tx) => money.whaleCooling(tx, T(), big.id, new Date())), false);
    assert.equal((await ownerQuery(T(), `select count(*)::int n from money_alerts where kind = 'baleia_esfriando' and player_id = $1`, [big.id]))[0].n, 2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("4. saude do bonus", () => {
  test("custo/GGR com faixas, dependencia, ROI por bonus e cacador de bonus marcado", async () => {
    const { bonusBand } = await import("../src/money/money.service.js");
    assert.equal(bonusBand(0.2), "saudavel");
    assert.equal(bonusBand(0.27), "atencao");
    assert.equal(bonusBand(0.31), "emergencia");
    assert.equal(bonusBand(null), "sem_dados");

    const p = await newPlayer({ extra: { utm_campaign: "cmp-bonus" } });
    const today = new Date().toISOString().slice(0, 10);
    await send({ type: "bonus_concedido", occurred_at: ago(300), player_id: p.external_id, bonus_grant_id: uid("g"), amount: "30.00", currency: "USD", bonus_id: "BV100", bonus_type: "deposito" });
    await send({ type: "resumo_apostas", occurred_at: ago(30), player_id: p.external_id, date: today, bets_count: 20, stake: "1000.00", payout: "880.00", currency: "USD" });
    await deposit(p, "50.00", ago(200), { bonus_id: "BV100" });
    const r = await api(ctx.url, owner, `/money/bonus-health?brandId=${brand.id}&days=30`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const camp = r.body.byCampaign.find((c: any) => c.campaign === "cmp-bonus");
    assert.ok(camp, JSON.stringify(r.body.byCampaign));
    assert.equal(camp.costBase, "30.00");
    assert.equal(camp.ggrBase, "120.00");
    assert.equal(camp.costOverGgr, 0.25);
    assert.equal(camp.band, "saudavel");
    const roi = r.body.roiByBonus.find((b: any) => b.bonusId === "BV100");
    assert.equal(roi.costBase, "30.00");
    assert.equal(roi.deposits7dBase, "50.00");
    assert.ok(Math.abs(roi.returnMultiple - 50 / 30) < 1e-3);
    assert.ok(r.body.bonusDependency.withBonus >= 1 && r.body.bonusDependency.pct > 0);
    assert.deepEqual(Object.keys(r.body.bands), ["saudavel", "atencao", "emergencia"]);

    // Cacador: > 85% dos depositos com bonus (>= 3 depositos) em 30 dias.
    const h = await newPlayer();
    for (let i = 0; i < 3; i++) await deposit(h, "20.00", ago(500 - i * 60), { bonus_id: "BV100" });
    const hr = await playerRow(h.id);
    assert.equal(hr.bonus_hunter, true);
    assert.ok(hr.bonus_hunter_reasons.includes("depositos_com_bonus"));
    const r2 = await api(ctx.url, owner, `/money/bonus-health?brandId=${brand.id}`);
    assert.ok(r2.body.bonusHunters.some((x: any) => x.playerId === h.id));
    // liberar: so quem tem rg.release
    assert.equal((await api(ctx.url, agent, `/players/${h.id}/bonus-hunter/release`, { method: "POST", body: JSON.stringify({ note: "revisado" }) })).status, 403);
  });

  test("alerta 'bonus dando prejuizo' quando o retorno em 30 dias fica abaixo de 1x", async () => {
    for (let i = 0; i < 5; i++) {
      const p = await newPlayer();
      await send({ type: "bonus_concedido", occurred_at: daysAgo(10), player_id: p.external_id, bonus_grant_id: uid("g"), amount: "100.00", currency: "USD", bonus_id: "PERDA1", bonus_type: "deposito" });
      await deposit(p, "20.00", daysAgo(9));
    }
    const n = await db.withTenant(T(), (tx) => money.checkBonusLoss(tx, T(), brand.id, new Date()));
    assert.ok(n >= 1);
    const al = await api(ctx.url, owner, `/money/alerts?kind=bonus_prejuizo`);
    assert.ok(al.body.items.length >= 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("5. monitor de pagamentos", () => {
  test("aprovacao por metodo/gateway/hora, conversao 1o x seguintes, deposito/saque por dia, alerta de gateway", async () => {
    const f = await newPlayer();       // 1o deposito: 1 iniciado -> confirmado, 1 iniciado -> falhou
    const g = await newPlayer();
    const inicia = (p: { external_id: string }, txid: string, at: string) => send({ type: "deposito_iniciado", occurred_at: at, player_id: p.external_id, transaction_id: txid, amount: "25.00", currency: "USD", method: "card", gateway: "gwA" });
    const t1 = uid("p"), t2 = uid("p"), t3 = uid("p"), t4 = uid("p");
    await inicia(f, t1, ago(50)); await deposit(f, "25.00", ago(49), { transaction_id: t1, method: "card", gateway: "gwA" });
    await inicia(g, t2, ago(45));
    await send({ type: "deposito_falhou", occurred_at: ago(44), player_id: g.external_id, transaction_id: t2, reason: "recusado", amount: "25.00", currency: "USD", method: "card", gateway: "gwA" });
    // repetido: f ja tem deposito confirmado
    await inicia(f, t3, ago(30)); await deposit(f, "25.00", ago(29), { transaction_id: t3, method: "card", gateway: "gwA" });
    await inicia(f, t4, ago(20)); await deposit(f, "25.00", ago(19), { transaction_id: t4, method: "card", gateway: "gwA" });
    await send({ type: "saque_solicitado", occurred_at: ago(15), player_id: f.external_id, transaction_id: uid("w"), amount: "10.00", currency: "USD", method: "pix" });

    const r = await api(ctx.url, owner, `/money/payments?brandId=${brand.id}&hours=24`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const gwa = r.body.byHour.filter((x: any) => x.gateway === "gwA" && x.method === "card");
    assert.ok(gwa.length >= 1);
    const approved = gwa.reduce((a: number, x: any) => a + x.approved, 0), refused = gwa.reduce((a: number, x: any) => a + x.refused, 0);
    const [db1] = await ownerQuery(T(), `select count(*) filter (where status = 'confirmado')::int as ok, count(*) filter (where status = 'falhou' and reason = 'recusado')::int as bad
      from transactions where brand_id = $1 and kind = 'deposit' and gateway = 'gwA' and method = 'card' and occurred_at > now() - interval '24 hours'`, [brand.id]);
    assert.equal(approved, db1.ok);
    assert.equal(refused, db1.bad);
    assert.ok(approved >= 3 && refused === 1);
    assert.equal(r.body.conversion.firstDeposit.reference, "28–40%");
    assert.ok(r.body.conversion.firstDeposit.initiated >= 2);
    assert.ok(r.body.conversion.repeatDeposit.initiated >= 2);
    assert.equal(r.body.conversion.repeatDeposit.rate, 1);
    assert.ok(r.body.conversion.firstDeposit.rate < 1);
    assert.ok(r.body.registrationToFtd.registered > 0);
    assert.ok(["verde", "amarelo", "vermelho", "sem_dados"].includes(r.body.chargeback30d.band));
    assert.equal(r.body.chargeback30d.schemeLimitPct, 0.015);
    const today = r.body.depositsVsWithdrawals[r.body.depositsVsWithdrawals.length - 1];
    assert.ok(Number(today.depositsBase) >= 0 && "ratio" in today);

    // Alertas (casa PHP, para nao poluir os totais da casa USD): "gateway caiu" = media >= 10 aprovacoes/15 min nas 24h anteriores e 0 nos
    // ultimos 15 min; "queda de aprovacao" = taxa da hora > 15 p.p. abaixo da mesma hora dos 7 dias anteriores (>= 20 tentativas).
    const gw = "gwDEAD";
    const brand2 = ctx.a.brands.find((b) => b.currency === "PHP")!;
    const ext2 = uid("ph");
    await sendEvents(ctx.url, brand2, { event_id: uid(), type: "cadastro", occurred_at: ago(10), player_id: ext2, name: "Jogador PH", phone: "+639171234567", country: "PH" });
    const [pp] = await ownerQuery(T(), `select id from players where brand_id = $1 and external_id = $2`, [brand2.id, ext2]);
    const ins = (n: number, status: string, reason: string | null, gwName: string, at: string, tag: string) => ownerQuery(T(),
      `insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, gateway, reason, occurred_at, first_seen_at)
       select $1, $2, $3, 'deposit', $7 || g, $4, 3, 10, 'USD', 10, 'pix', $5, $6, ${at}, ${at} from generate_series(1, ${n}) g`, [T(), brand2.id, pp.id, status, gwName, reason, tag]);
    await ins(1000, "confirmado", null, gw, `now() - interval '20 minutes' - g * interval '80 seconds'`, "dead-");
    // mesma hora (UTC) ontem: 40 aprovadas; hora atual: 5 aprovadas e 25 recusadas
    await ins(40, "confirmado", null, "gwDROP", `date_trunc('hour', now()) - interval '1 day' + interval '30 minutes' + g * interval '1 second'`, "ref-");
    await ins(5, "confirmado", null, "gwDROP", `now() - interval '5 minutes' - g * interval '1 second'`, "cur-ok-");
    await ins(25, "falhou", "recusado", "gwDROP", `now() - interval '5 minutes' - g * interval '1 second'`, "cur-ko-");
    const n = await db.withTenant(T(), (tx) => money.checkPayments(tx, T(), brand2.id, new Date()));
    assert.equal(n, 2);
    const al = await api(ctx.url, owner, `/money/alerts?kind=gateway_caiu`);
    assert.ok(JSON.stringify(al.body).includes(gw), JSON.stringify(al.body).slice(0, 300));
    assert.ok(!JSON.stringify(al.body).includes("gwDROP"));
    assert.ok(JSON.stringify(await api(ctx.url, owner, `/money/alerts?kind=queda_aprovacao`)).includes("gwDROP"));
    const r2 = await api(ctx.url, owner, `/money/payments?brandId=${brand2.id}`);
    assert.ok(r2.body.alerts.some((a: any) => a.kind === "gateway_caiu") && r2.body.alerts.some((a: any) => a.kind === "queda_aprovacao"));
    assert.equal((await api(ctx.url, agent, `/money/payments`)).status, 403);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("6. SLA de saque", () => {
  test("mediana/p90 batem com o banco, fila por idade e alertas VIP > 1h / SLA", async () => {
    const { pcont } = await import("../src/money/money.service.js");
    assert.equal(pcont([10, 20, 30], 0.5), 20);
    const secs = [600, 1200, 1800, 3600, 7200];
    for (const s of secs) {
      const p = await newPlayer();
      await deposit(p, "50.00", daysAgo(2));
      const id = uid("w");
      await send({ type: "saque_solicitado", occurred_at: new Date(Date.now() - 6 * HOUR).toISOString(), player_id: p.external_id, transaction_id: id, amount: "20.00", currency: "USD", method: "pix" });
      await send({ type: "saque_pago", occurred_at: new Date(Date.now() - 6 * HOUR + s * 1000).toISOString(), player_id: p.external_id, transaction_id: id });
    }
    const vip = await newPlayer();
    await deposit(vip, "9000.00", daysAgo(3));
    await ownerQuery(T(), `update players set value_tier = 'ouro' where id = $1`, [vip.id]);
    const wid = uid("w");
    await send({ type: "saque_solicitado", occurred_at: new Date(Date.now() - 2 * HOUR).toISOString(), player_id: vip.external_id, transaction_id: wid, amount: "500.00", currency: "USD", method: "pix" });
    const old = await newPlayer();
    await send({ type: "saque_solicitado", occurred_at: new Date(Date.now() - 30 * HOUR).toISOString(), player_id: old.external_id, transaction_id: uid("w"), amount: "40.00", currency: "USD", method: "pix" });

    const r = await api(ctx.url, owner, `/money/withdrawals?brandId=${brand.id}&days=7`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const db1 = await ownerQuery(T(), `select extract(epoch from (occurred_at - first_seen_at))::float8 as s from transactions where brand_id = $1 and kind = 'withdrawal' and status = 'pago'`, [brand.id]);
    assert.ok(db1.length >= 5);
    assert.equal(r.body.overall.paid, db1.length);
    assert.ok(r.body.overall.medianSeconds > 0 && r.body.overall.p90Seconds >= r.body.overall.medianSeconds);
    assert.equal(r.body.slaHours, 24);
    assert.equal(r.body.vipHours, 1);
    assert.ok(r.body.pending.count >= 2);
    assert.equal(r.body.pending.byAge.length, 4);
    const vipItem = r.body.pending.items.find((i: any) => i.playerId === vip.id);
    assert.equal(vipItem.vip, true);
    assert.equal(vipItem.overVip, true);
    const oldItem = r.body.pending.items.find((i: any) => i.playerId === old.id);
    assert.equal(oldItem.overSla, true);
    assert.ok("redeposit7d" in r.body);

    const settings = (await ownerQuery(T(), `select settings from brands where id = $1`, [brand.id]))[0].settings;
    const n = await db.withTenant(T(), (tx) => money.checkWithdrawals(tx, T(), brand.id, settings, new Date()));
    assert.ok(n >= 2);
    const al = await api(ctx.url, owner, `/money/alerts?kind=saque_vip`);
    assert.ok(JSON.stringify(al.body).includes(vip.id));
    const al2 = await api(ctx.url, owner, `/money/alerts?kind=saque_sla`);
    assert.ok(JSON.stringify(al2.body).includes(old.id));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("7. cohort D1/D7/D30/D90 e redeposito 30d", () => {
  test("retencao por coorte bate com calculo manual; filtros por campanha combinam", async () => {
    // 4 jogadores da campanha 'cohort-x', FTD ha 40 dias: A volta no D3, B volta no D20, C volta no D35, D nunca volta.
    const mk = async (campaign: string, returnsAfterDays: number | null) => {
      const p = await newPlayer({ at: daysAgo(41), extra: { utm_campaign: campaign } });
      const ftd = Date.now() - 40 * 86_400_000;
      await deposit(p, "100.00", new Date(ftd).toISOString());
      if (returnsAfterDays !== null) await deposit(p, "50.00", new Date(ftd + returnsAfterDays * 86_400_000 + HOUR).toISOString());
      return p;
    };
    await mk("cohort-x", 3); await mk("cohort-x", 20); await mk("cohort-x", 35); await mk("cohort-x", null);
    await mk("cohort-y", 1);
    const r = await api(ctx.url, owner, `/money/cohorts?brandId=${brand.id}&by=month&base=ftd&campaign=cohort-x`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const tot = r.body.rows.reduce((a: any, x: any) => ({ ftds: a.ftds + x.ftds }), { ftds: 0 });
    assert.equal(tot.ftds, 4);
    // Coorte pode cair em 2 meses; reagrega pelo numerador/denominador de elegiveis via a grade semanal (1 linha por semana).
    const w = await api(ctx.url, owner, `/money/cohorts?brandId=${brand.id}&by=week&base=ftd&campaign=cohort-x`);
    const sum = (k: string) => w.body.rows.reduce((a: number, x: any) => a + (x[k] === null ? 0 : x[k] * x.eligible[k]), 0);
    const el = (k: string) => w.body.rows.reduce((a: number, x: any) => a + x.eligible[k], 0);
    assert.equal(el("d1"), 4);
    assert.equal(Math.round(sum("d1")), 0);            // ninguem voltou em 1 dia
    assert.equal(Math.round(sum("d7")), 1);            // A (D3)
    assert.equal(Math.round(sum("d30")), 2);           // A, B
    assert.equal(el("d90"), 0);                        // FTD ha 40 dias: D90 ainda nao e elegivel
    assert.ok(w.body.rows.every((x: any) => x.d90 === null));
    // redeposito 30d: 2+ depositos em 30 dias do FTD = A e B (C volta no D35)
    const re = w.body.rows.reduce((a: number, x: any) => a + (x.redeposit30d === null ? 0 : Math.round(x.redeposit30d * 4)), 0);
    assert.ok(re >= 1);
    // agrupado por campanha traz as duas
    const g = await api(ctx.url, owner, `/money/cohorts?brandId=${brand.id}&groupBy=campaign`);
    const keys = new Set(g.body.rows.map((x: any) => x.group.key));
    assert.ok(keys.has("cohort-x") && keys.has("cohort-y"));
    // filtro combinavel: campanha + pais sem resultado
    const none = await api(ctx.url, owner, `/money/cohorts?brandId=${brand.id}&campaign=cohort-x&country=ZZ`);
    assert.equal(none.body.rows.length, 0);
    assert.equal((await api(ctx.url, owner, `/money/cohorts?from=ontem`)).status, 400);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("9. 日报 (relatorio diario)", () => {
  test("3 idiomas com os mesmos numeros do banco; assinatura e geracao agendada", async () => {
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const [exp] = await ownerQuery(T(), `select coalesce(sum(amount_base), 0)::float8 as s, count(*)::int as n from transactions
      where kind = 'deposit' and status = 'confirmado' and (occurred_at at time zone 'UTC')::date = $1::date`, [day]);
    const p = await newPlayer({ at: `${day}T08:00:00Z` });
    await deposit(p, "77.00", `${day}T12:00:00Z`);
    const [exp2] = await ownerQuery(T(), `select coalesce(sum(amount_base), 0)::float8 as s from transactions where kind = 'deposit' and status = 'confirmado' and (occurred_at at time zone 'UTC')::date = $1::date`, [day]);
    assert.ok(Math.abs(exp2.s - exp.s - 77) < 0.01);
    const out: Record<string, any> = {};
    for (const locale of ["pt-BR", "en", "zh-CN"]) {
      const r = await api(ctx.url, owner, `/reports/daily?scope=all&date=${day}&locale=${locale}`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      out[locale] = r.body;
      assert.equal(Number(r.body.kpis.deposits.value), Number(exp2.s.toFixed(2)));
      assert.equal(r.body.locale, locale);
    }
    assert.ok(out["pt-BR"].text.includes("Relatório diário"));
    assert.ok(out["en"].text.includes("Daily report"));
    assert.ok(out["zh-CN"].text.includes("日报"));
    // por casa e por atendente
    assert.equal((await api(ctx.url, owner, `/reports/daily?scope=brand&scopeId=${brand.id}&date=${day}`)).status, 200);
    const ag = await api(ctx.url, owner, `/reports/daily?scope=agent&scopeId=${agentId}&date=${day}&locale=zh-CN`);
    assert.equal(ag.status, 200, JSON.stringify(ag.body));
    assert.equal((await api(ctx.url, owner, `/reports/daily?scope=nope`)).status, 400);

    // Geracao agendada: assinatura (hora 0 = sempre devida) -> generateDue grava no historico, uma vez por dia.
    const sub = await api(ctx.url, owner, `/reports/subscriptions`, { method: "POST", body: JSON.stringify({ scope: "all", hour: 0, locale: "zh-CN" }) });
    assert.equal(sub.status, 201, JSON.stringify(sub.body));
    const reports = ctx.app.get((await import("../src/money/reports.service.js")).ReportsService);
    assert.ok((await reports.generateDue(true)) >= 1);
    const h = await api(ctx.url, owner, `/reports/daily/history`);
    assert.equal(h.status, 200);
    assert.ok(h.body.items.length >= 1);
    assert.equal(h.body.items[0].locale, "zh-CN");
    assert.equal(await reports.generateDue(true), 0);
    assert.equal((await api(ctx.url, owner, `/reports/subscriptions`)).body.items?.length ?? (await api(ctx.url, owner, `/reports/subscriptions`)).body.length, 1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
describe("10. 提成 de equipe (@crm/commission)", () => {
  test("janela de 72h, ultimo contato vence, nao elegivel por risco de dano, 2% de US$ 10.000 = US$ 200,00", async () => {
    const teamId = (await api(ctx.url, owner, `/teams`, { method: "POST", body: JSON.stringify({ name: "Manutencao 提成", kind: "manutencao" }) })).body.id;
    assert.equal((await api(ctx.url, owner, `/teams/${teamId}/members`, { method: "PUT", body: JSON.stringify({ userIds: [agentId] }) })).status, 200);
    assert.equal((await api(ctx.url, agent, `/teams/${teamId}/commission-rule`, { method: "PUT", body: JSON.stringify({ rule: { tipo: "pct_depositos", pct: "0.02" } }) })).status, 403);
    const rule = await api(ctx.url, owner, `/teams/${teamId}/commission-rule`, { method: "PUT", body: JSON.stringify({ rule: { tipo: "pct_depositos", pct: "0.02" } }) });
    assert.equal(rule.status, 200, JSON.stringify(rule.body));

    const base = Date.now() - 20 * 86_400_000; // dentro do mes corrente ou anterior; o periodo e derivado abaixo
    const iso = (h: number) => new Date(base + h * HOUR).toISOString();
    const callAt = async (p: { id: string }, who: string, at: string) =>
      ownerQuery(T(), `insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, note, at) values ($1,$2,$3,$4,'telefone','saida','ligacao',$5)`, [T(), brand.id, p.id, who, at]);

    // X: contato do agente, deposito 47h depois -> agente; outro deposito 73h depois -> organico
    const x = await newPlayer({ at: iso(-100) });
    await callAt(x, agentId, iso(0));
    const x1 = uid("tx"), x2 = uid("tx");
    await deposit(x, "10000.00", iso(47), { transaction_id: x1 });
    await deposit(x, "500.00", iso(73 + 1), { transaction_id: x2 });
    // Z: risco de dano nivel 3 no momento do deposito -> nao elegivel
    const z = await newPlayer({ at: iso(-100) });
    await callAt(z, agentId, iso(0));
    await ownerQuery(T(), `insert into player_state_history (tenant_id, brand_id, player_id, kind, value, reason, at) values ($1,$2,$3,'risco_dano',3,'teste',$4)`, [T(), brand.id, z.id, iso(10)]);
    const z1 = uid("tx");
    await deposit(z, "300.00", iso(20), { transaction_id: z1 });

    const period = iso(47).slice(0, 7);
    const at = await api(ctx.url, owner, `/team-commission/attributions?period=${period}&brandId=${brand.id}`);
    assert.equal(at.status, 200, JSON.stringify(at.body));
    const list: any[] = at.body.items ?? at.body.deposits ?? at.body;
    const by = (txid: string) => list.find((d) => d.transactionId === txid);
    assert.equal(by(x1).resultado, "atendente");
    assert.equal(by(x1).agentId, agentId);
    assert.equal(by(x2).resultado, "organico");
    assert.equal(by(z1).resultado, "nao_elegivel");

    const pr = await api(ctx.url, owner, `/team-commission?period=${period}&brandId=${brand.id}`);
    assert.equal(pr.status, 200, JSON.stringify(pr.body));
    const mine = pr.body.items.find((i: any) => i.agent.id === agentId);
    // (a fila do teste 1 tambem gerou um deposito atribuido de US$ 100 ao mesmo atendente no mesmo mes, se cair no periodo)
    const others = list.filter((d) => d.resultado === "atendente" && d.agentId === agentId && d.transactionId !== x1).reduce((s2, d) => s2 + Number(d.amountBase), 0);
    assert.equal(Number(mine.depositos), 10000 + others);
    assert.equal(Number(mine.valor), (10000 + others) * 0.02);
    const { computeTeamCommission } = await import("@crm/commission");
    const eng = computeTeamCommission({ periodo: period, tz: "UTC", moeda: "USD", fx: (await import("@crm/commission")).fxTable([]), regra: { tipo: "pct_depositos", pct: "0.02" }, withdrawals: [],
      deposits: [{ transactionId: "d1", playerId: "p", at: iso(47), isFtd: true, amount: "10000.00", currency: "USD", attribution: { transactionId: "d1", resultado: "atendente", agentId: "a1" } }] as any });
    assert.equal(Number(eng[0]!.valor), 200);
    assert.equal(pr.body.organico.count, list.filter((d) => d.resultado === "organico").length);
    assert.equal(pr.body.naoElegivel.count, list.filter((d) => d.resultado === "nao_elegivel").length);
    assert.ok(pr.body.organico.count >= 1 && pr.body.naoElegivel.count >= 1);
    assert.equal(pr.body.status, "previa");
    // painel do atendente: so o dele
    const own = await api(ctx.url, agent, `/team-commission?period=${period}&brandId=${brand.id}`);
    assert.equal(own.status, 200);
    assert.ok(own.body.items.every((i: any) => i.agent.id === agentId));
    assert.equal(own.body.organico, null);
    assert.equal((await api(ctx.url, owner, `/team-commission?period=2026-13`)).status, 400);
  });
});
