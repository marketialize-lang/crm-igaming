import { test } from "node:test";
import assert from "node:assert/strict";
import { crmEventSchema, verifySignature, signPayload, HEADERS, MAX_BATCH_SIZE } from "@crm/shared";
import { generate, toWire, PROFILES } from "./generator.js";
import { buildExpected } from "./expected.js";
import { withDuplicates, withOutOfOrder } from "./chaos.js";
import { sendAll } from "./sender.js";
import { toZonedIso, tzOffsetMinutes } from "./time.js";
import { createServer } from "node:http";

const end = new Date("2026-11-18T15:00:00Z");
const start = new Date(end.getTime() - 30 * 86_400_000);
const base = { seed: 42, players: 400, country: "BR", start, end };

test("mesma semente gera exatamente os mesmos eventos", () => {
  const a = generate(base);
  const b = generate(base);
  assert.equal(a.events.length, b.events.length);
  assert.deepEqual(a.events.slice(0, 50), b.events.slice(0, 50));
});

test("todo evento gerado passa no contrato v1 (zod do @crm/shared)", () => {
  const sim = generate({ ...base, betsDetail: true });
  for (const e of sim.events) {
    const r = crmEventSchema.safeParse(toWire(e));
    assert.ok(r.success, `evento invalido ${e.type}: ${JSON.stringify(r.success ? "" : r.error.issues[0])}`);
  }
});

test("cobre todos os tipos de evento do contrato e todos os perfis", () => {
  const sim = generate({ ...base, players: 1500, betsDetail: true });
  const types = new Set(sim.events.map((e) => e.type));
  for (const t of ["cadastro", "atualizacao_jogador", "deposito_iniciado", "deposito", "deposito_falhou", "saque_solicitado", "saque_pago", "saque_recusado", "saque_cancelado", "bonus_concedido", "bonus_cumprido", "bonus_cancelado", "resumo_apostas", "aposta", "login", "autoexclusao", "kyc", "chargeback", "ticket_aberto", "ticket_resolvido"]) {
    assert.ok(types.has(t), `faltou o tipo ${t}`);
  }
  const profiles = new Set(sim.players.map((p) => p.profile));
  for (const p of PROFILES) assert.ok(profiles.has(p), `faltou o perfil ${p}`);
});

test("eventos ordenados, nada depois do fim, event_id unico", () => {
  const sim = generate(base);
  const ids = new Set<string>();
  for (let i = 0; i < sim.events.length; i++) {
    const e = sim.events[i]!;
    assert.ok(e._t <= end.getTime());
    if (i) assert.ok(e._t >= sim.events[i - 1]!._t);
    assert.ok(!ids.has(e.event_id), `event_id repetido ${e.event_id}`);
    ids.add(e.event_id);
  }
});

test("valores sempre string decimal e moeda da casa", () => {
  const sim = generate({ ...base, country: "PH" });
  for (const e of sim.events.filter((x) => x.type === "deposito")) {
    assert.equal(typeof e.amount, "string");
    assert.match(String(e.amount), /^\d+\.\d{2}$/);
    assert.equal(e.currency, "PHP");
  }
});

test("perfil colombiano usa nomes, telefone, moeda e meios de pagamento locais", () => {
  const sim = generate({ ...base, country: "CO", players: 80 });
  assert.ok(sim.players.every((p) => ["CO", "MX"].includes(p.country) && (p.phone.startsWith("+57") || p.phone.startsWith("+52"))));
  assert.ok(sim.players.every((p) => ["Sofía", "Valentina", "Isabella", "Camila", "Mariana", "Luciana", "Daniel", "Samuel", "Mateo", "Sebastián", "Nicolás", "Andrés", "Laura", "Gabriela", "Manuela", "Tomás", "José", "María", "Luis", "Guadalupe", "Carlos", "Fernanda", "Jorge", "Miguel", "Valeria"].some((n) => p.name.startsWith(n + " "))));
  const deposits = sim.events.filter((e) => e.type === "deposito");
  assert.ok(deposits.length > 0);
  assert.ok(deposits.every((e) => e.currency === "COP" && ["pse", "nequi", "bank_transfer"].includes(String(e.method))));
});

test("fraude de influenciador compartilha aparelho e IP", () => {
  const sim = generate({ ...base, players: 800 });
  const fraudRegs = sim.events.filter((e) => e.type === "cadastro" && e.ref_id === "INF-0666");
  assert.ok(fraudRegs.length >= 5);
  assert.equal(new Set(fraudRegs.map((e) => e.device_id)).size, 1);
  assert.equal(new Set(fraudRegs.map((e) => e.ip)).size, 1);
});

test("autoexcluido nao deposita depois da autoexclusao", () => {
  const sim = generate({ ...base, players: 1000 });
  for (const p of sim.players.filter((x) => x.selfExcludedAt !== null)) {
    const after = sim.events.filter((e) => e.player_id === p.playerId && e.type === "deposito" && e._t >= p.selfExcludedAt!);
    assert.equal(after.length, 0);
  }
});

test("gabarito bate com a contagem dos eventos", () => {
  const sim = generate(base);
  const exp = buildExpected(sim, end);
  const deposits = sim.events.filter((e) => e.type === "deposito").length;
  assert.equal(exp.totals.deposits, deposits);
  assert.equal(exp.totals.registrations, base.players);
  const sumTemps = Object.values(exp.byTemperature).reduce((a, b) => a + b, 0);
  assert.equal(sumTemps, base.players);
  assert.ok(exp.totals.ftd > 0 && exp.totals.ftd < base.players);
  assert.ok(exp.byTemperature.novo > 0 && exp.byTemperature.frio + exp.byTemperature.congelado > 0);
});

test("fuso: ISO com offset correto (Bogota -05:00, Manila +08:00)", () => {
  const d = new Date("2026-11-18T17:05:00Z");
  assert.equal(toZonedIso(d, "America/Bogota"), "2026-11-18T12:05:00-05:00");
  assert.equal(toZonedIso(d, "Asia/Manila"), "2026-11-19T01:05:00+08:00");
  assert.equal(tzOffsetMinutes(d, "Asia/Kolkata"), 330);
});

test("duplicados e fora de ordem preservam o conjunto de event_id", () => {
  const sim = generate({ ...base, players: 200 });
  const d = withDuplicates(sim.events, 0.1, 1);
  assert.equal(d.events.length, sim.events.length + d.duplicated);
  assert.equal(new Set(d.events.map((e) => e.event_id)).size, sim.events.length);
  const o = withOutOfOrder(sim.events, 1, 60, 0.5);
  assert.equal(o.events.length, sim.events.length);
  assert.ok(o.depositBeforeRegistration > 0);
});

test("envio: assina corretamente, respeita lote e reenvia em 503", async () => {
  const secret = "segredo-teste";
  let calls = 0;
  let maxBatch = 0;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls++;
      if (calls === 1) {
        res.writeHead(503).end();
        return;
      }
      const check = verifySignature(secret, String(req.headers[HEADERS.timestamp]), String(req.headers[HEADERS.signature]), body);
      if (!check.ok || req.headers[HEADERS.brandKey] !== "brk_test") {
        res.writeHead(401).end();
        return;
      }
      const parsed = JSON.parse(body) as { events: { event_id: string }[] };
      maxBatch = Math.max(maxBatch, parsed.events.length);
      res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ results: parsed.events.map((e) => ({ event_id: e.event_id, status: "accepted" })) }));
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const sim = generate({ ...base, players: 60 });
  const stats = await sendAll(sim.events.map(toWire), { apiBase: `http://127.0.0.1:${port}`, brandKey: "brk_test", secret, batchSize: 100, maxRetries: 3 });
  server.close();
  assert.equal(stats.accepted, sim.events.length);
  assert.equal(stats.retries, 1);
  assert.ok(maxBatch <= 100 && maxBatch <= MAX_BATCH_SIZE);
  assert.ok(signPayload(secret, 1, "x").startsWith("sha256="));
});

test("relogio: segue o /api/v1/clock acelerado do modo demonstracao", async () => {
  const { fetchClock, clockNow } = await import("./clock.js");
  const apiNow = "2030-01-01T00:00:00.000Z";
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ demoMode: true, speed: 1440, now: apiNow }));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const c = await fetchClock(`http://127.0.0.1:${port}`);
  server.close();
  assert.equal(c.speed, 1440);
  assert.ok(c.demoMode);
  await new Promise((r) => setTimeout(r, 100));
  const advanced = clockNow(c) - Date.parse(apiNow);
  // 100 ms reais * 1440 ≈ 144 s simulados
  assert.ok(advanced > 100_000 && advanced < 400_000, `avancou ${advanced} ms`);
});
