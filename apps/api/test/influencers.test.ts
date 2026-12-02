/**
 * Fase 3 — influenciadores (lado API): cadastro e ref_id, vinculo (primeiro vale; fila de ref_id desconhecido; retroativo),
 * links com sub-ID/cupom/encurtador, acordos calculados pelo @crm/commission, periodo fechado imutavel com hash e ajuste
 * no periodo seguinte, extrato (pendente -> aprovado -> pago; contestado) + CSV, ranking, Kanban filtrado, selo e fraude.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let manager: string;
let brand: { id: string; publicKey: string; secret: string };
let P0: string; // mes passado (fechavel)
let P_1: string; // retrasado
let P1: string; // mes corrente (aberto)
const ids: Record<string, string> = {};

const pad = (n: number) => String(n).padStart(2, "0");
function months() {
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(new Date());
  const [y, m] = local.split("-").map(Number) as [number, number];
  const prev = (yy: number, mm: number) => (mm === 1 ? [yy - 1, 12] : [yy, mm - 1]) as [number, number];
  const [y0, m0] = prev(y, m);
  const [y1, m1] = prev(y0, m0);
  return { P1: `${y}-${pad(m)}`, P0: `${y0}-${pad(m0)}`, P_1: `${y1}-${pad(m1)}` };
}
const at = (p: string, d: number, h = 15) => `${p}-${pad(d)}T${pad(h)}:00:00Z`;
const send = (ev: Record<string, unknown>) => sendEvents(ctx.url, brand, { event_id: uid(), ...ev });
const post = (cookie: string, path: string, body: unknown = {}) => api(ctx.url, cookie, path, { method: "POST", body: JSON.stringify(body) });
const patch = (cookie: string, path: string, body: unknown) => api(ctx.url, cookie, path, { method: "PATCH", body: JSON.stringify(body) });
const playerOf = async (ext: string) => (await ownerQuery(ctx.a.tenantId, `select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]))[0];

before(async () => {
  ctx = await setup();
  await ownerQuery(ctx.a.tenantId, `update brands set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{links}', '{"allowedDomains":["casa.example"]}'::jsonb)`); // F3-5
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  const { hashPassword } = await import("../src/auth/auth.service.js");
  await ownerQuery(ctx.a.tenantId, `insert into users (tenant_id, name, email, password_hash, role, locale) values ($1, 'Gestor', 'gestor@a.test', $2, 'manager', 'pt-BR')`, [ctx.a.tenantId, await hashPassword("senha-do-gestor-123")]);
  manager = await login(ctx.url, "gestor@a.test", "senha-do-gestor-123");
  brand = ctx.a.brands[2]!; // Golden Vegas: USD, America/New_York
  ({ P0, P_1, P1 } = months());
});
after(async () => ctx?.close());

describe("influenciadores", () => {
  test("cadastro: ref_id automatico, hierarquia de 2 niveis sem ciclo, permissoes", async () => {
    assert.equal((await api(ctx.url, agent, `/influencers`)).status, 403, "atendente nao ve influenciadores");
    const ana = await post(owner, `/influencers`, {
      brandId: brand.id, name: "Ana Influencer", socials: [{ network: "instagram", handle: "@ana" }], contact: "+5511999990000",
      deal: { startsOn: P_1, currency: "USD", terms: { revshare: { pct: "0.30", carry: true }, cpa: { valor: "50", minDepositosValor: "30", minApostaValida: "50", carenciaDias: 14 }, overridePct: "0.10" } },
    });
    assert.equal(ana.status, 201, JSON.stringify(ana.body));
    assert.equal(ana.body.refId, "INF-0001");
    assert.equal(ana.body.currentDeal.version, 1);
    assert.equal(ana.body.contact, undefined, "contato nao volta na criacao");
    ids.ana = ana.body.id;
    const [row] = await ownerQuery(ctx.a.tenantId, `select contact_enc from influencers where id = $1`, [ids.ana]);
    assert.match(row.contact_enc, /^v1\./, "contato criptografado");
    const bia = await post(manager, `/influencers`, { brandId: brand.id, name: "Bia Sub", refId: "BIA", parentId: ids.ana, deal: { startsOn: P0, currency: "USD", terms: { revshare: { pct: "0.30" } } } });
    assert.equal(bia.status, 201, JSON.stringify(bia.body));
    ids.bia = bia.body.id;
    assert.equal((await post(owner, `/influencers`, { brandId: brand.id, name: "Dup", refId: "bia" })).body.error.code, "ref_id_taken");
    assert.equal((await post(owner, `/influencers`, { brandId: brand.id, name: "Ponto", refId: "A.B" })).status, 400, "ref_id sem ponto");
    const cyc = await patch(owner, `/influencers/${ids.ana}`, { parentId: ids.bia });
    assert.equal(cyc.status, 400);
    assert.equal(cyc.body.error.code, "hierarchy_cycle");
    const deep = await post(owner, `/influencers`, { brandId: brand.id, name: "Neto", parentId: ids.bia });
    assert.equal(deep.body.error.code, "hierarchy_depth");
    const got = await api(ctx.url, owner, `/influencers/${ids.ana}`);
    assert.equal(got.body.contact, "+5511999990000");
    assert.deepEqual(got.body.children.map((c: any) => c.refId), ["BIA"]);
  });

  test("vinculo: primeiro vale; ref_id desconhecido vai para a fila e e religado ao cadastrar; troca antes do FTD so com a opcao", async () => {
    await send({ type: "cadastro", occurred_at: at(P0, 1), player_id: "u-zed", ref_id: "ZED.stories" });
    let unk = (await api(ctx.url, owner, `/influencers/unknown-refs?brandId=${brand.id}`)).body;
    assert.deepEqual(unk.map((x: any) => [x.refId, x.players]), [["ZED", 1]]);
    await send({ type: "cadastro", occurred_at: at(P0, 1), player_id: "p-first", ref_id: "INF-0001.insta" });
    await send({ type: "atualizacao_jogador", occurred_at: at(P0, 2), player_id: "p-first", ref_id: "BIA" });
    let p = await playerOf("p-first");
    assert.equal(p.influencer_id, ids.ana);
    assert.equal(p.ref_sub, "insta");
    assert.equal(p.source_type, "influencer");
    // Cadastro do ZED religa retroativamente
    const zed = await post(owner, `/influencers`, { brandId: brand.id, name: "Zed", refId: "ZED", deal: { startsOn: P0, currency: "USD", terms: { cpa: { valor: "20", carenciaDias: 0 } } } });
    assert.equal(zed.status, 201);
    assert.equal(zed.body.retroLinked, 1);
    ids.zed = zed.body.id;
    assert.equal((await playerOf("u-zed")).influencer_id, ids.zed);
    unk = (await api(ctx.url, owner, `/influencers/unknown-refs?brandId=${brand.id}`)).body;
    assert.equal(unk.length, 0);
    // Opcao da casa: troca por atualizacao antes do 1o deposito (auditada); depois do deposito, nunca.
    assert.equal((await patch(owner, `/brands/${brand.id}`, { settings: { influencers: { allowSwitchBeforeFtd: true } } })).status, 200);
    await send({ type: "atualizacao_jogador", occurred_at: at(P0, 3), player_id: "p-first", ref_id: "BIA" });
    p = await playerOf("p-first");
    assert.equal(p.influencer_id, ids.bia);
    const [aud] = await ownerQuery(ctx.a.tenantId, `select details from audit_log where action = 'influencer.player_switch' and target_id = $1`, [p.id]);
    assert.equal(aud.details.from, "INF-0001");
    await send({ type: "deposito", occurred_at: at(P0, 3, 16), player_id: "p-first", transaction_id: uid("t"), amount: "5.00", currency: "USD" });
    await send({ type: "atualizacao_jogador", occurred_at: at(P0, 4), player_id: "p-first", ref_id: "INF-0001" });
    assert.equal((await playerOf("p-first")).influencer_id, ids.bia, "depois do FTD o vinculo nao muda");
    await patch(owner, `/brands/${brand.id}`, { settings: { influencers: { allowSwitchBeforeFtd: false } } });
    // Correcao manual depois do FTD: gestor nao pode; dono pode (auditado)
    const denied = await post(manager, `/players/${p.id}/influencer`, { influencerId: ids.ana, reason: "corrigir indicacao" });
    assert.equal(denied.body.error.code, "relink_after_ftd");
    const ok = await post(owner, `/players/${p.id}/influencer`, { influencerId: ids.ana, subId: "insta", reason: "corrigir indicacao" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await playerOf("p-first")).influencer_id, ids.ana);
    const [rl] = await ownerQuery(ctx.a.tenantId, `select details from audit_log where action = 'influencer.player_relink'`);
    assert.equal(rl.details.afterFtd, true);
  });

  test("links: ref + sub no destino, cupom liga o jogador, encurtador conta clique (hash do IP + pais)", async () => {
    const l = await post(owner, `/influencers/${ids.ana}/links`, { subId: "youtube-nov", baseUrl: "https://casa.example/cadastro?lang=pt", coupon: "ANA10" });
    assert.equal(l.status, 201, JSON.stringify(l.body));
    const u = new URL(l.body.url);
    assert.equal(u.searchParams.get("ref"), "INF-0001");
    assert.equal(u.searchParams.get("sub"), "youtube-nov");
    assert.equal(u.searchParams.get("lang"), "pt");
    const code = l.body.shortUrl.split("/r/")[1];
    const t0 = Date.now();
    const click = await fetch(ctx.url.replace("/api/v1", "") + `/r/${code}`, { redirect: "manual", headers: { "cf-ipcountry": "br" } });
    assert.ok(Date.now() - t0 < 300, "redireciona em < 300 ms");
    assert.equal(click.status, 302);
    assert.equal(click.headers.get("location"), l.body.url);
    const [c] = await ownerQuery(ctx.a.tenantId, `select ip_hash, country from link_clicks order by id desc limit 1`);
    assert.equal(c.country, "BR");
    assert.equal(c.ip_hash.length, 32);
    assert.equal((await post(owner, `/influencers/${ids.zed}/links`, { subId: "x", baseUrl: "https://casa.example/", coupon: "ana10" })).body.error.code, "coupon_taken");
    await send({ type: "cadastro", occurred_at: at(P0, 2), player_id: "p-coupon", coupon: "ANA10" });
    const p = await playerOf("p-coupon");
    assert.equal(p.influencer_id, ids.ana);
    assert.equal(p.ref_sub, "youtube-nov");
    const links = (await api(ctx.url, owner, `/influencers/${ids.ana}/links`)).body;
    assert.deepEqual(links.map((x: any) => [x.subId, x.clicks, x.players]), [["youtube-nov", 1, 1]]);
  });

  test("Kanban filtrado pelo influenciador (id ou ref_id) e por sub-ID", async () => {
    const [n] = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from players where influencer_id = $1`, [ids.ana]);
    const board = (await api(ctx.url, owner, `/board?brandId=${brand.id}&influencerId=${ids.ana}`)).body;
    const total = board.columns.reduce((s: number, c: any) => s + c.count, 0);
    assert.equal(total, n.n);
    const list = (await api(ctx.url, owner, `/players?brandId=${brand.id}&influencerId=${ids.ana}&refSub=youtube-nov`)).body;
    assert.deepEqual(list.items.map((x: any) => x.externalId), ["p-coupon"]);
    assert.equal(list.items[0].source.influencerId, ids.ana);
    const byRef = (await api(ctx.url, owner, `/players?brandId=${brand.id}&influencerId=INF-0001`)).body;
    assert.equal(byRef.items.length, n.n);
  });

  test("comissao: previa, fechamento com hash imutavel, override do pai, ajuste no periodo seguinte, status e CSV", async () => {
    // Ana: A qualifica (40 em depositos, aposta valida 1000) -> CPA 50; NGR = 400 - 100 (bonus) - 100 (B) = 200 -> RevShare 60
    await send({ type: "cadastro", occurred_at: at(P0, 2, 12), player_id: "A", ref_id: "INF-0001", phone: "+12025550101", country: "US" });
    await send({ type: "deposito", occurred_at: at(P0, 2, 13), player_id: "A", transaction_id: "tA1", amount: "40.00", currency: "USD" });
    await send({ type: "resumo_apostas", occurred_at: at(P0, 3, 23), player_id: "A", date: `${P0}-03`, bets_count: 10, stake: "1000.00", payout: "600.00", valid_stake: "1000.00", currency: "USD" });
    await send({ type: "bonus_concedido", occurred_at: at(P0, 4), player_id: "A", bonus_grant_id: "g1", amount: "100.00", currency: "USD" });
    await send({ type: "cadastro", occurred_at: at(P0, 2, 12), player_id: "B", ref_id: "INF-0001" });
    await send({ type: "deposito", occurred_at: at(P0, 2, 13), player_id: "B", transaction_id: "tB1", amount: "10.00", currency: "USD" });
    await send({ type: "resumo_apostas", occurred_at: at(P0, 3, 23), player_id: "B", date: `${P0}-03`, bets_count: 3, stake: "500.00", payout: "600.00", currency: "USD" });
    // Bia (filha): NGR 1000 -> 300; Ana recebe override 10% = 30
    await send({ type: "cadastro", occurred_at: at(P0, 5, 12), player_id: "C", ref_id: "BIA" });
    await send({ type: "deposito", occurred_at: at(P0, 5, 13), player_id: "C", transaction_id: "tC1", amount: "100.00", currency: "USD" });
    await send({ type: "resumo_apostas", occurred_at: at(P0, 5, 23), player_id: "C", date: `${P0}-05`, bets_count: 9, stake: "3000.00", payout: "2000.00", currency: "USD" });

    const pv = await api(ctx.url, owner, `/brands/${brand.id}/commission/periods/${P0}`);
    assert.equal(pv.status, 200, JSON.stringify(pv.body));
    assert.equal(pv.body.status, "aberto");
    const byRef = (b: any, ref: string) => b.items.find((x: any) => x.influencer.refId === ref);
    assert.equal(byRef(pv.body, "INF-0001").total, "140.00");
    assert.equal(byRef(pv.body, "BIA").total, "300.00");
    const prevSt = (await api(ctx.url, owner, `/influencers/${ids.ana}/statements/${P0}`)).body;
    assert.equal(prevSt.status, "previa");
    assert.deepEqual(prevSt.lines.map((l: any) => [l.tipo, l.valor]).sort(), [["cpa", "50.00"], ["override", "30.00"], ["revshare", "60.00"]]);
    assert.equal(prevSt.lines.find((l: any) => l.tipo === "cpa").player.externalId, "A");
    assert.equal(prevSt.lines.find((l: any) => l.tipo === "override").child.refId, "BIA");
    const cpaA = prevSt.players.find((x: any) => x.player.externalId === "A");
    assert.equal(cpaA.qualificadoEm, `${P0}-03`);
    assert.equal(cpaA.player.phoneMasked, "+1 ••••••0101", "celular so mascarado");

    // "Com os numeros do mes passado, este acordo pagaria X"
    const dp = await post(owner, `/influencers/${ids.ana}/deals/preview`, { currency: "USD", terms: { revshare: { pct: "0.50" } } });
    assert.equal(dp.status, 200, JSON.stringify(dp.body));
    assert.equal(dp.body.period, P0);
    assert.equal(dp.body.total, "100.00");

    // Fechamento: so quem aprova; periodo corrente nao fecha; fecha P_1 e P0 em ordem
    assert.equal((await post(manager, `/brands/${brand.id}/commission/periods/${P0}/close`)).status, 403);
    assert.equal((await post(owner, `/brands/${brand.id}/commission/periods/${P1}/close`)).body.error.code, "period_not_ended");
    const cl = await post(owner, `/brands/${brand.id}/commission/periods/${P0}/close`);
    assert.equal(cl.status, 200, JSON.stringify(cl.body));
    assert.deepEqual(cl.body.closed.map((c: any) => c.period), [P_1, P0]);
    assert.equal((await post(owner, `/brands/${brand.id}/commission/periods/${P0}/close`)).body.error.code, "period_closed");
    const closed = (await api(ctx.url, owner, `/brands/${brand.id}/commission/periods/${P0}`)).body;
    assert.equal(closed.status, "fechado");
    const anaSt = byRef(closed, "INF-0001");
    assert.equal(anaSt.total, "140.00");
    assert.equal(anaSt.status, "pendente");
    assert.match(anaSt.hash, /^[0-9a-f]{64}$/);
    ids.st = anaSt.id;
    const st = (await api(ctx.url, owner, `/commission/statements/${ids.st}`)).body;
    assert.equal(st.hashOk, true);
    assert.equal(st.number, `${P0}-INF-0001`);
    // Acordo novo dentro de periodo fechado: recusado
    assert.equal((await post(owner, `/influencers/${ids.ana}/deals`, { startsOn: P0, currency: "USD", terms: { revshare: { pct: "0.4" } } })).body.error.code, "period_closed");

    // Snapshot imutavel: nem o dono do banco altera; reprocessar evento nao muda o hash
    await assert.rejects(ownerQuery(ctx.a.tenantId, `update commission_statements set total = 0 where id = $1`, [ids.st]), /imutavel/);
    const [rawDep] = await ownerQuery(ctx.a.tenantId, `select id from events_raw where brand_id = $1 and event_id is not null and type = 'deposito' and player_ext_id = 'A'`, [brand.id]);
    assert.equal((await post(owner, `/brands/${brand.id}/events/${rawDep.id}/reprocess`)).status, 201);
    // Evento atrasado de P0 chega depois do fechamento: P0 nao muda; vira ajuste no periodo aberto
    await send({ type: "resumo_apostas", occurred_at: at(P0, 20, 23), player_id: "A", date: `${P0}-20`, bets_count: 4, stake: "1500.00", payout: "500.00", currency: "USD" });
    const again = (await api(ctx.url, owner, `/commission/statements/${ids.st}`)).body;
    assert.equal(again.hash, st.hash);
    assert.equal(again.total, "140.00");
    const ver = (await api(ctx.url, owner, `/commission/statements/${ids.st}/verify`)).body;
    assert.deepEqual([ver.storedHashOk, ver.matches], [true, true]);
    const cur = (await api(ctx.url, owner, `/influencers/${ids.ana}/statements/${P1}`)).body;
    assert.equal(cur.status, "previa");
    assert.equal(cur.resumo.ajustesNgr, "1000.00");
    assert.deepEqual(cur.ajustesRef, [P0]);
    assert.equal(cur.total, "300.00", "ajuste de NGR +1000 x 30%; CPA de A nao conta de novo");

    // Status: pendente -> aprovado -> contestado -> pendente -> aprovado -> pago
    assert.equal((await post(manager, `/commission/statements/${ids.st}/approve`)).status, 403);
    assert.equal((await post(owner, `/commission/statements/${ids.st}/approve`)).body.status, "aprovado");
    assert.equal((await post(manager, `/commission/statements/${ids.st}/contest`, { comment: "faltou um jogador" })).body.status, "contestado");
    assert.equal((await post(manager, `/commission/statements/${ids.st}/resolve`, { comment: "conferido: correto" })).body.status, "pendente");
    assert.equal((await post(owner, `/commission/statements/${ids.st}/pay`, { method: "pix", reference: "x" })).body.error.code, "invalid_status");
    assert.equal((await post(owner, `/commission/statements/${ids.st}/approve`)).body.status, "aprovado");
    const csvLote = await api(ctx.url, owner, `/brands/${brand.id}/commission/periods/${P0}/payouts.csv`);
    assert.equal(csvLote.status, 200);
    assert.match(csvLote.body, new RegExp(`${P0}-INF-0001`));
    assert.doesNotMatch(csvLote.body, /BIA/, "so extratos aprovados");
    // F3-2: pagamentos paralelos do mesmo extrato aprovado: exatamente um passa (transicao atomica).
    const race = await Promise.all(Array.from({ length: 6 }, () => post(owner, `/commission/statements/${ids.st}/pay`, { method: "pix", reference: "E2E-123" })));
    assert.equal(race.filter((r) => r.status === 200).length, 1, JSON.stringify(race.map((r) => r.status)));
    const paid = race.find((r) => r.status === 200)!;
    // F3-3: crm_app nao escreve direto em extratos/periodos (so pela funcao de fechamento / transicoes validadas).
    const { default: pg } = await import("pg");
    const app = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await app.connect();
    try {
      await app.query("begin");
      await app.query(`select set_config('app.tenant_id', $1, true)`, [ctx.a.tenantId]);
      await assert.rejects(app.query(`insert into commission_periods (tenant_id, brand_id, period, closed_at) values ($1, $2, '2099-01', now())`, [ctx.a.tenantId, brand.id]), /permission denied/i);
      await app.query("rollback");
      await app.query("begin");
      await app.query(`select set_config('app.tenant_id', $1, true)`, [ctx.a.tenantId]);
      await assert.rejects(app.query(`update commission_periods set auto = not auto`), /permission denied/i);
      await app.query("rollback");
    } finally {
      await app.end();
    }
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body.status, "pago");
    assert.equal(paid.body.payment.amount, "140.00");
    assert.deepEqual(paid.body.history.map((h: any) => h.to), ["pendente", "aprovado", "contestado", "pendente", "aprovado", "pago"]);
    assert.equal(paid.body.hash, st.hash, "status muda, snapshot nao");
    const csv = await api(ctx.url, owner, `/commission/statements/${ids.st}/export.csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.body, new RegExp(st.hash));
    assert.match(csv.body, /override/);
    assert.doesNotMatch(csv.body, /12025550101/, "nunca o celular completo");
    const periods = (await api(ctx.url, owner, `/brands/${brand.id}/commission/periods`)).body;
    assert.equal(periods.open.period, P1);
    assert.deepEqual(periods.closed.find((c: any) => c.period === P0).byStatus, { pendente: 2, aprovado: 0, pago: 1, contestado: 0 });
  });

  test("fraude: aparelho repetido abre caso em revisao (CPA parado); decisao auditada; selo e ranking", async () => {
    const recent = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    for (const ext of ["Z1", "Z2"]) {
      await send({ type: "cadastro", occurred_at: recent(10), player_id: ext, ref_id: "ZED", device_id: "device-123" });
      await send({ type: "deposito", occurred_at: recent(5), player_id: ext, transaction_id: uid("tz"), amount: "30.00", currency: "USD" });
    }
    const cases = (await api(ctx.url, owner, `/brands/${brand.id}/influencers/fraud-cases`)).body;
    assert.equal(cases.length, 0, "deteccao roda na previa/fechamento/selo");
    const q = (await api(ctx.url, owner, `/brands/${brand.id}/influencers/quality`)).body;
    const zq = q.find((x: any) => x.influencerId === ids.zed);
    assert.equal(zq.faixa, "dados_insuficientes");
    assert.equal(zq.taxas.fraudePct, 1);
    const open = (await api(ctx.url, owner, `/brands/${brand.id}/influencers/fraud-cases`)).body;
    assert.deepEqual(open.map((c: any) => c.signals).flat(), ["aparelho_ou_documento_repetido", "aparelho_ou_documento_repetido"]);
    assert.ok(open.every((c: any) => c.phoneMasked === null || c.phoneMasked.includes("••")));
    const zst = (await api(ctx.url, owner, `/influencers/${ids.zed}/statements/${P1}`)).body;
    assert.deepEqual(zst.players.map((x: any) => x.status).sort(), ["em_revisao", "em_revisao"]);
    assert.equal(zst.total, "0.00");
    const z1 = open.find((c: any) => c.externalId === "Z1");
    assert.equal((await post(manager, `/influencers/fraud-cases/${z1.playerId}/decision`, { decision: "descartar" })).status, 403);
    assert.equal((await post(owner, `/influencers/fraud-cases/${z1.playerId}/decision`, { decision: "descartar", note: "irmaos" })).status, 200);
    assert.equal((await post(owner, `/influencers/fraud-cases/${z1.playerId}/decision`, { decision: "confirmar" })).body.error.code, "already_decided");
    const z2 = open.find((c: any) => c.externalId === "Z2");
    await post(owner, `/influencers/fraud-cases/${z2.playerId}/decision`, { decision: "confirmar" });
    const zst2 = (await api(ctx.url, owner, `/influencers/${ids.zed}/statements/${P1}`)).body;
    assert.deepEqual(zst2.players.map((x: any) => [x.player.externalId, x.status]).sort(), [["Z1", "aprovavel"], ["Z2", "cancelada"]]);
    assert.equal(zst2.total, "20.00");
    const [audit] = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from audit_log where action like 'influencer.fraud_%'`);
    assert.equal(audit.n, 2);

    // Ranking do periodo fechado: numeros do extrato guardado
    const rk = (await api(ctx.url, owner, `/influencers/ranking?brandId=${brand.id}&period=${P0}`)).body;
    assert.equal(rk.sort, "ngr");
    const ana = rk.items.find((x: any) => x.influencer.id === ids.ana);
    assert.equal(ana.comissao, "140.00");
    assert.equal(ana.ngr, "200.00");
    assert.equal(ana.ftds, 3, "A, B e p-first (religado por correcao manual)");
    assert.equal(ana.custoPorFtd, "46.67");
    assert.equal(ana.taxaSegundoDeposito, 0);
    assert.equal(rk.items[0].influencer.id, ids.bia, "ordenado por NGR (Bia 1000 > Ana 200)");
    const ov = (await api(ctx.url, owner, `/influencers/${ids.ana}/overview?period=${P0}`)).body;
    assert.equal(ov.cards.comissao, "140.00");
    assert.equal(ov.cards.previa, false);
    assert.equal(ov.daily.length >= 28, true);
    assert.equal(ov.children[0].refId, "BIA");
    assert.equal(ov.statements.find((s: any) => s.period === P0).status, "pago");
  });

  test("fechamento automatico no dia D+N (fecha os meses em aberto em ordem, marcado como auto)", async () => {
    const casa = ctx.a.brands[0]!; // Casa Colômbia (COP)
    assert.equal((await post(owner, `/influencers`, { brandId: casa.id, name: "Auto", deal: { startsOn: P_1, currency: "COP", terms: { fixo: { valor: "100", periodicidade: "mes" } } } })).status, 201);
    assert.equal((await patch(owner, `/brands/${casa.id}`, { settings: { influencers: { autoCloseDays: 1 } } })).status, 200);
    const { CommissionService } = await import("../src/influencers/commission.service.js");
    const svc = ctx.app.get(CommissionService);
    assert.ok((await svc.autoCloseDue(true)) >= 1);
    const ps = await ownerQuery(ctx.a.tenantId, `select period, auto from commission_periods where brand_id = $1 order by period`, [casa.id]);
    // Os meses do teste sao calculados no fuso de Nova York; nas horas da virada em que Bogotá ainda está no mês anterior, a Casa Colômbia fecha também o mes corrente de NY (correto). Conferimos ate P0.
    const upToP0 = <T extends { period: string }>(list: T[]) => list.filter((x) => x.period <= P0);
    assert.deepEqual(upToP0(ps).map((x) => [x.period, x.auto]), [[P_1, true], [P0, true]]);
    const st = await ownerQuery(ctx.a.tenantId, `select period, total::text as total from commission_statements where brand_id = $1 order by period`, [casa.id]);
    assert.deepEqual(upToP0(st).map((x) => [x.period, x.total]), [[P_1, "100.00"], [P0, "100.00"]]);
    assert.equal(await svc.autoCloseDue(true), 0, "idempotente");
  });

  test("selo: formula da spec (pesos 30/20/20/30; 50 = media da casa; vermelho com >= 20% de fraude confirmada)", async () => {
    const { qualityOf } = await import("../src/influencers/commission.service.js");
    const casa = { ftds: 200, second: 60, ret30: 40, value: 20_000 };
    const igual = qualityOf({ ftds: 20, second: 6, ret30: 4, value: 2000, flagged: 0, confirmed: 0 }, casa);
    assert.deepEqual(igual.componentes, { segundoDeposito: 50, retencaoD30: 50, valor90d: 50, fraude: 100 });
    assert.equal(igual.nota, 65);
    assert.equal(igual.faixa, "amarelo");
    const otimo = qualityOf({ ftds: 20, second: 12, ret30: 8, value: 4000, flagged: 0, confirmed: 0 }, casa);
    assert.equal(otimo.nota, 100);
    assert.equal(otimo.faixa, "verde");
    const fraude = qualityOf({ ftds: 20, second: 12, ret30: 8, value: 4000, flagged: 4, confirmed: 4 }, casa);
    assert.equal(fraude.componentes!.fraude, 60);
    assert.equal(fraude.faixa, "vermelho", ">= 20% dos FTDs com fraude confirmada");
    assert.equal(qualityOf({ ftds: 19, second: 19, ret30: 19, value: 1, flagged: 0, confirmed: 0 }, casa).faixa, "dados_insuficientes");
  });
});
