import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { setup, login, api, sendEvents, ago, daysAgo, uid, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let cookie: string;
let key: { publicKey: string; secret: string };
let brandId: string;

before(async () => {
  ctx = await setup();
  const owner = ctx.a.users.find((u) => u.role === "owner")!;
  cookie = await login(ctx.url, owner.email, owner.password);
  key = ctx.a.brands[0]!;
  brandId = ctx.a.brands[0]!.id;
});
after(async () => ctx?.close());

async function playerByExt(ext: string) {
  const r = await api(ctx.url, cookie, `/players?brandId=${brandId}&q=${encodeURIComponent(ext)}`);
  return r.body.items.find((p: any) => p.externalId === ext);
}

describe("ingestao assinada", () => {
  test("lote valido e aceito; reenvio vira duplicate", async () => {
    const p = uid("u");
    const events = [
      { event_id: uid(), type: "cadastro", occurred_at: ago(30), player_id: p, name: "Ana", phone: "(11) 98888-1234", country: "BR" },
      { event_id: uid(), type: "deposito", occurred_at: ago(20), player_id: p, transaction_id: uid("t"), amount: "100.00", currency: "BRL" },
    ];
    const r = await sendEvents(ctx.url, key, { events });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body.results.map((x: any) => x.status), ["accepted", "accepted"]);
    const again = await sendEvents(ctx.url, key, events[0]);
    assert.equal(again.body.results[0].status, "duplicate");
    const card = await playerByExt(p);
    assert.equal(card.depositCount, 1);
    assert.equal(card.temperature, "quente");
    assert.equal(card.phoneMasked, "+55 ••••••1234");
    assert.ok(!("phone" in card));
  });

  test("assinatura errada, timestamp expirado, chave ausente/invalida -> 401", async () => {
    const ev = { event_id: uid(), type: "login", occurred_at: ago(1), player_id: uid("u") };
    const bad = await sendEvents(ctx.url, key, ev, { secret: "outro-segredo" });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, "signature_bad_signature");
    const stale = await sendEvents(ctx.url, key, ev, { ts: Math.floor(Date.now() / 1000) - 3600 });
    assert.equal(stale.status, 401);
    assert.equal(stale.body.error.code, "signature_stale_timestamp");
    const tampered = await sendEvents(ctx.url, key, ev, { rawOverride: JSON.stringify({ ...ev, player_id: "x" }) });
    assert.equal(tampered.status, 401);
    const wrongKey = await sendEvents(ctx.url, { publicKey: "brk_live_naoexiste", secret: "x" }, ev);
    assert.equal(wrongKey.status, 401);
    assert.equal(wrongKey.body.error.code, "invalid_key");
    const missing = await fetch(`${ctx.url}/events`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(missing.status, 401);
  });

  test("chave revogada para de funcionar", async () => {
    const created = await api(ctx.url, cookie, `/brands/${brandId}/api-keys`, { method: "POST", body: JSON.stringify({ name: "temp" }) });
    assert.equal(created.status, 201);
    assert.ok(created.body.secret && created.body.webhookUrl.endsWith("/api/v1/events"));
    const ev = { event_id: uid(), type: "login", occurred_at: ago(1), player_id: uid("u") };
    assert.equal((await sendEvents(ctx.url, created.body, ev)).status, 202);
    const list = await api(ctx.url, cookie, `/brands/${brandId}/api-keys`);
    assert.ok(list.body.every((k: any) => !("secret" in k)), "segredo nunca volta na listagem");
    await api(ctx.url, cookie, `/brands/${brandId}/api-keys/${created.body.id}`, { method: "DELETE" });
    const after = await sendEvents(ctx.url, created.body, { ...ev, event_id: uid() });
    assert.equal(after.status, 401);
  });

  test("lote acima de 500 -> 413; evento invalido e futuro -> rejected", async () => {
    const big = Array.from({ length: 501 }, () => ({ event_id: uid(), type: "login", occurred_at: ago(1), player_id: "x" }));
    assert.equal((await sendEvents(ctx.url, key, { events: big })).status, 413);
    const r = await sendEvents(ctx.url, key, {
      events: [
        { event_id: uid(), type: "deposito", occurred_at: ago(1), player_id: "x", transaction_id: "t", amount: 10, currency: "BRL" },
        { event_id: uid(), type: "login", occurred_at: new Date(Date.now() + 3600_000).toISOString(), player_id: "x" },
        { event_id: uid(), type: "tipo_inexistente", occurred_at: ago(1), player_id: "x" },
      ],
    });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body.results.map((x: any) => x.status), ["rejected", "rejected", "rejected"]);
    assert.match(r.body.results[0].reason, /amount/);
    assert.equal(r.body.results[1].reason, "occurred_at_in_future");
    const log = await api(ctx.url, cookie, `/brands/${brandId}/events?status=rejected`);
    assert.ok(log.body.items.length >= 3);
    const item = log.body.items.find((i: any) => i.reason === "occurred_at_in_future");
    assert.ok(item && typeof item.eventId === "string" && item.playerId === "x" && item.occurredAt && item.receivedAt);
  });

  test("deposito antes do cadastro cria jogador incompleto, completado depois", async () => {
    const p = uid("u");
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito", occurred_at: ago(60), player_id: p, transaction_id: uid("t"), amount: "50.00", currency: "BRL" });
    let card = await playerByExt(p);
    assert.equal(card.incomplete, true);
    assert.equal(card.name, null);
    assert.equal(card.depositCount, 1);
    await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(90), player_id: p, name: "Tardio", phone: "+5521999990000" });
    card = await playerByExt(p);
    assert.equal(card.incomplete, false);
    assert.equal(card.name, "Tardio");
    assert.equal(card.timeToFirstDepositSec, 30 * 60);
  });

  test("precedencia: deposito confirmado nao e desfeito por iniciado/falhou atrasados", async () => {
    const p = uid("u");
    const tx = uid("t");
    await sendEvents(ctx.url, key, { event_id: uid(), type: "cadastro", occurred_at: ago(100), player_id: p });
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito", occurred_at: ago(10), player_id: p, transaction_id: tx, amount: "80.00", currency: "BRL" });
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito_iniciado", occurred_at: ago(12), player_id: p, transaction_id: tx, amount: "80.00", currency: "BRL" });
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito_falhou", occurred_at: ago(11), player_id: p, transaction_id: tx, reason: "expirado" });
    const card = await playerByExt(p);
    const detail = await api(ctx.url, cookie, `/players/${card.id}`);
    assert.equal(detail.body.depositCount, 1);
    assert.equal(detail.body.pendingDeposits, 0);
    // pendente de verdade (sem confirmacao)
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito_iniciado", occurred_at: ago(2), player_id: p, transaction_id: uid("t"), amount: "30.00", currency: "BRL" });
    const d2 = await api(ctx.url, cookie, `/players/${card.id}`);
    assert.equal(d2.body.pendingDeposits, 1);
  });

  test("temperatura: morno -> pegando fogo -> esfria com o tempo; card travado nao muda", async () => {
    const p = uid("u");
    await sendEvents(ctx.url, key, {
      events: [
        { event_id: uid(), type: "cadastro", occurred_at: daysAgo(10), player_id: p, name: "Temp" },
        { event_id: uid(), type: "deposito", occurred_at: daysAgo(5), player_id: p, transaction_id: uid("t"), amount: "100.00", currency: "BRL" },
      ],
    });
    let card = await playerByExt(p);
    assert.equal(card.temperature, "morno");
    await sendEvents(ctx.url, key, { event_id: uid(), type: "deposito", occurred_at: ago(30), player_id: p, transaction_id: uid("t"), amount: "100.00", currency: "BRL" });
    card = await playerByExt(p);
    assert.equal(card.temperature, "pegando_fogo");
    assert.equal(card.avgIntervalDays, 5);

    const { DbService } = await import("../src/db/db.service.js");
    const { StatsService } = await import("../src/engine/stats.service.js");
    const db = ctx.app.get(DbService);
    const stats = ctx.app.get(StatsService);
    const tenantId = ctx.a.tenantId;
    const brand = await api(ctx.url, cookie, `/brands`);
    const settings = brand.body.find((b: any) => b.id === brandId).settings;
    const r = await db.withTenant(tenantId, (tx) => stats.recompute(tx, card.id, settings, new Date(Date.now() + 2 * 86_400_000)));
    assert.equal(r!.to, "quente");
    const r2 = await db.withTenant(tenantId, (tx) => stats.recompute(tx, card.id, settings, new Date(Date.now() + 12 * 86_400_000)));
    assert.equal(r2!.to, "frio");

    const moved = await api(ctx.url, cookie, `/players/${card.id}/move`, { method: "POST", body: JSON.stringify({ temperature: "quente", lock: true }) });
    assert.equal(moved.body.locked, true);
    const r3 = await db.withTenant(tenantId, (tx) => stats.recompute(tx, card.id, settings, new Date(Date.now() + 40 * 86_400_000)));
    assert.equal(r3!.to, "quente");
    const unlocked = await api(ctx.url, cookie, `/players/${card.id}/move`, { method: "POST", body: JSON.stringify({ temperature: "quente", lock: false }) });
    assert.equal(unlocked.body.locked, false);
  });

  test("mapeamento de campos + teste de conexao (sem gravar)", async () => {
    const rules = [
      { from: "user_phone", to: "phone" },
      { from: "amount_cents", to: "amount", transform: "cents_to_decimal" },
      { from: "kind", to: "type", transform: "status_map", map: { deposit_ok: "deposito" } },
    ];
    const put = await api(ctx.url, cookie, `/brands/${brandId}/field-mapping`, { method: "PUT", body: JSON.stringify({ rules }) });
    assert.equal(put.status, 200);
    const sample = { event_id: uid(), kind: "deposit_ok", occurred_at: ago(5), player_id: uid("u"), transaction_id: "t1", amount_cents: 12345, currency: "BRL" };
    const t = await api(ctx.url, cookie, `/brands/${brandId}/connection-test`, { method: "POST", body: JSON.stringify({ sample }) });
    assert.equal(t.status, 201);
    assert.equal(t.body.ok, true);
    assert.equal(t.body.rulesApplied, rules.length);
    assert.equal(t.body.results.length, 1);
    assert.equal(t.body.results[0].ok, true);
    assert.equal(t.body.results[0].mapped.amount, "123.45");
    assert.equal(t.body.results[0].type, "deposito");
    assert.equal(t.body.results[0].fresh, true);
    assert.equal(t.body.results[0].historical, false);
    assert.equal(await playerByExt(sample.player_id), undefined, "teste de conexao nao grava");
    const { DbService } = await import("../src/db/db.service.js");
    const db = ctx.app.get(DbService);
    const storedSingleEvent = await db.withTenant(ctx.a.tenantId, (tx) => tx.execute(sql`
      select event_id from events_raw where brand_id = ${brandId} and event_id = ${sample.event_id}
    `));
    assert.equal(storedSingleEvent.rows.length, 0, "teste de conexao nao grava evento");

    const validBatchItem = { ...sample, event_id: uid(), transaction_id: "t2" };
    const invalidBatchItem = { ...sample, event_id: uid(), transaction_id: "t3", amount_cents: "valor-invalido" };
    const batch = await api(ctx.url, cookie, `/brands/${brandId}/connection-test`, {
      method: "POST", body: JSON.stringify({ sample: [validBatchItem, invalidBatchItem] }),
    });
    assert.equal(batch.status, 201);
    assert.equal(batch.body.ok, false);
    assert.equal(batch.body.results.length, 2);
    assert.equal(batch.body.results[0].ok, true);
    assert.equal(batch.body.results[0].type, "deposito");
    assert.equal(batch.body.results[1].ok, false);
    assert.match(batch.body.results[1].reason, /invalid_payload/);
    assert.equal(await playerByExt(validBatchItem.player_id), undefined, "lote de teste nao grava jogadores");
    const storedBatchEvents = await db.withTenant(ctx.a.tenantId, (tx) => tx.execute(sql`
      select event_id from events_raw
      where brand_id = ${brandId} and event_id in (${validBatchItem.event_id}, ${invalidBatchItem.event_id})
    `));
    assert.equal(storedBatchEvents.rows.length, 0, "teste de lote nao grava eventos");

    const empty = await api(ctx.url, cookie, `/brands/${brandId}/connection-test`, {
      method: "POST", body: JSON.stringify({ sample: [] }),
    });
    assert.equal(empty.status, 201);
    assert.equal(empty.body.ok, false, "lote vazio nunca e sucesso");
    assert.equal(empty.body.results.length, 0);

    const sent = await sendEvents(ctx.url, key, sample);
    assert.equal(sent.body.results[0].status, "accepted");
    const card = await playerByExt(sample.player_id);
    assert.equal(card.totalDeposited.amount, "123.45");
    await api(ctx.url, cookie, `/brands/${brandId}/field-mapping`, { method: "PUT", body: JSON.stringify({ rules: [] }) });
  });

  test("resumo de apostas reenviado substitui o anterior; board e dashboard respondem", async () => {
    const p = uid("u");
    const base = { type: "resumo_apostas", occurred_at: ago(5), player_id: p, date: "2026-11-17", currency: "BRL" };
    await sendEvents(ctx.url, key, { ...base, event_id: uid(), bets_count: 10, stake: "100.00", payout: "50.00" });
    await sendEvents(ctx.url, key, { ...base, event_id: uid(), bets_count: 12, stake: "120.00", payout: "60.00" });
    const { DbService } = await import("../src/db/db.service.js");
    const { sql } = await import("drizzle-orm");
    const db = ctx.app.get(DbService);
    const rowsBet = await db.withTenant(ctx.a.tenantId, (tx) => tx.execute(sql`select bets_count, stake from bet_daily b join players p on p.id = b.player_id where p.external_id = ${p}`));
    assert.equal(rowsBet.rows.length, 1);
    assert.equal(rowsBet.rows[0]!.bets_count, 12);

    const board = await api(ctx.url, cookie, `/board?brandId=${brandId}`);
    assert.equal(board.status, 200);
    assert.equal(board.body.columns.length, 6);
    assert.ok(board.body.columns.find((c: any) => c.temperature === "pegando_fogo").count >= 1);
    const dash = await api(ctx.url, cookie, `/dashboard/summary?brandId=${brandId}`);
    assert.equal(dash.status, 200);
    assert.ok(Number(dash.body.depositsToday.value) > 0);
    assert.ok(dash.body.funnel.ftd >= 3);
    for (const s of dash.body.topSources) if (s.type === "organic" || s.type === "unknown") assert.equal(s.label, "");
  });
});
