import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setup, login, api, ownerQuery, type TestCtx } from "./helpers.js";
import { importApiProfile, mapApiRow, routeUrl, suggestRules } from "../src/integrations/api-profile.js";

test("API profile: reconhece OpenAPI sem buscar refs remotas e mantém URL na mesma origem", () => {
  const p = importApiProfile({ openapi: "3.0.3", info: { title: "Casa" }, servers: [{ url: "https://api.example.test/v1" }], paths: { "/deposits": { get: { summary: "Deposits" } }, "/users/{id}": { get: { summary: "Player" } } } });
  assert.equal(p.baseUrl, "https://api.example.test/v1");
  assert.equal(p.routes.length, 1);
  assert.equal(p.routes[0]!.type, "deposito");
  const route = { ...p.routes[0]!, sinceParam: "from", pageParam: "page" };
  assert.equal(routeUrl(p, route, "2026-12-07T00:00:00Z", "2026-12-08T00:00:00Z", 2).href,
    "https://api.example.test/v1/deposits?from=2026-12-07T00%3A00%3A00Z&page=2");
  const offsetRoute = { ...route, pageMode: "offset" as const, pageSize: 50 };
  assert.equal(routeUrl(p, offsetRoute, "s", "e", 3).searchParams.get("page"), "100");
  const cursorRoute = { ...route, pageMode: "cursor" as const, cursorPath: "paging.next" };
  assert.equal(routeUrl(p, cursorRoute, "s", "e", 1).searchParams.has("page"), false);
  assert.equal(routeUrl(p, cursorRoute, "s", "e", 2, "opaque&safe").searchParams.get("page"), "opaque&safe");
  const unixRoute = { ...route, sinceParam: "from", dateFormat: "unix_seconds" as const };
  assert.equal(routeUrl(p, unixRoute, "2026-12-07T00:00:00Z", "2026-12-08T00:00:00Z", 1).searchParams.get("from"), String(Date.parse("2026-12-07T00:00:00Z") / 1000));
  assert.deepEqual(suggestRules(["id", "created_at", "name"], "cadastro").map((r) => r.to), ["player_id", "occurred_at", "name"]);
  assert.throws(() => importApiProfile({ openapi: "3.0.3", info: {}, servers: [{ url: "http://127.0.0.1" }], paths: { "/players": { get: {} } } }));
  const mapped = mapApiRow({ id: "u1", created_at: "2026-12-07T12:00:00Z", secret: "must not leave" }, { ...p.routes[0]!, type: "cadastro", rules: [{ from: "id", to: "player_id" }, { from: "created_at", to: "occurred_at" }] });
  assert.equal(mapped.player_id, "u1");
  assert.equal("secret" in mapped, false);
});

const licenseKeys = generateKeyPairSync("ed25519");
process.env.LICENSE_PUBLIC_KEY = licenseKeys.publicKey.export({ type: "spki", format: "pem" }).toString();
let ctx: TestCtx;
let owner: string;
let otherOwner: string;
let brand: string;
let installationId: string;
let license: string;
let dataset = "normal";
let fixtureTime: string;
const cursorCalls: string[] = [];
let transport: typeof import("../src/integrations/api-connections.service.js").apiConnectionTransport;
let originalTransport: typeof import("../src/integrations/api-connections.service.js").apiConnectionTransport.request;

before(async () => {
  transport = (await import("../src/integrations/api-connections.service.js")).apiConnectionTransport;
  originalTransport = transport.request;
  ctx = await setup();
  fixtureTime = new Date().toISOString();
  const user = ctx.a.users.find((x) => x.role === "owner")!;
  owner = await login(ctx.url, user.email, user.password);
  const other = ctx.b.users.find((x) => x.role === "owner")!;
  otherOwner = await login(ctx.url, other.email, other.password);
  brand = ctx.a.brands[0]!.id;
  installationId = (await api(ctx.url, owner, "/license/installation")).body.installationId;
  const { signLicense } = await import("../src/license/license-format.js");
  license = signLicense({ v: 1, licenseId: randomUUID(), customer: { name: "Teste" }, plan: "single", maxBrands: 1, modules: [], issuedAt: new Date().toISOString(), expiresAt: null, installationId }, licenseKeys.privateKey);
  assert.equal((await api(ctx.url, owner, "/license", { method: "POST", body: JSON.stringify({ key: license }) })).status, 201);
  transport.request = async (url, init) => {
    if (init?.headers?.Authorization && init.headers.Authorization !== "Bearer fixture-secret-never-return-this") throw new Error("unexpected credential header");
    const parsed = new URL(url);
    const page = parsed.searchParams.get("page");
    const records = [{ event_id: "fixture-registration-1", id: "player-fixture-1", created_at: fixtureTime, name: "Fixture" }, { event_id: "fixture-registration-2", id: "player-fixture-2", created_at: fixtureTime, name: "Fixture 2" }];
    if (parsed.pathname.endsWith("/cursor")) {
      const page = parsed.searchParams.get("after");
      const n = page === "cursor-next" ? 2 : 1;
      const row = { ...records[n - 1]!, event_id: `cursor-event-${n}`, id: `cursor-player-${n}` };
      const data = { data: [row], paging: { next: page ? null : "cursor-next" } };
      return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(data)), text: JSON.stringify(data) };
    }
    if (parsed.pathname.endsWith("/cursor-long")) {
      const token = parsed.searchParams.get("after");
      cursorCalls.push(token ?? "<first>");
      const n = token ? Number(token.replace("cursor-", "")) : 1;
      const data = { data: [{ event_id: `cursor-long-event-${n}`, id: `cursor-long-player-${n}`, created_at: fixtureTime }], paging: { next: n < 12 ? `cursor-${n + 1}` : null } };
      return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(data)), text: JSON.stringify(data) };
    }
    return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from(JSON.stringify(dataset === "repeat-page" && page === "2" ? [records[0]] : page === "2" ? [records[1]] : dataset === "repeat-page" ? [records[0]] : records)), text: JSON.stringify(dataset === "repeat-page" && page === "2" ? [records[0]] : page === "2" ? [records[1]] : dataset === "repeat-page" ? [records[0]] : records) };
  };
});
after(async () => { if (transport) transport.request = originalTransport; await ctx?.close(); });

test("conecta, valida amostra, importa no tenant e deduplica a repetição", async () => {
  const profile = { version: 1, name: "Fixture API", baseUrl: "https://api.example.test/v1", auth: "bearer", authHeader: "X-API-Key", routes: [{ name: "Players", path: "/players", type: "cadastro", rowsPath: "", rules: [{ from: "event_id", to: "event_id" }, { from: "id", to: "player_id" }, { from: "created_at", to: "occurred_at" }], constants: {}, pageParam: "page", pageSize: 100 }] };
  const input = { profile, credential: "fixture-secret-never-return-this", startAt: new Date(Date.now() - 86_400_000).toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(), intervalSeconds: 60, followLive: true, enableAutomations: false };
  const preview = await api(ctx.url, owner, `/brands/${brand}/api-connections/preview`, { method: "POST", body: JSON.stringify(input) });
  assert.equal(preview.status, 201);
  assert.equal(preview.body.results[0].tested.every((x: any) => x.valid), true);
  const created = await api(ctx.url, owner, `/brands/${brand}/api-connections`, { method: "POST", body: JSON.stringify(input) });
  assert.equal(created.status, 201);
  await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}`, { method: "PUT", body: JSON.stringify({ active: true }) });
  const first = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(first.status, 201);
  assert.equal(first.body.status, "ok");
  assert.equal(first.body.accepted, 2, JSON.stringify(first.body));
  const second = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(second.body.duplicate, 2);
  const listed = await api(ctx.url, owner, `/brands/${brand}/api-connections`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body[0].last_result.duplicate, 2);
  assert.equal(listed.body[0].credential_enc, undefined);
  assert.equal(JSON.stringify(listed.body).includes("fixture-secret-never-return-this"), false);
  const exported = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/profile`);
  assert.equal(exported.status, 200);
  assert.equal(JSON.stringify(exported.body).includes("fixture-secret-never-return-this"), false);
  const encrypted = await ownerQuery(ctx.a.tenantId, "select credential_enc from api_connections where id=$1", [created.body.id]);
  assert.ok(encrypted[0]!.credential_enc);
  assert.equal(encrypted[0]!.credential_enc.includes("fixture-secret-never-return-this"), false);
  const isolated = await api(ctx.url, otherOwner, `/brands/${brand}/api-connections`);
  assert.ok([403, 404].includes(isolated.status));
  const otherBrand = ctx.a.brands[1]!.id;
  const otherHouse = await api(ctx.url, owner, `/brands/${otherBrand}/api-connections`);
  assert.equal(otherHouse.status, 200);
  assert.deepEqual(otherHouse.body, []);
});

test("detecta API que ignora parâmetro de página sem confirmar período como concluído", async () => {
  dataset = "repeat-page";
  const profile = { version: 1, name: "API sem paginação", baseUrl: "https://api.example.test/v1", auth: "none", authHeader: "X-API-Key", routes: [{ name: "Players", path: "/players", type: "cadastro", rowsPath: "", rules: [{ from: "event_id", to: "event_id" }, { from: "id", to: "player_id" }, { from: "created_at", to: "occurred_at" }], constants: {}, pageParam: "page", pageSize: 1 }] };
  const created = await api(ctx.url, owner, `/brands/${brand}/api-connections`, { method: "POST", body: JSON.stringify({ profile, startAt: new Date(Date.now() - 86_400_000).toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(), intervalSeconds: 60, followLive: false, enableAutomations: false }) });
  assert.equal(created.status, 201);
  await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}`, { method: "PUT", body: JSON.stringify({ active: true }) });
  const result = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(result.body.status, "api_pagination_not_advancing");
  const list = await api(ctx.url, owner, `/brands/${brand}/api-connections`);
  assert.equal(list.body.find((x: any) => x.id === created.body.id).synced_until, null);
  dataset = "normal";
});

test("segue cursor opaco de paginação e importa as páginas seguintes", async () => {
  const profile = { version: 1, name: "API com cursor", baseUrl: "https://api.example.test/v1", auth: "none", authHeader: "X-API-Key", routes: [{ name: "Players", path: "/cursor", type: "cadastro", rowsPath: "data", rules: [{ from: "event_id", to: "event_id" }, { from: "id", to: "player_id" }, { from: "created_at", to: "occurred_at" }], constants: {}, pageMode: "cursor", pageParam: "after", cursorPath: "paging.next", pageSize: 100 }] };
  const created = await api(ctx.url, owner, `/brands/${brand}/api-connections`, { method: "POST", body: JSON.stringify({ profile, startAt: new Date(Date.now() - 86_400_000).toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(), intervalSeconds: 60, followLive: false, enableAutomations: false }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}`, { method: "PUT", body: JSON.stringify({ active: true }) });
  const result = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(result.body.status, "ok", JSON.stringify(result.body));
  assert.equal(result.body.accepted, 2);
});

test("retoma um cursor criptografado depois do limite de consultas de uma execução", async () => {
  cursorCalls.length = 0;
  const profile = { version: 1, name: "API com muitas páginas", baseUrl: "https://api.example.test/v1", auth: "none", authHeader: "X-API-Key", routes: [{ name: "Players", path: "/cursor-long", type: "cadastro", rowsPath: "data", rules: [{ from: "event_id", to: "event_id" }, { from: "id", to: "player_id" }, { from: "created_at", to: "occurred_at" }], constants: {}, pageMode: "cursor", pageParam: "after", cursorPath: "paging.next", pageSize: 1 }] };
  const created = await api(ctx.url, owner, `/brands/${brand}/api-connections`, { method: "POST", body: JSON.stringify({ profile, startAt: new Date(Date.now() - 86_400_000).toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(), intervalSeconds: 60, followLive: false, enableAutomations: false }) });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}`, { method: "PUT", body: JSON.stringify({ active: true }) });
  const first = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(first.body.status, "partial");
  assert.equal(first.body.accepted, 10);
  assert.equal(cursorCalls.length, 10);
  const continuation = await ownerQuery(ctx.a.tenantId, "select continuation from api_connections where id=$1", [created.body.id]);
  assert.equal(JSON.stringify(continuation[0]!.continuation).includes("cursor-11"), false, "o cursor opaco deve ficar cifrado no banco");
  assert.ok(continuation[0]!.continuation.cursorEnc);
  cursorCalls.length = 0;
  const second = await api(ctx.url, owner, `/brands/${brand}/api-connections/${created.body.id}/run`, { method: "POST", body: "{}" });
  assert.equal(second.body.status, "ok", `${JSON.stringify(second.body)} cursorCalls=${JSON.stringify(cursorCalls)}`);
  assert.equal(second.body.accepted, 12);
});
