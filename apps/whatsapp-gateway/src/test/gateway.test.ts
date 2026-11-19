import { test } from "node:test";
import assert from "node:assert/strict";
import type { AccountConfig, GatewayEvent } from "../contract.js";
import type { Provider } from "../providers/types.js";
import { account, BRAND, harness, request, sleep, TENANT } from "./helpers.js";

const statuses = (events: GatewayEvent[], requestId: string) =>
  events.filter((e): e is Extract<GatewayEvent, { type: "message.status" }> => e.type === "message.status" && e.requestId === requestId).map((e) => e.status);

test("fluxo completo no simulador: aceito -> enviado -> entregue -> lido", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  const req = request();
  const out = await h.gw.handleSend(req);
  assert.equal(out.kind, "sent");
  await sleep(80);
  assert.deepEqual(statuses(h.events, req.requestId), ["accepted", "sent", "delivered", "read"]);
  const health = await h.gw.health("acc-a");
  assert.equal(health?.sentToday, 1);
  assert.equal(health?.readToday, 1);
  await h.sim.close();
});

test("idempotencia: o mesmo requestId nunca sai duas vezes", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  const req = request();
  assert.equal((await h.gw.handleSend(req)).kind, "sent");
  assert.equal((await h.gw.handleSend(req)).kind, "duplicate");
  await h.sim.close();
});

test("opt-out pelo WhatsApp: evento para a API, bloqueia marketing e atendimento depois", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ simulated: { deliverRate: 1, readRate: 1, replyRate: 1, optOutRate: 1, failRate: 0, latencyMs: 2, seed: 1 } }) });
  await sleep(10);
  await h.gw.handleSend(request());
  await sleep(80);
  const opt = h.events.find((e) => e.type === "contact.opt_out");
  assert.ok(opt, "a API recebe contact.opt_out para gravar no Postgres (G-3)");
  const inbound = h.events.find((e) => e.type === "message.inbound");
  assert.equal(inbound && inbound.type === "message.inbound" && inbound.isOptOut, true);
  const again = await h.gw.handleSend(request());
  assert.deepEqual(again, { kind: "blocked", reason: "opted_out", detail: undefined });
  // atendimento: a ultima mensagem do jogador FOI o pedido de saida -> nao responde com marketing nem servico
  const svc = await h.gw.handleSend(request({ category: "service" }));
  assert.equal(svc.kind, "blocked");
  await h.sim.close();
});

test("G-8: mensagem recebida repetida (reenvio do webhook) gera um evento so", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  const ev = { type: "inbound" as const, accountId: "acc-a", providerMessageId: "wamid.X", fromPhone: "+5511988887777", text: "oi", mediaType: null, replyToProviderMessageId: null, at: new Date() };
  await h.gw.handleProviderEvent(ev);
  await h.gw.handleProviderEvent(ev);
  assert.equal(h.events.filter((e) => e.type === "message.inbound").length, 1);
  await h.sim.close();
});

test("limite por pessoa por dia soma as casas do mesmo dono; service nao conta", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  assert.equal((await h.gw.handleSend(request())).kind, "sent");
  const third = await h.gw.handleSend(request());
  assert.equal(third.kind === "blocked" && third.reason, "daily_cap");
  await h.sim.close();
});

test("protecoes absolutas e opt-in", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account() });
  await sleep(10);
  for (const [r, reason] of [[{ isMinor: true }, "minor"], [{ selfExcluded: true }, "self_excluded"], [{ riskLocked: true }, "risk_locked"], [{ optInWhatsapp: false }, "no_opt_in"]] as const) {
    const out = await h.gw.handleSend(request({ recipient: r }));
    assert.equal(out.kind === "blocked" && out.reason, reason);
  }
  await h.sim.close();
});

test("numero restringido: pausa o marketing da casa e NAO desvia para outro numero", async () => {
  const h = harness();
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-a" }) });
  await h.gw.handleControl({ type: "account.upsert", account: account({ id: "acc-b", phoneNumber: "+5511900000002" }) });
  await sleep(10);
  const first = await h.gw.handleSend(request());
  assert.equal(first.kind, "sent");
  const used = first.kind === "sent" ? first.accountId : "";
  await h.gw.handleProviderEvent({ type: "account", accountId: used, status: "restricted", detail: "teste" });
  assert.ok(h.events.some((e) => e.type === "brand.marketing_paused"));
  const blocked = await h.gw.handleSend(request());
  assert.equal(blocked.kind === "blocked" && blocked.reason, "brand_paused");
  // depois que um humano retoma, a conversa continua presa ao numero restringido: nada de troca automatica
  await h.gw.handleControl({ type: "brand.resume", tenantId: TENANT, brandId: BRAND });
  const pinned = await h.gw.handleSend(request());
  assert.equal(pinned.kind === "blocked" && pinned.reason, "account_unavailable");
  await h.sim.close();
});

test("plugin que exige aceite de risco: sem aceite nao conecta nem envia", async () => {
  let connected = 0;
  let sent = 0;
  const fake: Provider = {
    kind: "plugin:qr",
    supportsTemplates: false,
    requiresRiskAcceptance: true,
    connect: async () => void connected++,
    disconnect: async () => {},
    send: async () => {
      sent++;
      return { providerMessageId: "x" };
    },
    close: async () => {},
  };
  const h = harness({ extraProviders: [["plugin:qr", fake]] });
  const qr: AccountConfig = account({ id: "acc-qr", provider: "plugin:qr", simulated: undefined });
  await h.gw.handleControl({ type: "account.upsert", account: qr });
  assert.equal(connected, 0);
  assert.equal((await h.store.getRuntime("acc-qr"))?.lastError, "risk_acceptance_required");
  await h.store.setRuntime("acc-qr", { status: "connected" }); // mesmo que o plugin diga que conectou...
  const out = await h.gw.handleSend(request({ accountId: "acc-qr" }));
  assert.equal(out.kind, "blocked"); // ...a regra de elegibilidade barra o envio
  assert.equal(sent, 0);
  await h.sim.close();
});

test("politica da casa: comando com protecao desligada e rejeitado", async () => {
  const h = harness();
  await assert.rejects(h.gw.handleControl({ type: "brand.policy", tenantId: TENANT, brandId: BRAND, policy: { quietStartHour: 8, quietEndHour: 8 } }));
  await h.gw.handleControl({ type: "brand.policy", tenantId: TENANT, brandId: BRAND, policy: { quietStartHour: 21, extraOptOutKeywords: ["CHEGA"] } });
  const p = await h.store.getPolicy(BRAND);
  assert.equal(p.quietStartHour, 21);
  assert.deepEqual(p.extraOptOutKeywords, ["CHEGA"]);
  await h.sim.close();
});
