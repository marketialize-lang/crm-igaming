import { test } from "node:test";
import assert from "node:assert/strict";
import { verifySignature } from "@crm/shared";
import { pickCountry, seedFor, TrialFeeder, type TrialBrand } from "./trial-feeder.js";

const NOW = Date.parse("2026-11-18T15:00:00Z");
const brand = (over: Partial<TrialBrand> = {}): TrialBrand => ({
  brandId: "aaaaaaaa-1111-4111-8111-111111111111",
  tenantId: "bbbbbbbb-2222-4222-8222-222222222222",
  country: "PH",
  currency: "PHP",
  timezone: "Asia/Manila",
  seeded: false,
  expiresAt: new Date(Date.now() + 6 * 86400_000).toISOString(),
  ingest: { publicKey: "brk_live_trial", secret: "segredo-da-casa-de-teste-123456" },
  ...over,
});

function fakeApi(brands: TrialBrand[]) {
  const calls: { path: string; events?: Record<string, unknown>[]; auth?: string; sigOk?: boolean }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    if (url.pathname === "/api/v1/internal/trial/brands") {
      calls.push({ path: url.pathname, auth: headers.get("authorization") ?? "" });
      return new Response(JSON.stringify({ brands }), { status: 200 });
    }
    if (url.pathname.endsWith("/seeded")) {
      calls.push({ path: url.pathname, auth: headers.get("authorization") ?? "" });
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/v1/events") {
      const raw = String(init?.body ?? "");
      const sigOk = verifySignature(brands[0]!.ingest.secret, headers.get("x-timestamp") ?? undefined, headers.get("x-signature") ?? undefined, raw).ok;
      const events = (JSON.parse(raw) as { events: Record<string, unknown>[] }).events;
      calls.push({ path: url.pathname, events, sigOk });
      return new Response(JSON.stringify({ results: events.map((e) => ({ event_id: e.event_id, status: "accepted" })) }), { status: 202 });
    }
    return new Response("{}", { status: 404 });
  };
  return { calls, fetchImpl };
}

test("pais da casa: suportado, por moeda ou BR", () => {
  assert.equal(pickCountry("PH", "PHP"), "PH");
  assert.equal(pickCountry("ZZ", "PHP"), "PH");
  assert.equal(pickCountry(null, "USD"), "US", "país de simulação pode seguir moeda quando localização não foi informada");
  assert.equal(pickCountry("ZZ", "XXX"), "BR");
  assert.equal(seedFor("x"), seedFor("x"));
});

test("casa nova: carrega historico assinado com a chave dela e avisa a API", async () => {
  const api = fakeApi([brand()]);
  const f = new TrialFeeder({ apiBase: "http://api:4000", token: "t".repeat(40), samplePlayers: 20, seedDays: 10, fetchImpl: api.fetchImpl, now: () => NOW });
  const r = await f.tick();
  assert.equal(r.seeded, 1);
  const sent = api.calls.filter((c) => c.path === "/api/v1/events");
  assert.ok(sent.length > 0 && sent.every((c) => c.sigOk), "lotes assinados com a chave da casa");
  const events = sent.flatMap((c) => c.events ?? []);
  assert.ok(events.some((e) => e.type === "cadastro") && events.some((e) => e.type === "deposito"));
  assert.ok(events.some((e) => e.country === "PH"), "país informado aparece nos eventos de exemplo");
  assert.ok(events.every((e) => e.currency === undefined || e.currency === "PHP"));
  assert.ok(api.calls.some((c) => c.path.endsWith("/seeded") && c.auth === `Bearer ${"t".repeat(40)}`));
});

test("país não informado nunca é atribuído aos eventos iniciais nem ao vivo", async () => {
  let now = NOW;
  const b = brand({ country: null, currency: "USD" });
  const api = fakeApi([b]);
  const f = new TrialFeeder({ apiBase: "http://api:4000", token: "t".repeat(40), samplePlayers: 20, seedDays: 10, livePlayers: 40, fetchImpl: api.fetchImpl, now: () => now });
  await f.tick();
  const seeded = api.calls.filter((c) => c.path === "/api/v1/events").flatMap((c) => c.events ?? []);
  assert.ok(seeded.length > 0);
  assert.ok(seeded.every((event) => !("country" in event)), "histórico não recebe país de fallback da moeda");

  b.seeded = true;
  now += 2 * 86400_000;
  await f.tick(); // inicializa a janela de eventos ao vivo
  now += 86400_000;
  const live = await f.tick();
  assert.ok(live.live > 0);
  const all = api.calls.filter((c) => c.path === "/api/v1/events").flatMap((c) => c.events ?? []);
  assert.ok(all.every((event) => !("country" in event)), "fluxo ao vivo também preserva país desconhecido");
});

test("casa ja carregada: fluxo ao vivo so com eventos cujo horario chegou; expirada para", async () => {
  let now = NOW;
  const b = brand({ seeded: true });
  const api = fakeApi([b]);
  const f = new TrialFeeder({ apiBase: "http://api:4000", token: "t".repeat(40), livePlayers: 40, fetchImpl: api.fetchImpl, now: () => now });
  await f.tick();
  now += 2 * 86400_000; // dois dias depois
  const r = await f.tick();
  assert.ok(r.live > 0, "eventos novos ao vivo");
  const events = api.calls.filter((c) => c.path === "/api/v1/events").flatMap((c) => c.events ?? []);
  assert.ok(events.every((e) => Date.parse(String(e.occurred_at)) <= now), "nada do futuro");
  // expirada: some da lista -> nao envia mais
  const empty = fakeApi([]);
  const f2 = new TrialFeeder({ apiBase: "http://api:4000", token: "t".repeat(40), fetchImpl: empty.fetchImpl, now: () => now });
  assert.deepEqual(await f2.tick(), { brands: 0, seeded: 0, live: 0 });
});
