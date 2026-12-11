/**
 * Fase 2 essencial: catalogo de bonus, reguas com versoes e biblioteca pronta, supressoes sempre ativas, Pausar tudo,
 * campanhas com grupo de controle e relatorio campanha -> dinheiro, links rastreados, equipes (roleta, passagem, transferencia).
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, daysAgo, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let owner: string;
let agent: string;
let brand: { id: string; publicKey: string; secret: string };
let journeys: import("../src/automation/journeys.service.js").JourneysService;
let outbound: import("../src/automation/outbound.service.js").OutboundService;
let db: import("../src/db/db.service.js").DbService;
let bonusId: string;
const MIN = 60_000;
let phoneSeq = 100;

/** Fuso em que agora e ~meio-dia (os testes nao dependem da hora em que rodam). */
function noonZone(): string {
  let off = 12 - new Date().getUTCHours();
  if (off > 14) off -= 24;
  if (off < -12) off += 24;
  return off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`;
}

async function newPlayer(over: Record<string, unknown> = {}, at = ago(1)) {
  const ext = uid("f2");
  await sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: at, player_id: ext, name: "Lia Souza", phone: `+55119876${String(phoneSeq++).padStart(5, "0")}`, country: "BR", marketing_consent: { whatsapp: true }, ...over });
  const [p] = await ownerQuery(ctx.a.tenantId, `select * from players where brand_id = $1 and external_id = $2`, [brand.id, ext]);
  return p;
}
const runsOf = (playerId: string) => ownerQuery(ctx.a.tenantId, `select r.*, j.library_key from journey_runs r join journeys j on j.id = r.journey_id where r.player_id = $1 order by r.started_at`, [playerId]);
/** Texto das mensagens de saida fica so criptografado no banco (body_enc): o teste descriptografa para conferir. */
let cryptoSvc: import("../src/common/crypto.service.js").CryptoService;
const clear = (m: any) => (m && m.body_enc ? { ...m, body: cryptoSvc.decrypt(m.body_enc) } : m);
const msgsOf = async (playerId: string) => (await ownerQuery(ctx.a.tenantId, `select * from outbound_messages where player_id = $1 order by created_at`, [playerId])).map(clear);
const later = (minutes: number) => new Date(Date.now() + minutes * MIN);

async function fromLibrary(key: string, extra: Record<string, unknown> = {}) {
  const r = await api(ctx.url, owner, `/brands/${brand.id}/journeys`, { method: "POST", body: JSON.stringify({ libraryKey: key, ...extra }) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await api(ctx.url, owner, `/journeys/${r.body.id}/activate`, { method: "POST", body: "{}" })).status, 200);
  return r.body.id as string;
}

before(async () => {
  ctx = await setup();
  await ownerQuery(ctx.a.tenantId, `update brands set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{links}', '{"allowedDomains":["casa.example"]}'::jsonb)`); // F3-5
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const a = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, a.email, a.password);
  brand = ctx.a.brands[0]!;
  journeys = ctx.app.get((await import("../src/automation/journeys.service.js")).JourneysService);
  outbound = ctx.app.get((await import("../src/automation/outbound.service.js")).OutboundService);
  db = ctx.app.get((await import("../src/db/db.service.js")).DbService);
  cryptoSvc = ctx.app.get((await import("../src/common/crypto.service.js")).CryptoService);
  const r = await api(ctx.url, owner, `/brands/${brand.id}`, { method: "PATCH", body: JSON.stringify({ settings: { timezone: noonZone() } }) });
  assert.equal(r.status, 200);
});
after(async () => ctx?.close());

describe("fase 2", () => {
  test("catalogo de bonus: dono cria e edita; atendente so ve", async () => {
    const r = await api(ctx.url, owner, `/brands/${brand.id}/bonuses`, { method: "POST", body: JSON.stringify({ name: "Boas-vindas", type: "deposito", value: "100% ate R$ 200", code: "BEMVINDO" }) });
    assert.equal(r.status, 201);
    bonusId = r.body.id;
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/bonuses`, { method: "POST", body: JSON.stringify({ name: "x", type: "outro", value: "x" }) })).status, 403);
    assert.equal((await api(ctx.url, agent, `/brands/${brand.id}/bonuses`)).body.length, 1);
    assert.equal((await api(ctx.url, owner, `/bonuses/${bonusId}`, { method: "PATCH", body: JSON.stringify({ value: "150% ate R$ 300" }) })).body.value, "150% ate R$ 300");
  });

  test("biblioteca pronta e regra do deposito pendente (1 mensagem, sem bonus)", async () => {
    const keys = (await api(ctx.url, owner, `/journeys/library`)).body.map((x: any) => x.key);
    for (const k of ["boas_vindas_sem_deposito", "deposito_pendente", "segundo_deposito", "esfriou_morno", "esfriou_frio", "congelado_resgate", "ritmo_atrasado"]) assert.ok(keys.includes(k), k);
    const bad = await api(ctx.url, owner, `/brands/${brand.id}/journeys`, { method: "POST", body: JSON.stringify({ name: "x", definition: {
      trigger: { type: "deposito_iniciado" }, steps: [{ type: "mensagem", body: { "pt-BR": "oi" }, bonusId }],
    } }) });
    assert.equal(bad.status, 400);
    const two = await api(ctx.url, owner, `/brands/${brand.id}/journeys`, { method: "POST", body: JSON.stringify({ name: "x", definition: {
      trigger: { type: "deposito_iniciado" }, steps: [{ type: "mensagem", body: { "pt-BR": "a" } }, { type: "mensagem", body: { "pt-BR": "b" } }],
    } }) });
    assert.equal(two.status, 400);
  });

  test("cadastro sem deposito: espera 10 min, mensagem, espera 24h; depositou = sai da regua", async () => {
    await fromLibrary("boas_vindas_sem_deposito", { bonusId });
    const p = await newPlayer();
    let [run] = await runsOf(p.id);
    assert.equal(run.status, "aguardando");
    assert.equal((await msgsOf(p.id)).length, 0);
    await journeys.runDue(ctx.a.tenantId, later(11));
    const m = await msgsOf(p.id);
    assert.equal(m.length, 1);
    assert.equal(m[0].status, "na_fila");
    assert.match(m[0].body, /Lia, seja bem-vindo/);
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(0), player_id: p.external_id, transaction_id: uid("t"), amount: "50.00", currency: "BRL" });
    await journeys.runDue(ctx.a.tenantId, later(25 * 60));
    [run] = await runsOf(p.id);
    assert.equal(run.status, "saiu");
    assert.equal(run.exit_reason, "condicao:sem_deposito_desde_entrada");
    assert.equal((await msgsOf(p.id)).length, 1, "sem oferta para quem ja depositou");
  });

  test("evento NAO fresco (atrasado/historico) nunca dispara regua", async () => {
    const p = await newPlayer({}, ago(300));
    assert.equal((await runsOf(p.id)).filter((r) => r.library_key === "boas_vindas_sem_deposito").length, 0);
  });

  test("deposito pendente: 1 mensagem de suporte (utility, vale 30 min, sem bonus); pago antes = nada", async () => {
    await fromLibrary("deposito_pendente", { bonusId });
    const p = await newPlayer({}, ago(30));
    const tx = uid("t");
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito_iniciado", occurred_at: ago(1), player_id: p.external_id, transaction_id: tx, amount: "30.00", currency: "BRL" });
    await journeys.runDue(ctx.a.tenantId, later(11));
    const m = (await msgsOf(p.id)).filter((x) => x.source_type === "journey" && /pendente/.test(x.body));
    assert.equal(m.length, 1);
    assert.equal(m[0].category, "utility");
    assert.equal(m[0].bonus_id, null);
    assert.ok(Math.abs(new Date(m[0].expires_at).getTime() - new Date(m[0].scheduled_for).getTime() - 30 * MIN) < 1000);

    const q = await newPlayer({}, ago(30));
    const tx2 = uid("t");
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito_iniciado", occurred_at: ago(2), player_id: q.external_id, transaction_id: tx2, amount: "30.00", currency: "BRL" });
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(1), player_id: q.external_id, transaction_id: tx2, amount: "30.00", currency: "BRL" });
    await journeys.runDue(ctx.a.tenantId, later(11));
    const run = (await runsOf(q.id)).find((r) => r.library_key === "deposito_pendente");
    assert.equal(run.exit_reason, "condicao:deposito_pendente");
  });

  test("2o deposito: agradece no 1o, oferta com bonus em 48h se nao voltou (oferta registrada no catalogo)", async () => {
    const journeyId = await fromLibrary("segundo_deposito", { bonusId });
    const [version] = await ownerQuery(ctx.a.tenantId, `select definition from journey_versions where journey_id = $1`, [journeyId]);
    assert.equal(version.definition.steps[3].bonusId, bonusId, JSON.stringify(version.definition));
    const p = await newPlayer({}, ago(60));
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(1), player_id: p.external_id, transaction_id: uid("t"), amount: "40.00", currency: "BRL" });
    let m = (await msgsOf(p.id)).filter((x) => x.source_type === "journey");
    assert.ok(m.some((x) => /primeiro depósito/.test(x.body)));
    await journeys.runDue(ctx.a.tenantId, later(49 * 60));
    m = (await msgsOf(p.id)).filter((x) => x.source_type === "journey");
    const offer = m.find((x) => /segundo depósito/.test(x.body));
    assert.ok(offer);
    assert.equal(offer.bonus_id, bonusId, JSON.stringify({ bonusId: offer.bonus_id, status: offer.status, suppression_reason: offer.suppression_reason }));
    assert.match(offer.body, /150% ate R\$ 300/);
    const rep = (await api(ctx.url, owner, `/brands/${brand.id}/bonuses/report`)).body.find((x: any) => x.bonusId === bonusId);
    assert.ok(rep.offered >= 1);
  });

  test("esfriou: entrar em Morno dispara a regua da coluna", async () => {
    await fromLibrary("esfriou_morno");
    const ext = uid("f2");
    await sendEvents(ctx.url, brand, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(1), player_id: ext, name: "Rui Morno", phone: `+55119876${String(phoneSeq++).padStart(5, "0")}`, country: "BR", marketing_consent: { whatsapp: true } },
      { event_id: uid(), type: "deposito", occurred_at: daysAgo(5), player_id: ext, transaction_id: uid("t"), amount: "20.00", currency: "BRL" },
    ] });
    const [p] = await ownerQuery(ctx.a.tenantId, `select * from players where external_id = $1`, [ext]);
    assert.equal(p.temperature, "morno");
    const m = (await msgsOf(p.id)).filter((x) => /sentimos sua falta/.test(x.body));
    assert.equal(m.length, 1);
    assert.match(m[0].body, /Faz 5 dias/);
  });

  test("ritmo atrasado: passou 1,5x do intervalo medio dispara uma vez por intervalo", async () => {
    await fromLibrary("ritmo_atrasado");
    const ext = uid("f2");
    await sendEvents(ctx.url, brand, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: daysAgo(20), player_id: ext, name: "Ana Ritmo", phone: `+55119876${String(phoneSeq++).padStart(5, "0")}`, country: "BR", marketing_consent: { whatsapp: true } },
      { event_id: uid(), type: "deposito", occurred_at: daysAgo(10), player_id: ext, transaction_id: uid("t"), amount: "20.00", currency: "BRL" },
      { event_id: uid(), type: "deposito", occurred_at: daysAgo(8), player_id: ext, transaction_id: uid("t"), amount: "20.00", currency: "BRL" },
    ] });
    const [p] = await ownerQuery(ctx.a.tenantId, `select * from players where external_id = $1`, [ext]);
    const { QueueService } = await import("../src/queue/queue.service.js");
    await ctx.app.get(QueueService).reevaluate(ctx.a.tenantId, p.id);
    await ctx.app.get(QueueService).reevaluate(ctx.a.tenantId, p.id);
    const runs = (await runsOf(p.id)).filter((r) => r.library_key === "ritmo_atrasado");
    assert.equal(runs.length, 1);
    assert.ok((await msgsOf(p.id)).some((x) => /tudo certo por aí/.test(x.body)));
  });

  test("supressoes sempre ativas: autoexcluido nem entra; opt-out, trava de risco, menor, limite diario e silencio", async () => {
    const se = await newPlayer({}, ago(30));
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "autoexclusao", occurred_at: ago(20), player_id: se.external_id, active: true });
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(1), player_id: se.external_id, transaction_id: uid("t"), amount: "10.00", currency: "BRL" });
    // Ja estava na boas-vindas (entrou antes de se excluir): sai na proxima etapa; o deposito nao abre regua nova.
    assert.ok(!(await runsOf(se.id)).some((r) => r.library_key === "segundo_deposito"));
    await journeys.runDue(ctx.a.tenantId, later(11));
    const welcome = (await runsOf(se.id)).find((r) => r.library_key === "boas_vindas_sem_deposito");
    assert.equal(welcome.exit_reason, "autoexcluido");
    assert.equal((await msgsOf(se.id)).filter((m) => m.status === "na_fila").length, 0);

    const brands = (await api(ctx.url, owner, `/brands`)).body;
    const settings = brands.find((b: any) => b.id === brand.id).settings;
    const q = (playerId: string, over: Record<string, unknown> = {}) => db.withTenant(ctx.a.tenantId, (tx) =>
      outbound.queueMessage(tx, { tenantId: ctx.a.tenantId, brandId: brand.id, settings, playerId, body: { "pt-BR": "oferta {nome}" }, sourceType: "campaign", deferrable: true, ...over } as any));

    const oo = await newPlayer({ marketing_consent: { whatsapp: false } }, ago(300));
    assert.equal((await q(oo.id)).reason, "opt_out");
    const rl = await newPlayer({}, ago(300));
    await ownerQuery(ctx.a.tenantId, `update players set rg_hold_until = now() + interval '3 days' where id = $1`, [rl.id]);
    assert.equal((await q(rl.id)).reason, "trava_de_risco");
    assert.equal((await q(rl.id, { informational: true, category: "utility" })).status, "na_fila", "aviso informativo (saque pago) nao e oferta");
    const mi = await newPlayer({ birth_year: new Date().getUTCFullYear() - 17 }, ago(300));
    assert.equal((await q(mi.id)).reason, "menor_de_idade");

    const lim = await newPlayer({}, ago(300));
    assert.equal((await q(lim.id)).status, "na_fila");
    assert.equal((await q(lim.id)).status, "na_fila");
    assert.equal((await q(lim.id)).reason, "limite_diario", "padrao 2 por pessoa por dia");

    const night = await newPlayer({}, ago(300));
    const at23 = later(11 * 60);
    const deferred = await q(night.id, { now: at23 });
    assert.equal(deferred.status, "na_fila");
    assert.ok(deferred.scheduledFor.getTime() >= at23.getTime() + 8 * 60 * MIN, "adiado para o fim do silencio no fuso do jogador");
    assert.equal((await q(night.id, { now: at23, deferrable: false, category: "utility" })).reason, "silencio");
  });

  test("Pausar tudo suprime a regua; versao nova nao muda quem ja esta na regua", async () => {
    const jid = await fromLibrary("boas_vindas_sem_deposito");
    const p = await newPlayer();
    const v = await api(ctx.url, owner, `/journeys/${jid}`, { method: "PUT", body: JSON.stringify({ activate: true, definition: {
      trigger: { type: "cadastro" }, steps: [{ type: "mensagem", body: { "pt-BR": "versao 2 {nome}" } }],
    } }) });
    assert.equal(v.body.version, 2);
    const runP = (await runsOf(p.id)).find((r) => r.journey_id === jid);
    assert.equal(runP.version, 1);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/automation/pause`, { method: "POST", body: JSON.stringify({ reason: "teste" }) })).status, 200);
    const p2 = await newPlayer();
    const m = (await msgsOf(p2.id)).find((x) => /versao 2/.test(x.body));
    assert.equal(m.status, "suprimida");
    assert.equal(m.suppression_reason, "casa_pausada");
    await api(ctx.url, owner, `/brands/${brand.id}/automation/resume`, { method: "POST" });
    const full = (await api(ctx.url, owner, `/journeys/${jid}`)).body;
    assert.equal(full.versions.length, 2);
    assert.ok(full.stats.entered >= 2);
    assert.equal(full.stats.suppressed.casa_pausada, 1);
    await api(ctx.url, owner, `/journeys/${jid}/archive`, { method: "POST" });
  });

  test("campanha: grupo de controle, link rastreado, relatorio campanha -> dinheiro", async () => {
    const tag = uid("camp");
    const players: any[] = [];
    for (let i = 0; i < 12; i++) {
      const p = await newPlayer({}, ago(400));
      await api(ctx.url, owner, `/players/${p.id}`, { method: "PATCH", body: JSON.stringify({ tags: [tag] }) });
      players.push(p);
    }
    const c = await api(ctx.url, owner, `/brands/${brand.id}/campaigns`, { method: "POST", body: JSON.stringify({
      name: "Reativacao", filters: { tags: [tag] }, controlPct: 50, message: { body: { "pt-BR": "{nome}, volte: {link}" }, linkUrl: "https://casa.example/promo", bonusId },
    }) });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const pv = (await api(ctx.url, owner, `/campaigns/${c.body.id}/preview`, { method: "POST" })).body;
    assert.equal(pv.audience, 12);
    assert.equal(pv.control + pv.test, 12);
    const s = await api(ctx.url, owner, `/campaigns/${c.body.id}/send`, { method: "POST" });
    assert.equal(s.status, 200);
    assert.equal(s.body.status, "concluida");
    assert.equal(s.body.recipients, 12);
    const rec = (await ownerQuery(ctx.a.tenantId, `select r.grp, r.player_id, m.body, m.body_enc, m.status from campaign_recipients r left join outbound_messages m on m.id = r.message_id where r.campaign_id = $1`, [c.body.id])).map(clear);
    assert.ok(rec.filter((r) => r.grp === "teste").every((r) => r.body_enc), "texto so criptografado no banco");
    const testers = rec.filter((r) => r.grp === "teste");
    const controls = rec.filter((r) => r.grp === "controle");
    assert.ok(testers.length > 0 && controls.length > 0);
    assert.ok(controls.every((r) => r.body === null), "controle nao recebe");
    // Clique no link rastreado (fora do /api/v1)
    // Quem cai no holdout global (sorteio estavel por jogador) recebe a oferta suprimida, sem link: usa quem recebeu de fato.
    const withLink = testers.filter((r) => /\/r\/[A-Za-z0-9]+/.test(r.body ?? ""));
    assert.ok(withLink.length > 0, "pelo menos um do teste recebe o link");
    const code = withLink[0].body.match(/\/r\/([A-Za-z0-9]+)/)[1];
    const click = await fetch(ctx.url.replace("/api/v1", "") + `/r/${code}`, { redirect: "manual" });
    assert.equal(click.status, 302);
    assert.equal(click.headers.get("location"), "https://casa.example/promo");
    // Dois do teste depositam; um do controle
    const ext = (pid: string) => players.find((p) => p.id === pid)!.external_id;
    for (const r of [testers[0], testers[1] ?? testers[0], controls[0]]) {
      await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: new Date(Date.now() + 1000).toISOString(), player_id: ext(r.player_id), transaction_id: uid("t"), amount: "100.00", currency: "BRL" });
    }
    const rep = (await api(ctx.url, owner, `/campaigns/${c.body.id}/report`)).body;
    assert.equal(rep.test.players, testers.length);
    assert.equal(rep.control.players, controls.length);
    assert.ok(rep.test.depositors >= 1);
    assert.equal(rep.control.depositors, 1);
    assert.equal(rep.links.uniqueClickers, 1);
    assert.equal(typeof rep.upliftPp, "number");
    assert.ok(rep.incrementalDepositedBase !== null);
    assert.ok(rep.messages.byStatus.na_fila >= 1 || rep.messages.byStatus.despachada >= 1);
  });

  test("equipes: roleta no cadastro, passagem no 1o deposito, transferir carteira", async () => {
    const users = (await api(ctx.url, owner, `/users`)).body;
    const ag2 = await api(ctx.url, owner, `/users`, { method: "POST", body: JSON.stringify({ name: "Atendente 2", email: "ag2@a.test", role: "agent", brandIds: "all" }) });
    const ag1 = users.find((u: any) => u.role === "agent").id;
    const ownerId = users.find((u: any) => u.role === "owner").id;
    const conv = await api(ctx.url, owner, `/teams`, { method: "POST", body: JSON.stringify({ name: "Conversao BR", kind: "conversao", languages: [], countries: ["BR"] }) });
    assert.equal(conv.status, 201);
    const mant = await api(ctx.url, owner, `/teams`, { method: "POST", body: JSON.stringify({ name: "Manutencao", kind: "manutencao" }) });
    await api(ctx.url, owner, `/teams/${conv.body.id}/members`, { method: "PUT", body: JSON.stringify({ userIds: [ag1, ag2.body.id] }) });
    await api(ctx.url, owner, `/teams/${mant.body.id}/members`, { method: "PUT", body: JSON.stringify({ userIds: [ownerId] }) });
    assert.equal((await api(ctx.url, agent, `/teams`, { method: "POST", body: JSON.stringify({ name: "x", kind: "outro" }) })).status, 403);

    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();
    const got = [a, b, c].map((p) => p.assignee_id);
    assert.ok(got.includes(ag1) && got.includes(ag2.body.id), "roleta alterna entre os atendentes");
    assert.equal(got[0], got[2]);

    await sendEvents(ctx.url, brand, { event_id: uid(), type: "deposito", occurred_at: ago(0), player_id: a.external_id, transaction_id: uid("t"), amount: "10.00", currency: "BRL" });
    const [a2] = await ownerQuery(ctx.a.tenantId, `select assignee_id, queue from players where id = $1`, [a.id]);
    assert.deepEqual(a2, { assignee_id: ownerId, queue: "manutencao" });
    const hist = await ownerQuery(ctx.a.tenantId, `select reason from player_assignments where player_id = $1 order by at, id`, [a.id]);
    assert.deepEqual(hist.map((h) => h.reason), ["roleta", "passagem_1o_deposito"]);

    const tr = await api(ctx.url, owner, `/players/transfer`, { method: "POST", body: JSON.stringify({ fromUserId: ag1, toUserId: ag2.body.id, brandId: brand.id }) });
    assert.equal(tr.status, 201);
    assert.ok(tr.body.moved >= 1);
    const left = await ownerQuery(ctx.a.tenantId, `select count(*)::int as n from players where assignee_id = $1`, [ag1]);
    assert.equal(left[0].n, 0);
  });
});
