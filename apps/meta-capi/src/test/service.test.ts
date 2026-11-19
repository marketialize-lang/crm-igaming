import { test } from "node:test";
import assert from "node:assert/strict";
import { encryptSecret } from "../crypto.js";
import { GraphProvider, classifyGraphError } from "../providers/graph.js";
import { CapiError, type CapiBatchInput, type CapiBatchResult, type CapiProvider } from "../providers/types.js";
import { backoffMs } from "../service.js";
import { BRAND, ENC, harness, NOW, pixel, request, TENANT, TOKEN } from "./helpers.js";

class FakeProvider implements CapiProvider {
  readonly kind = "graph" as const;
  calls: CapiBatchInput[] = [];
  constructor(private readonly respond: (i: CapiBatchInput) => CapiBatchResult) {}
  async sendBatch(i: CapiBatchInput) {
    this.calls.push(i);
    return this.respond(i);
  }
}

test("1o deposito => Purchase + FTD; 2o => Purchase + SegundoDeposito; 3o => so Purchase; cadastro => CompleteRegistration", async () => {
  const { svc, store, logs, sim } = harness();
  await store.upsertPixel(pixel());
  await svc.handleSend(request({ event: { depositSeq: 1 } }));
  await svc.handleSend(request({ event: { depositSeq: 2 } }));
  await svc.handleSend(request({ event: { depositSeq: 3 } }));
  await svc.handleSend(request({ source: "cadastro", event: { depositSeq: undefined, amount: undefined, currency: undefined } }));
  const names = sim.received.map((b) => b.events.map((e) => e.event_name));
  assert.deepEqual(names, [["Purchase", "FTD"], ["Purchase", "SegundoDeposito"], ["Purchase"], ["CompleteRegistration"]]);
  assert.equal(logs.filter((l) => l.status === "enviado").length, 6);
  assert.ok(logs.every((l) => l.eventsReceived !== undefined && l.fbtraceId?.startsWith("sim.")));
  const reg = sim.received[3]!.events[0]!;
  assert.equal(reg.custom_data, undefined, "cadastro sem valor");
});

test("o mesmo deposito reenviado (duplicado) gera 1 envio a Meta", async () => {
  const { svc, store, sim } = harness();
  await store.upsertPixel(pixel());
  const req = request({ event: { eventId: "dep-dup", depositSeq: 3 } });
  const a = await svc.handleSend(req);
  const b = await svc.handleSend(req);
  const [c, d] = await Promise.all([svc.handleSend({ ...req, requestId: "outra" }), svc.handleSend(req)]);
  assert.equal(sim.received.length, 1);
  assert.equal(a.kind === "done" && a.enviados, 1);
  assert.equal(b.kind === "done" && b.duplicados, 1);
  assert.equal(c.kind === "done" && d.kind === "done" && c.duplicados + d.duplicados, 2);
});

test("menor, autoexcluido ou sem consentimento (quando exigido) => suprimido com motivo no log, nada enviado", async () => {
  const { svc, store, logs, sim } = harness();
  await store.upsertPixel(pixel({ exigirConsentimentoAds: true }));
  await svc.handleSend(request({ flags: { birthYear: 2010 } }));
  await svc.handleSend(request({ flags: { selfExcluded: true } }));
  await svc.handleSend(request({ flags: { consentAds: null } }));
  assert.equal(sim.received.length, 0);
  assert.deepEqual(logs.map((l) => [l.status, l.eventName, l.motivo]), [
    ["suprimido", "Purchase", "menor_de_idade"], ["suprimido", "FTD", "menor_de_idade"],
    ["suprimido", "Purchase", "autoexclusao"], ["suprimido", "FTD", "autoexclusao"],
    ["suprimido", "Purchase", "sem_consentimento_ads"], ["suprimido", "FTD", "sem_consentimento_ads"],
  ]);
  const [h] = await svc.health();
  assert.deepEqual(h!.h24.suprimido, { menor_de_idade: 2, autoexclusao: 2, sem_consentimento_ads: 2 });
  assert.equal(h!.h24.taxaSucesso, null);
});

test("lote: pedidos simultaneos saem numa chamada so; erro de dados isola o evento ruim e envia o resto", async () => {
  const fake = new FakeProvider((i) => (i.events.some((e) => e.event_id === "ruim") ? { ok: false, error: new CapiError("Invalid parameter", "100", "data") } : { ok: true, eventsReceived: i.events.length, messages: [] }));
  const { svc, store, logs } = harness({ providers: [["graph", fake]], lingerMs: 20 });
  await store.upsertPixel(pixel({ provider: "graph" }));
  const reqs = ["a", "b", "ruim", "c"].map((id) => request({ event: { eventId: id, depositSeq: 3 } }));
  const outs = await Promise.all(reqs.map((r) => svc.handleSend(r)));
  assert.equal(fake.calls[0]!.events.length, 4, "1 chamada com os 4 eventos");
  assert.equal(fake.calls.length, 1 + 4, "depois do erro de dados, reenvio 1 a 1");
  assert.deepEqual(outs.map((o) => o.kind === "done" && [o.enviados, o.erros]), [[1, 0], [1, 0], [0, 1], [1, 0]]);
  const err = logs.find((l) => l.status === "erro")!;
  assert.equal(err.sourceEventId, "ruim");
  assert.equal(err.errorCode, "100");
  assert.equal(fake.calls[0]!.accessToken, TOKEN, "token decifrado so na hora do envio");
});

test("lote respeita o maximo por chamada", async () => {
  const fake = new FakeProvider((i) => ({ ok: true, eventsReceived: i.events.length, messages: [] }));
  const { svc, store } = harness({ providers: [["graph", fake]], lingerMs: 50, maxBatch: 3 });
  await store.upsertPixel(pixel({ provider: "graph" }));
  await Promise.all(Array.from({ length: 7 }, (_, i) => svc.handleSend(request({ event: { eventId: `m${i}`, depositSeq: 3 } }))));
  assert.deepEqual(fake.calls.map((c) => c.events.length), [3, 3, 1]);
});

test("retentativa exponencial (30s, 60s...) e desistencia depois de 24h; erro 4xx de dados sem retentativa", async () => {
  let now = NOW;
  const fake = new FakeProvider(() => ({ ok: false, error: new CapiError("Service temporarily unavailable", "2", "transient") }));
  const { svc, store, logs } = harness({ providers: [["graph", fake]], now: () => now });
  await store.upsertPixel(pixel({ provider: "graph" }));
  const req = request({ event: { eventId: "r1", depositSeq: 3 } });
  const o1 = await svc.handleSend(req, { attempt: 0, firstAttemptAt: NOW.toISOString() });
  assert.deepEqual(o1, { kind: "retry", delayMs: 30_000, motivo: "Service temporarily unavailable" });
  const o2 = await svc.handleSend(req, { attempt: 1, firstAttemptAt: NOW.toISOString() });
  assert.equal(o2.kind === "retry" && o2.delayMs, 60_000);
  assert.equal(logs.filter((l) => l.status === "retentando").length, 2);
  now = new Date(NOW.getTime() + 23.9 * 3_600_000);
  const o3 = await svc.handleSend({ ...req, event: { ...req.event, occurredAt: now.toISOString(), receivedAt: now.toISOString() } }, { attempt: 12, firstAttemptAt: NOW.toISOString() });
  assert.equal(o3.kind === "done" && o3.erros, 1);
  assert.match(logs.at(-1)!.motivo!, /desistiu \(24h/);
  assert.equal(backoffMs(20), 3_600_000, "teto de 1h entre tentativas");
  assert.equal(backoffMs(0, 300_000), 300_000, "respeita retry-after");
});

test("erro de dados de 1 evento: erro no log, sem retentativa; 'reenviar' do log tenta de novo; evento enviado nunca e reenviado", async () => {
  let bad = true;
  const fake = new FakeProvider((i) => (bad ? { ok: false, error: new CapiError("Invalid parameter", "100", "data") } : { ok: true, eventsReceived: i.events.length, messages: [] }));
  const { svc, store } = harness({ providers: [["graph", fake]] });
  await store.upsertPixel(pixel({ provider: "graph" }));
  const req = request({ event: { eventId: "x1", depositSeq: 3 } });
  assert.equal((await svc.handleSend(req)).kind, "done");
  const again = await svc.handleSend(req);
  assert.equal(again.kind === "done" && again.duplicados, 1, "sem reenvio automatico");
  bad = false;
  const re = await svc.handleSend({ ...req, reenvio: true });
  assert.equal(re.kind === "done" && re.enviados, 1);
  const re2 = await svc.handleSend({ ...req, reenvio: true });
  assert.equal(re2.kind === "done" && re2.duplicados, 1);
});

test("modo teste: botao 'Enviar evento de teste' e homologacao mandam test_event_code; sem codigo => erro", async () => {
  const { svc, store, sim, logs } = harness();
  await store.upsertPixel(pixel());
  await svc.handleSend(request({ teste: true, event: { eventId: "t1", depositSeq: 3 } }));
  await svc.handleSend(request({ event: { eventId: "p1", depositSeq: 3 } }));
  assert.deepEqual(sim.received.map((b) => b.testEventCode), ["TEST12345", undefined]);
  assert.equal(logs[0]!.teste, true);
  await store.upsertPixel(pixel({ modoTeste: true }));
  await svc.handleSend(request({ event: { eventId: "p2", depositSeq: 3 } }));
  assert.equal(sim.received.at(-1)!.testEventCode, "TEST12345");
  await store.upsertPixel(pixel({ testEventCode: undefined }));
  const o = await svc.handleSend(request({ teste: true, event: { eventId: "t2", depositSeq: 3 } }));
  assert.equal(o.kind === "done" && o.erros, 1);
  assert.equal(logs.at(-1)!.motivo, "sem_codigo_de_teste");
});

test("userEnc (dados do jogador criptografados na fila) e casa de outro dono", async () => {
  const { svc, store, sim, logs } = harness();
  await store.upsertPixel(pixel());
  const user = { email: "a@b.co", phone: "+5511900001111", country: "BR" };
  await svc.handleSend(request({ user: undefined, userEnc: encryptSecret(JSON.stringify(user), ENC), event: { eventId: "enc1", depositSeq: 3 } }));
  assert.equal(sim.received[0]!.events[0]!.user_data.em!.length, 1);
  await svc.handleSend(request({ user: undefined, userEnc: "v1.a.b.c", event: { eventId: "enc2", depositSeq: 3 } }));
  assert.equal(logs.at(-1)!.motivo, "user_enc_invalido");
  await svc.handleSend(request({ tenantId: "33333333-3333-4333-8333-333333333333", event: { eventId: "outro", depositSeq: 3 } }));
  assert.equal(logs.at(-1)!.motivo, "casa_de_outro_dono");
  assert.equal(sim.received.length, 1);
});

test("pedido invalido, pixel desligado e provedor indisponivel nao travam a fila", async () => {
  const { svc, store, logs } = harness();
  const o = await svc.handleSend({ requestId: "x", tenantId: TENANT, brandId: BRAND, source: "deposito" });
  assert.equal(o.kind === "done" && o.erros, 1);
  assert.match(logs.at(-1)!.motivo!, /pedido_invalido/);
  await svc.handleSend(request());
  assert.equal(logs.at(-1)!.motivo, "pixel_desligado");
  await store.upsertPixel(pixel({ provider: "graph" }));
  await svc.handleSend(request({ event: { depositSeq: 3 } }));
  assert.equal(logs.at(-1)!.motivo, "provedor_indisponivel");
});

test("GraphProvider: URL fixa da Graph API, token no CORPO (nunca na URL), test_event_code e resposta da Meta", async () => {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    seen.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ events_received: 2, messages: [], fbtrace_id: "AbC" }), { status: 200 });
  }) as unknown as typeof fetch;
  const { svc, store, logs } = harness({ providers: [["graph", new GraphProvider(fetchFn)]] });
  await store.upsertPixel(pixel({ provider: "graph", modoTeste: true }));
  await svc.handleSend(request());
  assert.equal(seen[0]!.url, "https://graph.facebook.com/v23.0/123456789012345/events");
  assert.ok(!seen[0]!.url.includes(TOKEN));
  assert.equal(seen[0]!.body.access_token, TOKEN);
  assert.equal(seen[0]!.body.test_event_code, "TEST12345");
  assert.equal((seen[0]!.body.data as unknown[]).length, 2);
  assert.deepEqual(logs.map((l) => [l.status, l.eventsReceived, l.fbtraceId]), [["enviado", 2, "AbC"], ["enviado", 2, "AbC"]]);
});

test("GraphProvider: token expirado (190) => retentativa lenta e ultimo erro na saude; 400 => dados; 5xx/rede => temporario", async () => {
  const fetchFn = (async () => new Response(JSON.stringify({ error: { message: "Error validating access token", type: "OAuthException", code: 190, fbtrace_id: "T1" } }), { status: 400 })) as unknown as typeof fetch;
  const { svc, store } = harness({ providers: [["graph", new GraphProvider(fetchFn)]] });
  await store.upsertPixel(pixel({ provider: "graph" }));
  const o = await svc.handleSend(request({ event: { depositSeq: 3 } }));
  assert.equal(o.kind === "retry" && o.delayMs, 15 * 60_000);
  const [h] = await svc.health();
  assert.match(h!.ultimoErro!.motivo, /configuracao: Error validating access token/);
  assert.equal(classifyGraphError(400, { code: 100, message: "Invalid parameter" }).kind, "data");
  assert.equal(classifyGraphError(500, undefined).kind, "transient");
  assert.equal(classifyGraphError(400, { code: 17 }).kind, "rate");
  assert.equal(classifyGraphError(429, undefined, "120").retryAfterMs, 120_000);
  const net = new GraphProvider((async () => {
    throw new Error("ECONNRESET");
  }) as unknown as typeof fetch);
  const r = await net.sendBatch({ pixel: pixel(), accessToken: "x", apiVersion: "v23.0", events: [] });
  assert.equal(!r.ok && r.error.kind, "transient");
  const bad = await net.sendBatch({ pixel: { ...pixel(), pixelId: "../../evil" }, accessToken: "x", apiVersion: "v23.0", events: [] });
  assert.equal(!bad.ok && bad.error.code, "config_pixel");
});

test("saude: taxa de sucesso 24h/7d", async () => {
  const fake = new FakeProvider((i) => (i.events[0]!.event_id === "f" ? { ok: false, error: new CapiError("x", "100", "data") } : { ok: true, eventsReceived: 1, messages: [] }));
  const { svc, store } = harness({ providers: [["graph", fake]] });
  await store.upsertPixel(pixel({ provider: "graph" }));
  for (const id of ["a", "b", "c", "f"]) await svc.handleSend(request({ event: { eventId: id, depositSeq: 3 } }));
  const [h] = await svc.health(BRAND);
  assert.equal(h!.h24.enviado, 3);
  assert.equal(h!.h24.erro, 1);
  assert.equal(h!.h24.taxaSucesso, 0.75);
  assert.equal(h!.d7.enviado, 3);
});

test("M-4: excecao inesperada do provedor no lote vira retentativa de cada item, com log, e o reenvio nao e duplicado", async () => {
  let boom = true;
  const fake = new FakeProvider(() => {
    if (boom) throw new TypeError("bug no provedor");
    return { ok: true, eventsReceived: 1, messages: [] };
  });
  const { svc, store, logs } = harness({ providers: [["graph", fake]] });
  await store.upsertPixel(pixel({ provider: "graph" }));
  const a = request({ event: { eventId: "m4-a", depositSeq: 3 } });
  const b = request({ event: { eventId: "m4-b", depositSeq: 3 } });
  const [oa, ob] = await Promise.all([svc.handleSend(a, { attempt: 0, firstAttemptAt: NOW.toISOString() }), svc.handleSend(b, { attempt: 0, firstAttemptAt: NOW.toISOString() })]);
  assert.equal(oa.kind, "retry");
  assert.equal(ob.kind, "retry");
  assert.equal(logs.filter((l) => l.status === "retentando").length, 2);
  boom = false;
  const again = await svc.handleSend(a, { attempt: 1, firstAttemptAt: NOW.toISOString() });
  assert.equal(again.kind === "done" && again.enviados, 1);
});
