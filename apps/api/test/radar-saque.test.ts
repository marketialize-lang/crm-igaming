/**
 * Radar de liquidez de saque: previsao com dados sinteticos, alerta so quando cruza o piso no horizonte, estimativa de saldo,
 * cenarios de estresse, evento saldo_canal, "nunca mexe em saque" e RLS.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
// helpers primeiro: define as variaveis de ambiente (banco de teste) antes de qualquer modulo da API ler a configuracao
import { setup, login, api, ownerQuery, sendEvents, uid, type TestCtx } from "./helpers.js";
import {
  buildSlotTable, crossTime, estimateBalance, floorHour, HOUR_MS, outflowSeries, projectBalance, quantile, redistribute, roundUpNice, shouldAlert, slotOf, suggestedTopup, weeklyExpected,
  type SlotTable,
} from "../src/liquidity/forecast.js";
import { LiquidityService } from "../src/liquidity/liquidity.service.js";

const flat = (mean: number, p90 = mean): SlotTable => Array.from({ length: 168 }, () => ({ mean, p90, n: 4 }));
const NOW = new Date("2026-03-04T10:30:00Z"); // quarta-feira

// ------------------------------------------------------------------ matematica pura
describe("previsao: media movel por hora x dia da semana e banda p90", () => {
  test("slotOf usa o fuso da casa (dia da semana + hora local)", () => {
    // 2026-03-07 (sabado) 02:30Z = sexta 23:30 em Sao Paulo (UTC-3)
    assert.equal(slotOf(new Date("2026-03-07T02:30:00Z"), "America/Sao_Paulo"), 5 * 24 + 23);
    assert.equal(slotOf(new Date("2026-03-07T02:30:00Z"), "UTC"), 6 * 24 + 2);
  });
  test("tabela: media e p90 por posicao; horas sem saque contam zero", () => {
    // sempre 100 as 20h UTC de todo sabado, e em 1 de cada 4 sabados 500 extras
    const hourly: { at: Date; amount: number }[] = [];
    const end = floorHour(NOW).getTime();
    for (let k = 1; k <= 4 * 168; k++) {
      const t = new Date(end - k * HOUR_MS);
      if (slotOf(t, "UTC") === 6 * 24 + 20) hourly.push({ at: t, amount: hourly.length === 0 ? 600 : 100 });
    }
    const table = buildSlotTable(hourly, NOW, "UTC", 4);
    const st = table[6 * 24 + 20]!;
    assert.equal(st.n, 4);
    assert.equal(Math.round(st.mean), 225); // (600+100+100+100)/4
    assert.ok(st.p90 > 400 && st.p90 <= 600, `p90 ${st.p90}`);
    assert.equal(table[2 * 24 + 3]!.mean, 0);
    assert.ok(Math.abs(quantile([1, 2, 3, 4, 5], 0.5) - 3) < 1e-9);
  });
  test("saida: pendentes saem nas proximas horas; pedidos novos saem apos o atraso tipico; hora corrente e proporcional", () => {
    const o = outflowSeries({ now: NOW, tz: "UTC", table: flat(100, 160), pending: 600, drainHours: 3, hours: 24 });
    assert.equal(o.out[0], 200); assert.equal(o.out[1], 200); assert.equal(o.out[2], 200); // 600/3 por hora, sem pedido novo ainda
    assert.equal(Math.round(o.out[3]!), 50); // pedidos da hora corrente (resta metade dela) chegam na hora 3
    assert.equal(o.out[4], 100);
    assert.ok(o.high.every((x, i) => x >= o.out[i]!), "banda alta nunca abaixo do esperado");
    assert.ok(o.high[4]! > o.out[4]!);
  });
  test("ganhos grandes recentes somam na previsao (esperado = fator, pior caso = total)", () => {
    const a = outflowSeries({ now: NOW, tz: "UTC", table: flat(0), pending: 0, drainHours: 1, hours: 48 });
    const b = outflowSeries({ now: NOW, tz: "UTC", table: flat(0), pending: 0, drainHours: 1, hours: 48, bigwin: { expected: 240, high: 480 } });
    assert.equal(a.out.reduce((x, y) => x + y, 0), 0);
    assert.equal(Math.round(b.out.reduce((x, y) => x + y, 0)), 240);
    assert.equal(Math.round(b.high.reduce((x, y) => x + y, 0)), 480);
  });
});

describe("saldo estimado e hora de zerar", () => {
  test("estimado = ultimo informado + recargas registradas depois - saques pagos depois (antes da ancora nao conta)", () => {
    const anchor = new Date("2026-03-04T08:00:00Z");
    const v = estimateBalance(1000, anchor, [{ amount: 500, at: new Date("2026-03-04T09:00:00Z") }, { amount: 999, at: new Date("2026-03-04T07:00:00Z") }], [{ amount: 300, at: NOW }, { amount: 50, at: new Date("2026-03-04T06:00:00Z") }]);
    assert.equal(v, 1200);
  });
  test("zera/cruza o piso com interpolacao dentro da hora; fora do horizonte = null", () => {
    const out = Array.from({ length: 24 }, () => 100);
    const at = crossTime(550, out, 0, new Date("2026-03-04T10:00:00Z"))!;
    assert.equal(at.toISOString(), "2026-03-04T15:30:00.000Z");
    assert.equal(crossTime(5000, out, 0, NOW), null);
    assert.equal(crossTime(0, out, 0, NOW)!.getTime(), NOW.getTime()); // ja zerado
  });
  test("recarga sugerida cobre o p90 ate a proxima janela, acima do piso, e e arredondada para cima", () => {
    const o = outflowSeries({ now: new Date("2026-03-04T10:00:00Z"), tz: "UTC", table: flat(100, 150), pending: 0, drainHours: 1, hours: 48 });
    // janela de 12h: hora 0 sem pedido novo (atraso 1h), horas 1..11 = 150 -> 1650 + piso 200 - saldo 1000 = 850
    assert.equal(suggestedTopup(1000, 200, o, 12), 850);
    assert.equal(suggestedTopup(100000, 200, o, 12), 0);
    assert.equal(roundUpNice(1234), 1300);
  });
});

describe("alerta so quando o saldo projetado cruza o piso dentro do horizonte", () => {
  const out = Array.from({ length: 168 }, () => 100);
  const base = { floor: 200, out, now: new Date("2026-03-04T10:00:00Z"), sufficient: true };
  test("cruza em ~8h: alerta com N=12, sem alerta com N=6", () => {
    const a = shouldAlert({ ...base, balance: 1000, alertHours: 12 });
    assert.ok(a && a.hours === 8, JSON.stringify(a));
    assert.equal(shouldAlert({ ...base, balance: 1000, alertHours: 6 }), null);
  });
  test("saldo folgado, saldo desconhecido ou historico insuficiente: nunca alerta; ja abaixo do piso: alerta agora", () => {
    assert.equal(shouldAlert({ ...base, balance: 1e6, alertHours: 168 }), null);
    assert.equal(shouldAlert({ ...base, balance: null, alertHours: 168 }), null);
    assert.equal(shouldAlert({ ...base, balance: 1000, alertHours: 12, sufficient: false }), null);
    assert.equal(shouldAlert({ ...base, balance: 150, alertHours: 1 })!.hours, 0);
  });
});

describe("cenarios de estresse", () => {
  test("+X% em promocao/jackpot aumenta so os pedidos novos, nao os pendentes", () => {
    const a = outflowSeries({ now: NOW, tz: "UTC", table: flat(100), pending: 300, drainHours: 1, hours: 24 });
    const b = outflowSeries({ now: NOW, tz: "UTC", table: flat(100), pending: 300, drainHours: 1, hours: 24, promoPct: 50 });
    assert.equal(a.out[0], b.out[0]);
    assert.ok(Math.abs(b.out[5]! - a.out[5]! * 1.5) < 1e-9);
  });
  test("canal fora do ar redistribui a saida para os outros, proporcional ao uso, sem perder nem criar valor", () => {
    const off = outflowSeries({ now: NOW, tz: "UTC", table: flat(100, 140), pending: 0, drainHours: 1, hours: 24 });
    const parts = redistribute(off, [weeklyExpected(flat(300)), weeklyExpected(flat(100))]);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    assert.ok(Math.abs(sum(parts[0]!.out) / sum(parts[1]!.out) - 3) < 1e-9);
    assert.ok(Math.abs(sum(parts[0]!.out) + sum(parts[1]!.out) - sum(off.out)) < 1e-6);
    assert.ok(Math.abs(sum(redistribute(off, [0, 0])[0]!.out) - sum(off.out) / 2) < 1e-6); // sem historico: partes iguais
    const proj = projectBalance(1000, 100, off, NOW);
    assert.ok(proj.zeroAtP90 === null || proj.zeroAtP90 <= (proj.zeroAtExp ?? new Date(8e15)), "pior caso zera antes do esperado");
  });
});

// ------------------------------------------------------------------ integracao (banco de teste)
let ctx: TestCtx, owner: string, agent: string, ownerB: string;
const A = () => ctx.a.tenantId;
const brand = () => ctx.a.brands[0]!;
const q = (text: string, params: unknown[] = [], t = A()) => ownerQuery(t, text, params);
const post = (p: string, body: unknown = {}, c = owner) => api(ctx.url, c, p, { method: "POST", body: JSON.stringify(body) });
const put = (p: string, body: unknown, c = owner) => api(ctx.url, c, p, { method: "PUT", body: JSON.stringify(body) });
let playerId = "";

/** 1 saque de 100 por hora (1h cheia = fluxo constante), pago 10 min depois, nos ultimos `days` dias. */
async function seedFlat(method: string, days: number, opts: { amount?: number; payMin?: number; currency?: string; idp?: string } = {}) {
  await q(`
    insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, occurred_at, first_seen_at)
    select $1, $2, $3, 'withdrawal', $9 || '-' || g, 'pago', 2, $5, $6, $5, $4,
           date_trunc('hour', now()) - g * interval '1 hour' + interval '5 minutes' + ($7 || ' minutes')::interval,
           date_trunc('hour', now()) - g * interval '1 hour' + interval '5 minutes'
    from generate_series(1, $8) g`, [A(), brand().id, playerId, method, opts.amount ?? 100, opts.currency ?? brand().currency, String(opts.payMin ?? 10), days * 24, opts.idp ?? method]);
}

before(async () => {
  ctx = await setup();
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  const ag = ctx.a.users.find((u) => u.role === "agent")!;
  owner = await login(ctx.url, o.email, o.password);
  agent = await login(ctx.url, ag.email, ag.password);
  const ob = ctx.b.users.find((u) => u.role === "owner")!;
  ownerB = await login(ctx.url, ob.email, ob.password);
  playerId = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1, $2, 'radar-1') returning id`, [A(), brand().id]))[0].id;
  assert.equal((await put("/payout/settings", { weeks: 4, alertHours: 12, windowHours: 12, bigwinFactor: 0 })).status, 200);
});
after(async () => { await ctx?.close(); });

let pix = "", gcash = "";
const radar = async (qs = "", c = owner) => (await api(ctx.url, c, `/payout/radar${qs}`)).body;
const chan = (r: any, id: string) => r.channels.find((x: any) => x.id === id);

describe("canais, saldo e previsao (API)", () => {
  test("so quem tem settings.manage cadastra canal; agente e barrado, e o radar e leitura para quem ve o painel", async () => {
    const body = { brandId: brand().id, name: "PIX", matchMethods: ["PIX", "pix_qr"], currency: brand().currency, floor: 100 };
    assert.equal((await post("/payout/channels", body, agent)).status, 403);
    const r = await post("/payout/channels", body);
    assert.equal(r.status, 201);
    pix = r.body.id;
    assert.equal((await post("/payout/channels", body)).status, 400, "nome repetido na mesma casa");
    const g = await post("/payout/channels", { brandId: brand().id, name: "GCash", matchMethods: ["gcash"], currency: brand().currency, floor: 50 });
    gcash = g.body.id;
    const rd = await radar();
    assert.deepEqual(chan(rd, pix).matchMethods, ["pix", "pix_qr"]);
    assert.equal(chan(rd, pix).balance.kind, "sem_dado");
  });

  test("menos de 14 dias de historico: 'dados insuficientes' (sem previsao e sem alerta)", async () => {
    await seedFlat("gcash", 5);
    await post(`/payout/channels/${gcash}/balance`, { balance: 60 });
    const c = chan(await radar(), gcash);
    assert.equal(c.history.sufficient, false);
    assert.equal(c.forecast, null);
    assert.equal(c.history.minDays, 14);
    const before = (await q(`select count(*)::int n from money_alerts where kind = 'liquidez_saque'`))[0].n;
    await ctx.app.get(LiquidityService).runChecks(true);
    assert.equal((await q(`select count(*)::int n from money_alerts where kind = 'liquidez_saque'`))[0].n, before);
  });

  test("previsao com fluxo constante de 100/h: 7 dias e 24h batem; banda p90 >= esperado", async () => {
    await seedFlat("pix", 30);
    await post(`/payout/channels/${pix}/balance`, { balance: 650 });
    const c = chan(await radar(), pix);
    assert.equal(c.history.sufficient, true);
    // a hora corrente e proporcional; o pedido feito na hora j sai na hora j+1 (atraso tipico de 10 min arredondado para 1h)
    assert.ok(Math.abs(c.forecast.next24h.expected - 2300) <= 100, `24h ${c.forecast.next24h.expected}`);
    assert.ok(Math.abs(c.forecast.next7d.expected - 16700) <= 100, `7d ${c.forecast.next7d.expected}`);
    assert.ok(c.forecast.next7d.p90 >= c.forecast.next7d.expected);
    assert.equal(c.forecast.series.length, 168);
    assert.equal(c.balance.kind, "informado");
    assert.equal(c.kpis.firstTrySuccess, 1);
    assert.ok(c.kpis.medianPaySeconds >= 590 && c.kpis.medianPaySeconds <= 610);
  });

  test("alerta: saldo 650, piso 100 -> cruza em ~6-7h; avisa com N=12 e NAO avisa com N=3; recarga sugerida cobre o p90 da janela", async () => {
    assert.equal((await put("/payout/settings", { alertHours: 3 })).status, 200);
    const svc = ctx.app.get(LiquidityService);
    assert.equal(await svc.runChecks(true), 0, "cruza fora do horizonte de 3h: sem alerta");
    assert.equal((await put("/payout/settings", { alertHours: 12 })).status, 200);
    assert.equal(await svc.runChecks(true), 1);
    assert.equal(await svc.runChecks(true), 0, "1 alerta por canal e janela");
    const al = (await api(ctx.url, owner, "/money/alerts?kind=liquidez_saque")).body.items;
    assert.equal(al.length, 1);
    assert.equal(al[0].code, "payout_liquidity");
    assert.equal(al[0].details.channel, "PIX");
    assert.ok(al[0].details.hours > 4 && al[0].details.hours <= 8, `horas ${al[0].details.hours}`);
    // 100 de piso + ~1000-1100 (10-11h de p90, depende do minuto atual) - 650 = ~450-550 arredondado
    assert.ok(al[0].details.suggestedTopup >= 400 && al[0].details.suggestedTopup <= 700, `recarga ${al[0].details.suggestedTopup}`);
    assert.equal(al[0].details.alternatives.length, 0, "GCash sem historico suficiente nao e sugerido");
  });

  test("registrar recarga e saque pago depois da ancora: saldo estimado = informado + recarga - pago", async () => {
    const r = await post(`/payout/channels/${pix}/topups`, { amount: 1000, note: "recarga teste" });
    assert.equal(r.status, 201);
    await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, occurred_at, first_seen_at)
             values ($1, $2, $3, 'withdrawal', 'pos-ancora', 'pago', 2, 120, $4, 120, 'pix', now(), now() - interval '1 minute')`, [A(), brand().id, playerId, brand().currency]);
    const c = chan(await radar(), pix);
    assert.equal(c.balance.kind, "estimado");
    assert.equal(c.balance.value, 650 + 1000 - 120);
    assert.equal(c.balance.topupsSince, 1000);
    assert.equal((await api(ctx.url, owner, `/payout/channels/${pix}/topups`)).body.items.length, 1);
    assert.equal((await post(`/payout/channels/${pix}/topups`, { amount: 5, at: new Date(Date.now() + 86_400_000).toISOString() })).status, 400);
  });

  test("evento saldo_canal vira a nova ancora (kind 'evento'); canal desconhecido e moeda diferente nao alteram nada", async () => {
    const key = brand();
    const ev = (channel: string, balance: string, currency?: string) => ({ event_id: uid("sc"), type: "saldo_canal", occurred_at: new Date().toISOString(), channel, balance, ...(currency ? { currency } : {}) });
    let r = await sendEvents(ctx.url, key, ev("pix_qr", "4321.50", key.currency));
    assert.equal(r.body.results[0].status, "accepted");
    const c = chan(await radar(), pix);
    assert.equal(c.balance.informed, 4321.5);
    assert.equal(c.balance.kind, "evento");
    r = await sendEvents(ctx.url, key, ev("pix", "1.00", "XXX"));
    assert.equal(r.body.results[0].status, "accepted");
    assert.equal(chan(await radar(), pix).balance.informed, 4321.5);
    r = await sendEvents(ctx.url, key, ev("canal-que-nao-existe", "1.00"));
    assert.equal(r.body.results[0].status, "accepted");
    assert.equal((await q(`select count(*)::int n from players where external_id = '_canal'`))[0].n, 0, "evento de canal nao cria jogador");
    r = await sendEvents(ctx.url, key, { event_id: uid("sc"), type: "saldo_canal", occurred_at: new Date().toISOString(), balance: "10" });
    assert.equal(r.body.results[0].status, "rejected");
  });

  test("estresse: +100% em promocao dobra a saida de pedidos novos; canal fora do ar vai para o outro e nao mostra previsao", async () => {
    await seedFlat("gcash", 30, { amount: 50, idp: "gcash2" });
    const base = chan(await radar(), pix).forecast.next24h.expected;
    const promo = chan(await radar("?promoPct=100"), pix).forecast.next24h.expected;
    assert.ok(promo > base * 1.8 && promo < base * 2.05, `${promo} vs ${base}`);
    const off = await radar(`?offline=${gcash}`);
    assert.equal(chan(off, gcash).offline, true);
    assert.equal(chan(off, gcash).forecast, null);
    assert.ok(chan(off, pix).forecast.next24h.expected > base + 800, "PIX absorve o GCash (50/h = ~1100 em 24h)");
  });

  test("o radar nunca segura, atrasa nem reordena saque: nenhuma transacao muda ao calcular, alertar ou simular estresse", async () => {
    await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, occurred_at, first_seen_at)
             values ($1, $2, $3, 'withdrawal', 'pend-1', 'solicitado', 1, 300, $4, 300, 'pix', now(), now() - interval '2 hours')`, [A(), brand().id, playerId, brand().currency]);
    const snap = async () => JSON.stringify(await q(`select transaction_id, status, occurred_at, first_seen_at, updated_at from transactions order by transaction_id`));
    const before = await snap();
    await radar("?promoPct=300"); await ctx.app.get(LiquidityService).runChecks(true); await radar(`?offline=${pix}`);
    assert.equal(await snap(), before);
    const c = chan(await radar(), pix);
    assert.equal(c.pending.count, 1);
    assert.equal(c.pending.amount, 300);
    assert.ok(c.pending.oldestSeconds >= 7100);
  });

  test("KPIs: redeposito de quem foi pago no prazo vs atrasado (descritivo) e limite por saque so informa", async () => {
    await post("/payout/channels", { brandId: brand().id, name: "USDT", matchMethods: ["usdt"], currency: brand().currency, floor: 10, perWithdrawalLimit: 100 });
    const usdt = (await radar()).channels.find((x: any) => x.name === "USDT").id;
    const dep = async (id: string, ext: string, payHours: number, redeposit: boolean) => {
      const p = (await q(`insert into players (tenant_id, brand_id, external_id) values ($1, $2, $3) returning id`, [A(), brand().id, ext]))[0].id;
      await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, occurred_at, first_seen_at)
               values ($1, $2, $3, 'withdrawal', $4, 'pago', 2, 80, $5, 80, 'usdt', now() - interval '10 days', now() - interval '10 days' - ($6 || ' hours')::interval)`, [A(), brand().id, p, id, brand().currency, String(payHours)]);
      if (redeposit) await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, occurred_at, first_seen_at)
               values ($1, $2, $3, 'deposit', $4, 'confirmado', 3, 50, $5, 50, now() - interval '8 days', now() - interval '8 days')`, [A(), brand().id, p, `d-${id}`, brand().currency]);
    };
    await dep("u1", "u1", 1, true); await dep("u2", "u2", 2, true); await dep("u3", "u3", 3, false);       // no prazo (SLA padrao 24h): 2 de 3 voltaram
    await dep("u4", "u4", 40, false); await dep("u5", "u5", 50, true);                                      // atrasados: 1 de 2
    await q(`insert into transactions (tenant_id, brand_id, player_id, kind, transaction_id, status, state_rank, amount, currency, amount_base, method, occurred_at, first_seen_at)
             values ($1, $2, $3, 'withdrawal', 'big', 'solicitado', 1, 500, $4, 500, 'usdt', now(), now())`, [A(), brand().id, playerId, brand().currency]);
    const c = chan(await radar(), usdt);
    assert.deepEqual([c.kpis.redeposit.onTime.n, c.kpis.redeposit.onTime.redeposited, c.kpis.redeposit.late.n, c.kpis.redeposit.late.redeposited], [3, 2, 2, 1]);
    assert.equal(c.pending.overPerWithdrawalLimit, 1);
    assert.equal(c.pending.count, 1);
  });

  test("canais padrao (PIX, e-wallet, USDT) para comecar; repetir nao duplica; agente e barrado", async () => {
    const b2 = ctx.a.brands[1]!.id;
    const ag = await post("/payout/channels/defaults", { brandId: b2 }, agent); assert.equal(ag.status, 403, JSON.stringify(ag.body));
    assert.equal((await post("/payout/channels/defaults", { brandId: b2 })).body.created, 3);
    assert.equal((await post("/payout/channels/defaults", { brandId: b2 })).body.created, 0);
    const list = (await radar(`?brandId=${b2}`)).channels;
    assert.deepEqual(list.map((c: any) => c.name).sort(), ["E-wallet", "PIX", "USDT"]);
    assert.equal(list[0].currency, ctx.a.brands[1]!.currency);
  });

  test("configuracao: limites validos (historico minimo >= 14, semanas 4-8) e valores salvos voltam", async () => {
    assert.equal((await put("/payout/settings", { minHistoryDays: 7 })).status, 400);
    assert.equal((await put("/payout/settings", { weeks: 9 })).status, 400);
    assert.equal((await put("/payout/settings", { stressPromoPct: 40, windowHours: 24 }, agent)).status, 403);
    const r = await put("/payout/settings", { stressPromoPct: 40, windowHours: 24 });
    assert.equal(r.body.stressPromoPct, 40);
    assert.equal((await api(ctx.url, owner, "/payout/settings")).body.windowHours, 24);
  });
});

describe("RLS", () => {
  test("outro tenant nao ve canais, recargas nem configuracao; nao altera nada; sem tenant (crm_app) nao ve nada", async () => {
    const rb = await radar("", ownerB);
    assert.equal(rb.channels.length, 0);
    assert.equal(rb.alerts.length, 0);
    assert.equal((await api(ctx.url, ownerB, `/payout/channels/${pix}/topups`)).status, 404);
    assert.equal((await post(`/payout/channels/${pix}/topups`, { amount: 10 }, ownerB)).status, 404);
    assert.equal((await post(`/payout/channels/${pix}/balance`, { balance: 1 }, ownerB)).status, 404);
    assert.equal((await api(ctx.url, ownerB, `/payout/channels/${pix}`, { method: "DELETE" })).status, 404);
    assert.equal((await post("/payout/channels", { brandId: brand().id, name: "intruso", currency: "BRL" }, ownerB)).status, 404);
    assert.equal((await q(`select count(*)::int n from payout_channels`, [], ctx.b.tenantId))[0].n, 0);
    assert.equal((await q(`select count(*)::int n from payout_topups`, [], ctx.b.tenantId))[0].n, 0);
    const { default: pg } = await import("pg");
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    try {
      for (const t of ["payout_channels", "payout_topups", "payout_settings"]) {
        assert.equal((await c.query(`select count(*)::int n from ${t}`)).rows[0].n, 0, `${t} sem tenant deve ser vazio`);
      }
    } finally { await c.end(); }
  });
});
