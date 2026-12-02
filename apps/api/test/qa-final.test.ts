/** QA final v1.0: checksum de migracoes, concentracao, fila do gerente, origens, relatorio, alertas, feed ao vivo e seed de demonstracao. */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, daysAgo, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let owner: string;
let brand: { id: string; name: string; publicKey: string; secret: string; currency: string };
let seq = 5000;
const T = () => ctx.a.tenantId;

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  owner = await login(ctx.url, o.email, o.password);
  brand = ctx.a.brands.find((b) => b.currency === "USD")!;
});
after(async () => { await ctx.close(); });

const send = (body: Record<string, unknown>) => sendEvents(ctx.url, brand, { event_id: uid(), ...body });
async function newPlayer() {
  const ext = uid("qa");
  await send({ type: "cadastro", occurred_at: ago(10), player_id: ext, name: "Jogador QA", phone: `+1212556${String(seq++).padStart(4, "0")}`, country: "US" });
  const [p] = await ownerQuery(T(), `select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return p as { id: string; external_id: string };
}
const deposit = (p: { external_id: string }, amount: string, at: string) =>
  send({ type: "deposito", occurred_at: at, player_id: p.external_id, transaction_id: uid("tx"), amount, currency: "USD" });

describe("1. checksum das migracoes", () => {
  test("checksum gravado; arquivo ja aplicado que mudou faz o migrate falhar com mensagem clara", async () => {
    const { runMigrations, migrationChecksum } = await import("../src/scripts/migrate.js");
    const { default: pg } = await import("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await c.connect();
    try {
      const r = await c.query(`select name, checksum from _migrations where name like '0001%'`);
      assert.match(r.rows[0].checksum, /^[0-9a-f]{64}$/);
      assert.equal(migrationChecksum("a\r\nb"), migrationChecksum("a\nb"));
      assert.deepEqual(await runMigrations(process.env.DATABASE_OWNER_URL, false), []); // sem mudanca: ok
      const orig = r.rows[0].checksum;
      await c.query(`update _migrations set checksum = 'adulterado' where name like '0001%'`);
      await assert.rejects(runMigrations(process.env.DATABASE_OWNER_URL, false), /0001_init\.sql ja foi aplicada.*mudou/);
      await c.query(`update _migrations set checksum = $1 where name like '0001%'`, [orig]);
      assert.deepEqual(await runMigrations(process.env.DATABASE_OWNER_URL, false), []);
    } finally {
      await c.end();
    }
  });
});

describe("2. concentracao com numeros conhecidos", () => {
  test("top 10/50/100 em fracao 0..1, valores em moeda base e curva entre 0 e 1", async () => {
    const big = await newPlayer();
    await deposit(big, "1000.00", daysAgo(2));
    for (let i = 0; i < 11; i++) await deposit(await newPlayer(), "100.00", daysAgo(3)); // total 2100; top10 = 1000 + 9x100
    const r = await api(ctx.url, owner, `/money/concentration?brandId=${brand.id}&days=30`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.players, 12);
    assert.equal(r.body.totalDepositsBase, "2100.00");
    assert.equal(r.body.top10.depositos, 0.9048); // 1900 / 2100
    assert.equal(r.body.top10.depositosBase, "1900.00");
    assert.equal(r.body.top50.depositos, 1);
    assert.equal(r.body.top100.depositos, 1);
    assert.equal(r.body.top1pct.players, 1);
    assert.equal(r.body.top1pct.depositos, 0.4762); // 1000 / 2100
    for (const p of r.body.curve) {
      assert.ok(p.playersPct > 0 && p.playersPct <= 1 && p.depositsPct >= 0 && p.depositsPct <= 1, JSON.stringify(p));
    }
    const last = r.body.curve[r.body.curve.length - 1];
    assert.equal(last.playersPct, 1);
    assert.equal(last.depositsPct, 1);
  });
});

describe("3. fila do dia do gerente", () => {
  test("baleia esfriando sem responsavel aparece na fila do dono (gerada ao pedir) e some da do atendente sem carteira", async () => {
    const whale = await newPlayer();
    await deposit(whale, "50000.00", daysAgo(3));
    await send({ type: "resumo_apostas", occurred_at: ago(30), player_id: whale.external_id, date: new Date().toISOString().slice(0, 10), bets_count: 50, stake: "60000.00", payout: "20000.00", currency: "USD" });
    await ownerQuery(T(), `update players set temperature = 'frio', value_tier = 'ouro', revenue_at_risk_base = 9000, risk_score = 70 where id = $1`, [whale.id]);
    assert.equal((await ownerQuery(T(), `select count(*)::int as n from queue_days`))[0].n, 0);
    const q = await api(ctx.url, owner, `/queue`);
    assert.equal(q.status, 200, JSON.stringify(q.body));
    assert.ok(q.body.total > 0, JSON.stringify(q.body).slice(0, 400));
    const s1 = q.body.sections.find((s: any) => s.section === 1);
    assert.ok(s1.items.some((i: any) => i.player.id === whale.id), JSON.stringify(s1).slice(0, 400));
    assert.equal((await ownerQuery(T(), `select count(*)::int as n from queue_days`))[0].n, 1); // gerou e gravou
  });
});

describe("4. melhores origens por dinheiro", () => {
  test("ordena pelo valor depositado (numerico), nao pelo texto", async () => {
    const a = await newPlayer(), b = await newPlayer();
    await ownerQuery(T(), `update players set source_type = 'influencer', source_label = 'PEQUENA', total_deposited_base = 893, deposit_count = 1 where id = $1`, [a.id]);
    await ownerQuery(T(), `update players set source_type = 'influencer', source_label = 'GRANDE', total_deposited_base = 5700, deposit_count = 1 where id = $1`, [b.id]);
    const d = await api(ctx.url, owner, `/dashboard/summary?brandId=${brand.id}`);
    assert.equal(d.status, 200);
    const labels = d.body.topSources.map((s: any) => s.label);
    assert.ok(labels.indexOf("GRANDE") >= 0 && labels.indexOf("GRANDE") < labels.indexOf("PEQUENA"), JSON.stringify(d.body.topSources));
    const vals = d.body.topSources.map((s: any) => Number(s.depositedBase));
    assert.deepEqual(vals, [...vals].sort((x, y) => y - x));
  });
});

describe("5. relatorio diario, alertas e feed ao vivo", () => {
  test("variacao percentual com base zero/negativa e null", async () => {
    const { pct } = await import("../src/money/reports.service.js");
    assert.equal(pct(10, 0), null);
    assert.equal(pct(-5, 100), null);
    assert.equal(pct(10, -3), null);
    assert.equal(pct(150, 100), 50);
    assert.equal(pct(0, 100), -100);
  });

  test("brandId selecionado vira escopo casa (rotulo e texto citam a casa) e a data e ISO", async () => {
    const day = new Date().toISOString().slice(0, 10);
    const r = await api(ctx.url, owner, `/reports/daily?scope=all&brandId=${brand.id}&date=${day}&locale=pt-BR`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.scope, "brand");
    assert.equal(r.body.scopeLabel, brand.name);
    assert.match(r.body.text, new RegExp(brand.name));
    assert.doesNotMatch(r.body.text.split("\n")[0], /todas as casas/);
    assert.equal(r.body.date, day);
    const all = await api(ctx.url, owner, `/reports/daily?scope=all&date=${day}`);
    assert.equal(all.body.scope, "all");
  });

  test("alertas trazem code + params para o painel traduzir", async () => {
    await ownerQuery(T(), `insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values ($1,$2,'gateway_caiu','gw:1','{"gateway":"pixpay"}'::jsonb, now())`, [T(), brand.id]);
    await ownerQuery(T(), `insert into money_alerts (tenant_id, brand_id, kind, dedup_key, details, at) values ($1,$2,'queda_aprovacao','gw:2','{"gateway":"pixpay","approvalRate":0.61,"sameHour7d":0.9}'::jsonb, now())`, [T(), brand.id]);
    const r = await api(ctx.url, owner, `/money/alerts?brandId=${brand.id}`);
    const g = r.body.items.find((a: any) => a.kind === "gateway_caiu");
    assert.deepEqual([g.code, g.params.gateway], ["gateway_down", "pixpay"]);
    const q = r.body.items.find((a: any) => a.kind === "queda_aprovacao");
    assert.deepEqual([q.code, q.params.rate, q.params.expected], ["approval_drop", 61, 90]);
  });

  test("evento WS so marca depositConfirmed quando o deposito foi confirmado, e o card traz o total gravado", async () => {
    const { RealtimeService } = await import("../src/realtime/realtime.service.js");
    const rt = ctx.app.get(RealtimeService);
    const got: any[] = [];
    const orig = rt.emit.bind(rt);
    rt.emit = (t: string, b: string, m: any) => { got.push(m); return orig(t, b, m); };
    try {
      const p = await newPlayer();
      await send({ type: "deposito_iniciado", occurred_at: ago(5), player_id: p.external_id, transaction_id: uid("tx"), amount: "30.00", currency: "USD" });
      const ini = got.filter((m) => m.type === "player.updated" && m.card.externalId === p.external_id).pop();
      assert.ok(ini);
      assert.equal(ini.depositConfirmed, false);
      assert.equal(Number(ini.card.totalDeposited.amount), 0);
      await deposit(p, "42.50", ago(2));
      const ok = got.filter((m) => m.type === "player.updated" && m.card.externalId === p.external_id).pop();
      assert.equal(ok.depositConfirmed, true);
      assert.equal(ok.card.totalDeposited.amount, "42.50");
    } finally {
      rt.emit = orig;
    }
  });
});

describe("6. seed de demonstracao completo", () => {
  test("Fases 2 e 3 preenchidas; ref_id iguais aos do simulador; evento com ref_id vincula o influenciador", async () => {
    const { seed } = await import("../src/scripts/seed.js");
    const s = await seed(process.env.DATABASE_OWNER_URL, { quiet: true, writeFile: false, tenantName: "Tenant Demo Completo", emailDomain: "demo-full.test", demo: true });
    const t = s.tenantId, b = s.brands[0]!.id;
    assert.deepEqual(
      { name: s.brands[0]!.name, currency: s.brands[0]!.currency, timezone: s.brands[0]!.timezone, country: s.brands[0]!.country },
      { name: "Casa Colômbia", currency: "COP", timezone: "America/Bogota", country: "CO" },
    );
    const n = async (table: string, extra = "") => (await ownerQuery(t, `select count(*)::int as n from ${table} where brand_id = $1 ${extra}`, [b]))[0].n;
    assert.equal(await n("wa_accounts", "and provider = 'simulated' and status = 'connected' and enabled"), 1);
    assert.equal(await n("message_templates"), 3);
    for (const l of ["pt-BR", "en", "zh-CN"]) assert.equal((await ownerQuery(t, `select count(*)::int as n from message_templates where body ? $1`, [l]))[0].n, 3);
    assert.equal(await n("bonus_catalog"), 3);
    assert.equal(await n("journeys", "and status = 'ativa' and active_version = 1"), 3);
    assert.equal((await ownerQuery(t, `select count(*)::int as n from journey_versions`))[0].n, 3);
    assert.equal(await n("campaigns", "and status = 'concluida' and control_pct > 0"), 1);
    const grp = await ownerQuery(t, `select grp, count(*)::int as n from campaign_recipients group by 1 order by 1`);
    assert.deepEqual(grp.map((g) => [g.grp, g.n]), [["controle", 4], ["teste", 16]]);
    const teams = await ownerQuery(t, `select kind, (select count(*)::int from team_members m where m.team_id = teams.id) as n from teams order by kind`);
    assert.deepEqual(teams.map((x) => x.kind), ["conversao", "manutencao"]);
    assert.ok(teams.every((x) => x.n >= 1));
    assert.equal((await ownerQuery(t, `select count(*)::int as n from influencers where brand_id = $1 and ref_id in ('INF-0001','INF-0002','INF-0003','INF-0004')`, [b]))[0].n, 4);
    const deals = await ownerQuery(t, `select terms from influencer_deals`);
    assert.ok(deals.some((d) => d.terms.fixo) && deals.some((d) => d.terms.cpa));
    assert.equal((await ownerQuery(t, `select provider, enabled from meta_pixel_config where brand_id = $1`, [b]))[0].provider, "simulated");

    // as telas leem: relatorio da campanha tem numeros e o cadastro com ref_id do simulador vincula o influenciador
    const o = s.users.find((u) => u.role === "owner")!;
    const cookie = await login(ctx.url, o.email, o.password);
    const camp = (await ownerQuery(t, `select id from campaigns limit 1`))[0].id;
    const rep = await api(ctx.url, cookie, `/campaigns/${camp}/report`);
    assert.equal(rep.status, 200, JSON.stringify(rep.body));
    assert.equal(rep.body.test.players, 16);
    assert.equal(rep.body.control.players, 4);
    assert.ok(Number(rep.body.test.depositedBase) > 0 && rep.body.upliftPp !== null);
    const key = { publicKey: s.brands[0]!.publicKey, secret: s.brands[0]!.secret };
    const ext = uid("sim");
    const r = await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: ext, name: "Via Simulador", ref_id: "INF-0001", utm_source: "influencer", country: "CO", phone: "+573001234567" });
    assert.ok(r.status === 200 || r.status === 202, JSON.stringify(r.body));
    const linked = await ownerQuery(t, `select i.ref_id from players p join influencers i on i.id = p.influencer_id where p.external_id = $1`, [ext]);
    assert.deepEqual(linked.map((x) => x.ref_id), ["INF-0001"]);
  });
});
