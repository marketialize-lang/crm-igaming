/**
 * Regressao dos defeitos do QA independente da fase 2 (docs/avaliacao/fase2-a2-componentes.md, secao 3).
 * W-1 esta em http.test.ts (precisa do servidor HTTP).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { GatewayEvent } from "../contract.js";
import { brandPolicySchema, effectiveOptOutKeywords } from "../contract.js";
import { matchKeyword } from "../policy.js";
import { ProviderError, type Provider } from "../providers/types.js";
import { account, BRAND, harness, NOON_SP, request, sleep, TENANT } from "./helpers.js";

const BRAND2 = "22222222-2222-4222-8222-333333333333";
const PHONE = "+5511988887777";
let nIn = 0;
const inbound = (accountId: string, text = "Oi", at = NOON_SP) =>
  ({ type: "inbound" as const, accountId, providerMessageId: `wamid.in.${++nIn}`, fromPhone: PHONE, text, mediaType: null, replyToProviderMessageId: null, at });
const reason = (o: { kind: string; reason?: unknown }) => (o.kind === "blocked" ? `blocked:${String(o.reason)}` : o.kind);
const statusEvents = (events: GatewayEvent[], requestId: string) =>
  events.filter((e): e is Extract<GatewayEvent, { type: "message.status" }> => e.type === "message.status" && e.requestId === requestId);

// ---------------------------------------------------------------------------- W-2
test("W-2: service com campaignId/journeyRunId/template respeita limite diario e silencio; resposta pura nao", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  await h.gw.handleProviderEvent(inbound("acc-a"));
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  assert.equal(reason(await h.gw.handleSend(request())), "blocked:daily_cap");
  // campanha disfarcada de service: barrada pelo limite (W5g)
  const camp = request({ category: "service", campaignId: "camp-1", journeyRunId: "jr-1", message: { kind: "text", text: "Bonus 200% so hoje", previewUrl: false } });
  assert.equal(reason(await h.gw.handleSend(camp)), "blocked:daily_cap");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", journeyRunId: "jr-2" }))), "blocked:daily_cap");
  // resposta pura do atendente continua isenta do limite
  assert.equal((await h.gw.handleSend(request({ category: "service" }))).kind, "sent");
  await h.sim.close();
});

test("W-2: service com campanha no silencio e adiado; resposta pura no silencio sai; menor bloqueia os dois", async () => {
  const late = new Date("2026-11-19T02:30:00Z"); // 23:30 em Sao Paulo
  const h = harness({ now: () => late });
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  await h.gw.handleProviderEvent(inbound("acc-a", "Oi", new Date(late.getTime() - 60_000)));
  const camp = await h.gw.handleSend(request({ category: "service", campaignId: "c1" }));
  assert.equal(camp.kind, "defer");
  assert.equal(camp.kind === "defer" && camp.until.toISOString(), "2026-11-19T11:00:00.000Z");
  assert.equal((await h.gw.handleSend(request({ category: "service" }))).kind, "sent");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", recipient: { isMinor: true } }))), "blocked:minor");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", recipient: { selfExcluded: true } }))), "blocked:self_excluded");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", recipient: { riskLocked: true } }))), "blocked:risk_locked");
  // casa pausada: a campanha disfarcada para; a resposta pura continua
  await h.gw.handleControl({ type: "brand.pause", tenantId: TENANT, brandId: BRAND, reason: "teste" });
  const h2 = harness();
  await h2.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  await h2.gw.handleProviderEvent(inbound("acc-a"));
  await h2.gw.handleControl({ type: "brand.pause", tenantId: TENANT, brandId: BRAND, reason: "teste" });
  assert.equal(reason(await h2.gw.handleSend(request({ category: "service", campaignId: "c1" }))), "blocked:brand_paused");
  assert.equal((await h2.gw.handleSend(request({ category: "service" }))).kind, "sent");
  await h.sim.close();
  await h2.sim.close();
});

// ---------------------------------------------------------------------------- W-3 / W-10
test("W-3: janela de 24h e por numero — escrever para um numero nao libera service por outro (nem de outra casa)", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-c", brandId: BRAND2, phoneNumber: "+5511900000003" }) });
  await sleep(10);
  await h.gw.handleProviderEvent(inbound("acc-a"));
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", accountId: "acc-b" }))), "blocked:outside_service_window");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", brandId: BRAND2 }))), "blocked:outside_service_window");
  assert.equal(reason(await h.gw.handleSend(request({ category: "service", brandId: BRAND2, accountId: "acc-c" }))), "blocked:outside_service_window");
  const ok = await h.gw.handleSend(request({ category: "service" })); // sticky = acc-a
  assert.equal(ok.kind === "sent" && ok.accountId, "acc-a");
  await h.sim.close();
});

test("W-10: mensagem antiga entregue fora de ordem nao encurta a janela", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  await h.gw.handleProviderEvent(inbound("acc-a", "Oi", new Date(NOON_SP.getTime() - 60_000)));
  await h.gw.handleProviderEvent(inbound("acc-a", "msg velha", new Date(NOON_SP.getTime() - 30 * 3600_000)));
  assert.equal((await h.store.getLastInbound(TENANT, "acc-a", h.gw["d"].personKey(TENANT, PHONE)))?.getTime(), NOON_SP.getTime() - 60_000);
  assert.equal((await h.gw.handleSend(request({ category: "service" }))).kind, "sent");
  await h.sim.close();
});

// ---------------------------------------------------------------------------- W-4
test("W-4: fuso invalido devolve blocked:invalid_request para a API e nao trava o requestId", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  const bad = request({ recipient: { timezone: "Mars/Olympus" } });
  assert.equal(reason(await h.gw.handleSend(bad)), "blocked:invalid_request");
  const ev = statusEvents(h.events, bad.requestId);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.status, "blocked");
  assert.equal(ev[0]!.reason, "invalid_request");
  // a API corrige o fuso e reenvia o MESMO requestId: sai normalmente
  const fixed = { ...bad, recipient: { ...bad.recipient, timezone: "America/Sao_Paulo" } };
  assert.equal((await h.gw.handleSend(fixed)).kind, "sent");
  await h.sim.close();
});

test("W-4: erro inesperado antes do envio libera o requestId (a fila tenta de novo)", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  const orig = h.store.getPolicy.bind(h.store);
  h.store.getPolicy = async () => { throw new Error("redis caiu"); };
  const r = request();
  await assert.rejects(h.gw.handleSend(r), /redis caiu/);
  h.store.getPolicy = orig;
  assert.equal((await h.gw.handleSend(r)).kind, "sent");
  await h.sim.close();
});

// ---------------------------------------------------------------------------- W-5
async function stickyTo(h: ReturnType<typeof harness>, id: string) {
  await h.gw.handleProviderEvent(inbound(id));
  assert.equal(await h.store.getSticky(TENANT, BRAND, h.gw["d"].personKey(TENANT, PHONE)), id);
}

test("W-5: numero desligado pelo dono (saudavel) libera a conversa para outro numero conectado e registra a transferencia", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
  await sleep(10);
  await stickyTo(h, "acc-a");
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a", enabled: false }) });
  const r = request();
  const out = await h.gw.handleSend(r);
  assert.equal(out.kind === "sent" && out.accountId, "acc-b");
  const tr = h.events.find((e) => e.type === "conversation.transferred");
  assert.ok(tr && tr.type === "conversation.transferred");
  assert.deepEqual([tr.fromAccountId, tr.toAccountId, tr.reason, tr.requestId], ["acc-a", "acc-b", "disabled", r.requestId]);
  assert.ok(!JSON.stringify(tr).includes("988887777"), "sem celular no evento");
  assert.equal(await h.store.getSticky(TENANT, BRAND, h.gw["d"].personKey(TENANT, PHONE)), "acc-b");
  // a janela de 24h NAO e transferida: a pessoa escreveu para acc-a, nao para acc-b
  assert.equal(reason(await h.gw.handleSend(request({ category: "service" }))), "blocked:outside_service_window");
  await h.sim.close();
});

test("W-5: numero restringido continua prendendo a conversa depois de desligado OU removido (regra A1)", async () => {
  for (const how of ["disable", "remove"] as const) {
    const h = harness();
    await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
    await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
    await sleep(10);
    await stickyTo(h, "acc-a");
    await h.gw.handleProviderEvent({ type: "account", accountId: "acc-a", status: "restricted", detail: "teste" });
    await h.gw.handleControl({ type: "brand.resume", tenantId: TENANT, brandId: BRAND });
    if (how === "disable") await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a", enabled: false }) });
    else await h.gw.handleControl({ type: "account.remove", tenantId: TENANT, accountId: "acc-a" } as never);
    assert.equal(reason(await h.gw.handleSend(request())), "blocked:account_unavailable", how);
    assert.ok(!h.events.some((e) => e.type === "conversation.transferred"), how);
    await h.sim.close();
  }
});

test("W-5: numero saudavel removido tambem libera a conversa (desligar e remover agora se comportam igual)", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
  await sleep(10);
  await stickyTo(h, "acc-a");
  await h.gw.handleControl({ type: "account.remove", tenantId: TENANT, accountId: "acc-a" } as never);
  const out = await h.gw.handleSend(request());
  assert.equal(out.kind === "sent" && out.accountId, "acc-b");
  const tr = h.events.find((e) => e.type === "conversation.transferred");
  assert.equal(tr?.type === "conversation.transferred" && tr.reason, "removed");
  await h.sim.close();
});

// ---------------------------------------------------------------------------- W-6
test("W-6: TD/ALTO so valem como mensagem inteira; 退订 vale em frase chinesa de ate 30 caracteres", () => {
  const kws = effectiveOptOutKeywords(brandPolicySchema.parse({}));
  for (const t of ["td bem?", "som alto", "TD de bom", "ta alto"]) assert.equal(matchKeyword(t, kws), null, t);
  for (const t of ["TD", "td", "Alto!", "我想退订这个服务的所有消息谢谢", "请帮我取消订阅这个号码的全部推送消息"]) assert.ok(matchKeyword(t, kws), t);
  // palavra CJK comum (停止) continua so em mensagem curta
  assert.equal(matchKeyword("我们停止了这个活动吗还是会继续呢请告诉我", kws), null);
});

// ---------------------------------------------------------------------------- W-7
test("W-7: limite por pessoa usa o MENOR teto entre as casas do dono", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-c", brandId: BRAND2, phoneNumber: "+5511900000003" }) });
  await h.gw.handleControl({ type: "brand.policy", tenantId: TENANT, brandId: BRAND2, policy: { dailyCapPerPerson: 5 } });
  await sleep(10);
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  assert.equal(reason(await h.gw.handleSend(request({ brandId: BRAND2 }))), "blocked:daily_cap");
  await h.sim.close();
});

// ---------------------------------------------------------------------------- W-8 / W-11
test("W-8: template_required do provedor devolve a reserva do limite da pessoa", async () => {
  let calls = 0;
  const fake: Provider = {
    kind: "plugin:tpl",
    supportsTemplates: true,
    requiresRiskAcceptance: false,
    connect: async () => {},
    disconnect: async () => {},
    send: async () => {
      calls++;
      throw new ProviderError("sem template", "template_required", false, "request");
    },
    close: async () => {},
  };
  const h = harness({ extraProviders: [["plugin:tpl", fake]] });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-t", provider: "plugin:tpl", simulated: undefined }) });
  await h.store.setRuntime("acc-t", { status: "connected" });
  for (let i = 0; i < 3; i++) assert.equal(reason(await h.gw.handleSend(request())), "blocked:template_required");
  assert.equal(calls, 3, "o 3o pedido nao foi barrado por daily_cap: as reservas voltaram");
  await h.sim.close();
});

test("W-11: template sem fallbackText numa casa so com simulado -> template_required", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  assert.equal(reason(await h.gw.handleSend(request({ message: { kind: "template", name: "x", language: "pt_BR", bodyParams: [], buttons: [] } as never }))), "blocked:template_required");
  await h.sim.close();
});

// ---------------------------------------------------------------------------- W-9
test("W-9: status antes do mapeamento nao e marcado como visto; status de outra conta e ignorado", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
  const st = (accountId: string) => ({ type: "status" as const, accountId, providerMessageId: "wamid.OUT.1", status: "delivered" as const, at: NOON_SP });
  await h.gw.handleProviderEvent(st("acc-a")); // chegou antes do mapMessage
  await h.store.mapMessage("wamid.OUT.1", { requestId: "req-1", tenantId: TENANT, brandId: BRAND, playerId: "p1", accountId: "acc-a" });
  await h.gw.handleProviderEvent(st("acc-b")); // de outra conta: ignorado
  assert.equal(statusEvents(h.events, "req-1").length, 0);
  await h.gw.handleProviderEvent(st("acc-a")); // reentrega: agora processa
  await h.gw.handleProviderEvent(st("acc-a")); // repeticao: deduplicada
  assert.deepEqual(statusEvents(h.events, "req-1").map((e) => e.status), ["delivered"]);
  await h.sim.close();
});
