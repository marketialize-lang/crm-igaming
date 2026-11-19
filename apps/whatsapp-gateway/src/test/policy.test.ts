import { test } from "node:test";
import assert from "node:assert/strict";
import { accountConfigSchema, brandPolicyPatchSchema, brandPolicySchema, controlCommandSchema, effectiveOptOutKeywords, MANDATORY_OPT_OUT_KEYWORDS } from "../contract.js";
import { evaluate, matchKeyword } from "../policy.js";
import { inQuietHours } from "../time.js";
import { account, BRAND, NOON_SP, request, TENANT, type RequestOverrides } from "./helpers.js";

const policy = brandPolicySchema.parse({});
const ctx = (over: Partial<Parameters<typeof evaluate>[1]> = {}) => ({ now: NOON_SP, policy, brandPaused: false, cachedOptOutAt: null, lastInboundAt: null, ...over });

// ---------------------------------------------------------------- G-1
test("G-1: horario de silencio nao pode ser desligado nem ficar fora dos limites", () => {
  assert.equal(brandPolicyPatchSchema.safeParse({ quietStartHour: 8, quietEndHour: 8 }).success, false);
  assert.equal(brandPolicyPatchSchema.safeParse({ quietStartHour: 0 }).success, false);
  assert.equal(brandPolicyPatchSchema.safeParse({ quietEndHour: 12 }).success, false);
  assert.equal(brandPolicyPatchSchema.safeParse({ quietStartHour: 21, quietEndHour: 9 }).success, true);
  assert.equal(brandPolicyPatchSchema.safeParse({ pauseMarketingOnRestriction: false }).success, false);
  assert.equal(brandPolicyPatchSchema.safeParse({ dailyCapPerPerson: 50 }).success, false);
});

test("G-1: a casa nao remove palavras de saida (so acrescenta)", () => {
  // campo antigo de substituicao nao existe mais: comando com ele e rejeitado
  assert.equal(brandPolicyPatchSchema.safeParse({ optOutKeywords: [] }).success, false);
  const cmd = controlCommandSchema.safeParse({ type: "brand.policy", tenantId: TENANT, brandId: BRAND, policy: { optOutKeywords: [] } });
  assert.equal(cmd.success, false);
  const p = brandPolicySchema.parse({ extraOptOutKeywords: ["CHEGA"] });
  const eff = effectiveOptOutKeywords(p);
  for (const k of MANDATORY_OPT_OUT_KEYWORDS) assert.ok(eff.includes(k), k);
  assert.ok(eff.includes("CHEGA"));
});

test("silencio no fuso do JOGADOR: 22h-8h adia marketing", () => {
  const late = new Date("2026-11-19T02:30:00Z"); // 23:30 em Sao Paulo
  assert.ok(inQuietHours(late, "America/Sao_Paulo", 22, 8));
  const d = evaluate(request(), ctx({ now: late }));
  assert.equal(d.action, "defer");
  if (d.action === "defer") assert.equal(d.until.toISOString(), "2026-11-19T11:00:00.000Z"); // 08:00 SP
  // mesmo instante em Manila (10:30) pode enviar
  assert.equal(evaluate(request({ recipient: { timezone: "Asia/Manila" } }), ctx({ now: late })).action, "send");
});

// ---------------------------------------------------------------- G-2
test("G-2: service respeita menor, autoexclusao e trava de risco", () => {
  const svc = (r: RequestOverrides["recipient"]) => request({ category: "service", recipient: r });
  const open = ctx({ lastInboundAt: new Date(NOON_SP.getTime() - 3600_000) });
  assert.deepEqual(evaluate(svc({}), open), { action: "send" });
  assert.deepEqual(evaluate(svc({ isMinor: true }), open), { action: "block", reason: "minor" });
  assert.deepEqual(evaluate(svc({ selfExcluded: true }), open), { action: "block", reason: "self_excluded" });
  assert.deepEqual(evaluate(svc({ riskLocked: true }), open), { action: "block", reason: "risk_locked" });
});

test("G-2: janela de 24h so pela mensagem recebida registrada no gateway (o pedido nao abre a janela)", () => {
  const svc = request({ category: "service" });
  assert.equal("lastInboundAt" in svc.recipient, false);
  assert.deepEqual(evaluate(svc, ctx({ lastInboundAt: null })), { action: "block", reason: "outside_service_window" });
  assert.deepEqual(evaluate(svc, ctx({ lastInboundAt: new Date(NOON_SP.getTime() - 25 * 3600_000) })), { action: "block", reason: "outside_service_window" });
});

// ---------------------------------------------------------------- G-3
test("G-3: opt-out da API bloqueia mesmo com o cache do gateway vazio (Redis perdido)", () => {
  const r = request({ recipient: { optedOutAt: "2026-11-01T10:00:00Z" } });
  assert.deepEqual(evaluate(r, ctx({ cachedOptOutAt: null })), { action: "block", reason: "opted_out" });
  assert.deepEqual(evaluate(request(), ctx({ cachedOptOutAt: new Date("2026-11-01T10:00:00Z") })), { action: "block", reason: "opted_out" });
  // service: o jogador voltou a escrever DEPOIS do opt-out -> atendente pode responder
  const svc = request({ category: "service", recipient: { optedOutAt: "2026-11-18T10:00:00Z" } });
  assert.deepEqual(evaluate(svc, ctx({ lastInboundAt: new Date("2026-11-18T14:00:00Z") })), { action: "send" });
  assert.deepEqual(evaluate(svc, ctx({ lastInboundAt: new Date("2026-11-18T09:00:00Z") })), { action: "block", reason: "opted_out" });
});

// ---------------------------------------------------------------- G-5 / regras basicas
test("marketing: opt-in obrigatorio, idade confirmada quando a casa exige, casa pausada", () => {
  assert.deepEqual(evaluate(request({ recipient: { optInWhatsapp: false } }), ctx()), { action: "block", reason: "no_opt_in" });
  const strict = brandPolicySchema.parse({ requireAgeVerified: true });
  assert.deepEqual(evaluate(request({ recipient: { ageVerified: false } }), ctx({ policy: strict })), { action: "block", reason: "age_unverified" });
  assert.deepEqual(evaluate(request(), ctx({ brandPaused: true })), { action: "block", reason: "brand_paused" });
  assert.deepEqual(evaluate(request({ expiresAt: "2026-11-18T14:00:00Z" }), ctx()), { action: "block", reason: "expired" });
});

// ---------------------------------------------------------------- G-6 / G-7
test("G-6/G-7: ids da Cloud so digitos, versao valida e teto de limite diario por provedor", () => {
  const cloud = { phoneNumberId: "1234567890", wabaId: "9876543210", accessTokenEnc: "v1.a.b.c", apiVersion: "v23.0" };
  assert.equal(accountConfigSchema.safeParse(account({ provider: "cloud", cloud })).success, true);
  assert.equal(accountConfigSchema.safeParse(account({ provider: "cloud", cloud: { ...cloud, phoneNumberId: "../me" } })).success, false);
  assert.equal(accountConfigSchema.safeParse(account({ provider: "cloud", cloud: { ...cloud, apiVersion: "x" } })).success, false);
  assert.equal(accountConfigSchema.safeParse(account({ provider: "plugin:qr", dailyLimit: 5000 })).success, false);
  assert.equal(accountConfigSchema.safeParse(account({ provider: "plugin:qr", dailyLimit: 1000 })).success, true);
  assert.equal(accountConfigSchema.safeParse(account({ provider: "cloud" })).success, false);
});

// ---------------------------------------------------------------- palavras-chave (G-9)
test("palavras de saida em varias linguas, sem falso positivo em frase longa", () => {
  const kws = effectiveOptOutKeywords(policy);
  for (const t of ["SAIR", "sair", "Sair!", "por favor sair", "STOP", "Unsubscribe", "退订", "退订谢谢", "band karo", "BAND", "หยุด", "수신거부"]) {
    assert.ok(matchKeyword(t, kws), `deveria ser saida: ${t}`);
  }
  for (const t of ["nao quero parar de jogar agora", "qual o codigo do bonus?", "obrigado", null, ""]) {
    assert.equal(matchKeyword(t, kws), null, `nao deveria ser saida: ${t}`);
  }
});
