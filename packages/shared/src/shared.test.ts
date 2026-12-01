import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTemperature, nextTemperatureChangeAt, validateRules, DEFAULT_TEMPERATURE_RULES } from "./temperature.js";
import { signPayload, verifySignature } from "./signature.js";
import { normalizePhone, maskPhone } from "./phone.js";
import { crmEventSchema } from "./events.js";

const now = new Date("2026-11-18T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);

test("temperatura: novo sem deposito", () => {
  assert.equal(computeTemperature({ now, depositCount: 0, lastDepositAt: null, deposits7d: 0 }), "novo");
});
test("temperatura: pegando fogo exige 2 depositos na semana e ultimo < 24h", () => {
  assert.equal(computeTemperature({ now, depositCount: 3, lastDepositAt: ago(2), deposits7d: 2 }), "pegando_fogo");
  assert.equal(computeTemperature({ now, depositCount: 1, lastDepositAt: ago(2), deposits7d: 1 }), "quente");
});
test("temperatura: faixas de dias", () => {
  assert.equal(computeTemperature({ now, depositCount: 1, lastDepositAt: ago(24 * 3), deposits7d: 1 }), "quente");
  assert.equal(computeTemperature({ now, depositCount: 1, lastDepositAt: ago(24 * 5), deposits7d: 1 }), "morno");
  assert.equal(computeTemperature({ now, depositCount: 1, lastDepositAt: ago(24 * 10), deposits7d: 0 }), "frio");
  assert.equal(computeTemperature({ now, depositCount: 1, lastDepositAt: ago(24 * 31), deposits7d: 0 }), "congelado");
});
test("temperatura: proxima mudanca", () => {
  const next = nextTemperatureChangeAt({ now, depositCount: 1, lastDepositAt: ago(24), deposits7d: 1 });
  assert.ok(next && next.getTime() > now.getTime());
  assert.equal(nextTemperatureChangeAt({ now, depositCount: 0, lastDepositAt: null, deposits7d: 0 }), null);
});
test("regras invalidas sao detectadas", () => {
  assert.deepEqual(validateRules(DEFAULT_TEMPERATURE_RULES), []);
  assert.ok(validateRules({ ...DEFAULT_TEMPERATURE_RULES, warmMaxDays: 2 }).length > 0);
});
test("assinatura HMAC: valida, adulterada e expirada", () => {
  const body = JSON.stringify({ a: 1 });
  const ts = 1_795_000_000;
  const sig = signPayload("segredo", ts, body);
  assert.deepEqual(verifySignature("segredo", String(ts), sig, body, ts + 10), { ok: true });
  assert.equal(verifySignature("segredo", String(ts), sig, body + " ", ts).ok, false);
  assert.deepEqual(verifySignature("segredo", String(ts), sig, body, ts + 400), { ok: false, reason: "stale_timestamp" });
});
test("celular: normaliza e mascara", () => {
  assert.equal(normalizePhone("(11) 99999-8888", "BR"), "+5511999998888");
  assert.equal(normalizePhone("+63 917 123 4567"), "+639171234567");
  assert.equal(normalizePhone("9171234567", "PH"), "+639171234567");
  assert.equal(normalizePhone("12345"), null);
  // DDD 55 (RS) sem +55: continua nacional
  assert.equal(normalizePhone("(55) 99999-8888", "BR"), "+5555999998888");
  assert.equal(normalizePhone("5555999998888", "BR"), "+5555999998888");
  assert.equal(maskPhone("+5511999998888"), "+55 ••••••8888");
});
test("contrato: aceita cadastro e deposito, rejeita valor float", () => {
  const ok = crmEventSchema.safeParse({ event_id: "e1", type: "deposito", occurred_at: "2026-11-18T14:21:13-03:00", player_id: "u1", transaction_id: "t1", amount: "150.00", currency: "BRL" });
  assert.ok(ok.success);
  const bad = crmEventSchema.safeParse({ event_id: "e1", type: "deposito", occurred_at: "2026-11-18T14:21:13-03:00", player_id: "u1", transaction_id: "t1", amount: 150, currency: "BRL" });
  assert.ok(!bad.success);
  const extra = crmEventSchema.safeParse({ event_id: "e2", type: "cadastro", occurred_at: "2026-11-18T14:05:00-03:00", player_id: "u1", campo_novo: 1 });
  assert.ok(extra.success && (extra.data as Record<string, unknown>).campo_novo === 1);
  for (const type of ["cadastro", "atualizacao_jogador"] as const) {
    const inboxConsent = crmEventSchema.parse({ event_id: `e-${type}`, type, occurred_at: "2026-11-18T14:05:00-03:00", player_id: "u1", marketing_consent: { inbox: true } });
    assert.equal((inboxConsent.marketing_consent as { inbox?: boolean }).inbox, true, `${type} preserves inbox consent`);
  }
});

test("fase 3 no shared: permissoes de influenciadores/Pixel e entrada do navegador sem node:crypto", async () => {
  const { PERMISSIONS } = await import("./api.js");
  for (const p of ["influencers.read", "influencers.manage", "influencers.approve", "influencers.pay", "pixel.manage"]) {
    assert.ok((PERMISSIONS as readonly string[]).includes(p), p);
  }
  // Varre o grafo de imports a partir de browser.js: nenhum modulo pode importar node:crypto.
  const { readFileSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const dir = dirname(fileURLToPath(import.meta.url));
  const seen = new Set<string>();
  const walk = (f: string) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(join(dir, f), "utf8");
    assert.ok(!/from\s+["'](node:)?crypto["']/.test(src), `${f} importa crypto`);
    for (const m of src.matchAll(/from\s+["']\.\/([^"']+)["']/g)) walk(m[1]!);
  };
  walk("browser.js");
  assert.ok(seen.has("influencers.js"));
});
