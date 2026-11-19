/**
 * Regressoes do QA da Fase 1 (docs/avaliacao/fase1-a2-qa.md): D1 autoexclusao/KYC pelo occurred_at, D2 regras aplicadas na hora,
 * D3 chargeback no liquido, D4 lote por jogador numa transacao.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { setup, login, api, sendEvents, ago, daysAgo, uid, ownerQuery, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let cookie: string;
let key: { publicKey: string; secret: string; id: string };
let usd: { publicKey: string; secret: string; id: string };

before(async () => {
  ctx = await setup();
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  cookie = await login(ctx.url, owner.email, owner.password);
  key = ctx.a.brands[0]!;
  usd = ctx.a.brands.find((b) => b.currency === "USD")!;
});
after(async () => ctx?.close());

async function player(brandId: string, ext: string) {
  const [r] = await ownerQuery(ctx.a.tenantId, `select * from players where brand_id = $1 and external_id = $2`, [brandId, ext]);
  return r;
}

describe("QA fase 1", () => {
  test("D1: autoexclusao antiga atrasada nao reativa nem reexclui; empate prevalece a exclusao", async () => {
    // Caso do QA: true(-0,3h) -> false(-0,1h) -> chega true atrasado (-5h) => continua liberado
    const p = uid("se");
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(600), player_id: p, name: "SE" },
      { event_id: uid(), type: "autoexclusao", occurred_at: ago(18), player_id: p, active: true },
      { event_id: uid(), type: "autoexclusao", occurred_at: ago(6), player_id: p, active: false },
    ] });
    assert.equal((await player(key.id, p)).self_excluded, false);
    await sendEvents(ctx.url, key, { event_id: uid(), type: "autoexclusao", occurred_at: ago(300), player_id: p, active: true });
    assert.equal((await player(key.id, p)).self_excluded, false);

    // Caso perigoso: excluiu agora; um "false" antigo chega atrasado => continua excluido
    const q = uid("se");
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(600), player_id: q, name: "SE2" },
      { event_id: uid(), type: "autoexclusao", occurred_at: ago(5), player_id: q, active: true },
    ] });
    await sendEvents(ctx.url, key, { event_id: uid(), type: "autoexclusao", occurred_at: ago(120), player_id: q, active: false });
    assert.equal((await player(key.id, q)).self_excluded, true);

    // Empate exato: prevalece a exclusao
    const r = uid("se");
    const at = ago(30);
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(600), player_id: r, name: "SE3" },
      { event_id: uid(), type: "autoexclusao", occurred_at: at, player_id: r, active: false },
      { event_id: uid(), type: "autoexclusao", occurred_at: at, player_id: r, active: true },
    ] });
    assert.equal((await player(key.id, r)).self_excluded, true);
  });

  test("D1: KYC 'pendente' atrasado nao desfaz um 'aprovado' mais novo", async () => {
    const p = uid("kyc");
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(600), player_id: p, name: "K" },
      { event_id: uid(), type: "kyc", occurred_at: ago(10), player_id: p, status: "aprovado" },
    ] });
    await sendEvents(ctx.url, key, { event_id: uid(), type: "kyc", occurred_at: ago(200), player_id: p, status: "pendente" });
    assert.equal((await player(key.id, p)).kyc_status, "aprovado");
  });

  test("D2: regras de temperatura editadas valem na hora (sem esperar a varredura)", async () => {
    const p = uid("d2");
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: daysAgo(9), player_id: p, name: "D2" },
      { event_id: uid(), type: "deposito", occurred_at: daysAgo(5), player_id: p, transaction_id: uid("t"), amount: "50.00", currency: "BRL" },
    ] });
    assert.equal((await player(key.id, p)).temperature, "morno");
    const brands = (await api(ctx.url, cookie, `/brands`)).body;
    const rules = brands.find((b: any) => b.id === key.id).settings.temperatureRules;
    const r = await api(ctx.url, cookie, `/brands/${key.id}`, { method: "PATCH", body: JSON.stringify({ settings: { temperatureRules: { ...rules, hotMaxDays: 6 } } }) });
    assert.equal(r.status, 200);
    assert.equal((await player(key.id, p)).temperature, "quente");
    const hist = await ownerQuery(ctx.a.tenantId, `select to_temp from temperature_history h join players p on p.id = h.player_id where p.external_id = $1 order by h.at desc limit 1`, [p]);
    assert.equal(hist[0].to_temp, "quente");
  });

  test("D3: chargeback nao muda o total bruto; desconta do liquido, do selo e do ticket", async () => {
    const p = uid("cb");
    const t1 = uid("t");
    await sendEvents(ctx.url, usd, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(300), player_id: p, name: "CB" },
      { event_id: uid(), type: "deposito", occurred_at: ago(200), player_id: p, transaction_id: t1, amount: "150.00", currency: "USD" },
    ] });
    let pl = await player(usd.id, p);
    assert.equal(pl.value_tier, "prata");
    await sendEvents(ctx.url, usd, { event_id: uid(), type: "chargeback", occurred_at: ago(100), player_id: p, transaction_id: t1, amount: "100.00", currency: "USD", reason: "fraude" });
    pl = await player(usd.id, p);
    assert.equal(Number(pl.total_deposited_base), 150);
    assert.equal(Number(pl.chargeback_total_base), 100);
    assert.equal(Number(pl.net_deposited_base), 50);
    assert.notEqual(pl.value_tier, "prata");
    assert.ok(pl.tags.includes("chargeback"));
    const d = await api(ctx.url, cookie, `/players/${pl.id}`);
    assert.equal(d.body.netDepositedBase, "50.00");
    assert.equal(d.body.chargebacks, 1);
  });

  test("D4: eventos do mesmo jogador num lote = 1 transacao e 1 recalculo; evento ruim nao trava os outros", async () => {
    const p = uid("d4");
    await sendEvents(ctx.url, key, { events: [
      { event_id: uid(), type: "cadastro", occurred_at: ago(120), player_id: p, name: "D4" },
      { event_id: uid(), type: "deposito", occurred_at: ago(100), player_id: p, transaction_id: uid("t"), amount: "10.00", currency: "BRL" },
      { event_id: uid(), type: "deposito", occurred_at: ago(90), player_id: p, transaction_id: uid("t"), amount: "10.00", currency: "BRL" },
      { event_id: uid(), type: "deposito", occurred_at: ago(80), player_id: p, transaction_id: uid("t"), amount: "10.00", currency: "BRL" },
    ] });
    const pl = await player(key.id, p);
    assert.equal(pl.deposit_count, 3);
    // Recalculo unico: novo -> pegando_fogo direto (sem passar por quente)
    const hist = await ownerQuery(ctx.a.tenantId, `select from_temp, to_temp from temperature_history where player_id = $1 order by at, id`, [pl.id]);
    assert.deepEqual(hist.map((h) => h.to_temp), ["novo", "pegando_fogo"]);
    const st = await ownerQuery(ctx.a.tenantId, `select status, count(*)::int as n from events_raw where player_ext_id = $1 group by status`, [p]);
    assert.deepEqual(st, [{ status: "processed", n: 4 }]);

    // Lote que falha no conjunto: cai para um a um (os bons sao processados)
    const { QueueService } = await import("../src/queue/queue.service.js");
    const { ProcessorService } = await import("../src/engine/processor.service.js");
    const proc = ctx.app.get(ProcessorService);
    const orig = proc.processBatch.bind(proc);
    proc.processBatch = async () => { throw new Error("falha simulada do lote"); };
    try {
      const q = uid("d4");
      await sendEvents(ctx.url, key, { events: [
        { event_id: uid(), type: "cadastro", occurred_at: ago(60), player_id: q, name: "D4b" },
        { event_id: uid(), type: "deposito", occurred_at: ago(50), player_id: q, transaction_id: uid("t"), amount: "10.00", currency: "BRL" },
      ] });
      assert.equal((await player(key.id, q)).deposit_count, 1);
      assert.ok(ctx.app.get(QueueService));
    } finally {
      proc.processBatch = orig;
    }
  });
});
