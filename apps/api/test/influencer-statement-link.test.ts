import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { api, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";

test("extrato público limita dados, expiração, revogação, auditoria e acessos", async (t) => {
  const ctx = await setup();
  t.after(() => ctx.close());
  const ownerA = ctx.a.users.find((u) => u.role === "owner")!;
  const ownerB = ctx.b.users.find((u) => u.role === "owner")!;
  const manager = ctx.a.users.find((u) => u.role === "agent")!;
  await ownerQuery(ctx.a.tenantId, "update users set role = 'manager' where email = $1", [manager.email]);
  const a = await login(ctx.url, ownerA.email, ownerA.password);
  const b = await login(ctx.url, ownerB.email, ownerB.password);
  const m = await login(ctx.url, manager.email, manager.password);
  const brandA = ctx.a.brands[2]!;
  const brandB = ctx.b.brands[0]!;
  // Este teste precisa de um período encerrado em qualquer fuso e horário de execução.
  const period = "2020-01";
  const post = (cookie: string, path: string, payload: unknown) => api(ctx.url, cookie, path, {
    method: "POST", body: JSON.stringify(payload),
  });
  const createInfluencer = async (cookie: string, brand: typeof brandA, refId: string, value: string) => {
    const r = await post(cookie, "/influencers", {
      brandId: brand.id, name: `Nome privado ${refId}`, refId,
      deal: { startsOn: period, currency: brand.currency, terms: { fixo: { valor: value, periodicidade: "mes" } } },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };
  const id = await createInfluencer(a, brandA, "ONDA", "125");
  const neighbor = await createInfluencer(a, brandA, "VIZINHO", "356");
  const foreign = await createInfluencer(b, brandB, "ONDA", "987");

  for (const [brand, ref, externalId] of [
    [brandA, "ONDA", "12025550142"],
    [brandA, "VIZINHO", "vizinho@example.test"],
    [brandB, "ONDA", "outro-tenant@example.test"],
  ] as const) {
    const send = async (event: Record<string, unknown>) => {
      const r = await sendEvents(ctx.url, brand, { event_id: uid(), player_id: externalId, ...event });
      assert.ok(r.status === 200 || r.status === 202, JSON.stringify(r.body));
    };
    await send({ type: "cadastro", occurred_at: `${period}-10T15:00:00Z`, ref_id: ref, name: "Dado privado", email: "player@example.test", phone: "+12025550142" });
    await send({ type: "deposito", occurred_at: `${period}-11T15:00:00Z`, transaction_id: uid(), amount: "20", currency: brand.currency });
  }

  const path = (inf: string) => `/influencers/${inf}/statement-link`;
  const read = (token: string, extras: Record<string, unknown> = {}) => fetch(ctx.url + "/shared/influencer-statement", {
    method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" },
    body: JSON.stringify({ token, period, ...extras }),
  });
  const begin = Date.now();
  const created = await post(a, path(id), {});
  assert.equal(created.status, 201);
  assert.ok(Math.abs(Date.parse(created.body.expiresAt) - begin - 90 * 86_400_000) < 10_000);
  const token = created.body.token as string;
  assert.match(token, /^[-0-9a-f]{36}\.[\w-]{43}$/);
  const [saved] = await ownerQuery(ctx.a.tenantId, "select token_hash from influencer_statement_links where influencer_id = $1", [id]);
  assert.deepEqual(saved.token_hash, createHash("sha256").update(token).digest());
  assert.deepEqual((await api(ctx.url, a, path(id))).body, { expiresAt: created.body.expiresAt });
  assert.equal((await post(m, path(id), {})).status, 403);
  assert.equal((await api(ctx.url, m, path(id), { method: "DELETE" })).status, 403);
  assert.equal((await post(a, path(foreign), {})).status, 404);
  assert.equal((await api(ctx.url, b, path(id), { method: "DELETE" })).status, 404);

  const valid = await read(token, { influencerId: neighbor, brandId: brandB.id });
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get("cache-control"), "private, no-store");
  assert.match(valid.headers.get("x-robots-tag") ?? "", /noindex/);
  const statement = await valid.json();
  assert.deepEqual(Object.keys(statement).sort(), ["brandName", "period", "latestPeriod", "players", "depositors", "commission", "playerCodes", "pageSize"].sort());
  assert.equal(statement.brandName, brandA.name);
  assert.equal(statement.players, 1);
  assert.equal(statement.depositors, 1);
  assert.equal(statement.playerCodes.length, 1);
  assert.match(statement.playerCodes[0], /^[0-9a-f]{20}$/);
  assert.deepEqual(statement.commission, { amount: "125.00", currency: "USD", status: "pending" });
  assert.doesNotMatch(JSON.stringify(statement), /12025550142|example\.test|Dado privado|Nome privado|VIZINHO/);
  assert.equal((await read("invalid")).status, 404);
  assert.equal((await read(`${ctx.b.tenantId}.${token.split(".")[1]}`)).status, 404);

  const closed = await post(a, `/brands/${brandA.id}/commission/periods/${period}/close`, {});
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  const partnerLink = await post(a, path(neighbor), {});
  assert.equal(partnerLink.status, 201);
  const disputeResponse = await fetch(ctx.url + "/shared/influencer-statement/contest", {
    method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" },
    body: JSON.stringify({ token: partnerLink.body.token, period, comment: "A atribuição de dois depósitos diverge do relatório enviado." }),
  });
  const disputeBody = await disputeResponse.json();
  assert.equal(disputeResponse.status, 200, JSON.stringify(disputeBody));
  assert.deepEqual(disputeBody, { ok: true, status: "contestado" });
  assert.deepEqual((await (await read(partnerLink.body.token)).json()).commission, { amount: "356.00", currency: "USD", status: "contested" });
  const [contested] = await ownerQuery(ctx.a.tenantId, "select status, history from commission_statements where influencer_id = $1 and period = $2", [neighbor, period]);
  assert.equal(contested.status, "contestado");
  assert.equal(contested.history.at(-1).channel, "statement_link");
  assert.match(contested.history.at(-1).comment, /atribuição de dois depósitos/);
  const repeatedContest = await fetch(ctx.url + "/shared/influencer-statement/contest", {
    method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" },
    body: JSON.stringify({ token: partnerLink.body.token, period, comment: "Motivo repetido." }),
  });
  assert.equal(repeatedContest.status, 409);
  const foreignContest = await fetch(ctx.url + "/shared/influencer-statement/contest", {
    method: "POST", headers: { "content-type": "application/json", "x-crm-request": "1" },
    body: JSON.stringify({ token: `${ctx.b.tenantId}.${partnerLink.body.token.split(".")[1]}`, period, comment: "Tentativa entre tenants." }),
  });
  assert.equal(foreignContest.status, 404);
  const [frozen] = await ownerQuery(ctx.a.tenantId, "select id from commission_statements where influencer_id = $1 and period = $2", [id, period]);
  assert.equal((await post(a, `/commission/statements/${frozen.id}/approve`, {})).status, 200);
  assert.equal((await (await read(token)).json()).commission.status, "approved");
  assert.equal((await post(a, `/commission/statements/${frozen.id}/pay`, { method: "pix", reference: "privado-123" })).status, 200);
  assert.deepEqual((await (await read(token)).json()).commission, { amount: "125.00", currency: "USD", status: "paid" });

  const replaced = await post(a, path(id), { days: 5 });
  assert.equal(replaced.status, 201);
  assert.ok(Math.abs(Date.parse(replaced.body.expiresAt) - Date.now() - 5 * 86_400_000) < 10_000);
  assert.equal((await read(token)).status, 404);
  await ownerQuery(ctx.a.tenantId, "update influencer_statement_links set expires_at = now() - interval '1 second' where influencer_id = $1", [id]);
  assert.equal((await read(replaced.body.token)).status, 404);
  const newLink = await post(a, path(id), {});
  assert.equal((await read(newLink.body.token)).status, 200);
  assert.equal((await api(ctx.url, a, path(id), { method: "DELETE" })).status, 204);
  assert.equal((await read(newLink.body.token)).status, 404);

  const audit = await ownerQuery(ctx.a.tenantId, "select action, details from audit_log where target_id = $1 and action like 'influencer.statement_link_%' order by id", [id]);
  assert.deepEqual(audit.map((row) => row.action.split("_").at(-1)), ["created", "revoked", "created", "revoked", "created", "revoked"]);
  assert.ok(audit.every((row) => Object.keys(row.details).join() === "expiresAt"));

  let limited: Response | undefined;
  for (let request = 0; request <= 30; request++) {
    limited = await read(`${ctx.a.tenantId}.${randomBytes(32).toString("base64url")}`);
    if (limited.status === 429) break;
    assert.equal(limited.status, 404);
  }
  assert.equal(limited?.status, 429);
  assert.equal(limited?.headers.get("cache-control"), "private, no-store");
});
