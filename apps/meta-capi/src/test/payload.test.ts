import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { capiSendRequestSchema } from "../contract.js";
import { buildMetaEvents, externalId, mapEventNames, normalizeEmail, normalizeName, normalizePhoneForMeta, purchaseValue } from "../payload.js";
import { possiblyMinor, suppressionReason } from "../policy.js";
import { BRAND, NOW, pixel, request } from "./helpers.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

test("normalizacao antes do hash: e-mail, celular E.164 sem +, nome com acento (Meta), pais minusculo", () => {
  assert.equal(normalizeEmail("  Joao.Silva@Example.COM "), "joao.silva@example.com");
  assert.equal(normalizeEmail("sem-arroba"), null);
  assert.equal(normalizePhoneForMeta("+55 11 98888-7777"), "5511988887777");
  assert.equal(normalizePhoneForMeta("(11) 98888-7777", "BR"), "5511988887777");
  assert.equal(normalizePhoneForMeta("98888-7777"), null);
  assert.equal(normalizeName("João"), "joão");
  assert.equal(normalizeName("D'Ávila-Neto"), "dávilaneto");
  assert.equal(normalizeName("王"), "王");
});

test("payload: e-mail, celular, nome, pais e external_id SO em hash; fbp/fbc/ip/UA em claro; nenhum outro dado pessoal", () => {
  const req = capiSendRequestSchema.parse(request());
  const [purchase, ftd] = buildMetaEvents(req, req.user!, pixel());
  const u = purchase!.user_data;
  assert.deepEqual(u.em, [sha("joao.silva@example.com")]);
  assert.deepEqual(u.ph, [sha("5511988887777")]);
  assert.deepEqual(u.fn, [sha("joão")]);
  assert.deepEqual(u.ln, [sha("silva")]);
  assert.deepEqual(u.country, [sha("br")]);
  assert.deepEqual(u.external_id, [sha(`${BRAND}:casa-123`)]);
  assert.equal(u.external_id![0], externalId(BRAND, "casa-123"));
  assert.equal(u.fbp, "fb.1.1700000000000.111");
  assert.equal(u.fbc, `fb.1.${Date.parse("2026-11-18T14:00:00Z")}.IwAR-clique`, "fbc montado do fbclid com o ms do cadastro");
  assert.equal(u.client_ip_address, "203.0.113.10");
  assert.equal(u.client_user_agent, "Mozilla/5.0 (teste)");
  const json = JSON.stringify([purchase, ftd]);
  for (const pii of ["joao", "Joao", "João", "silva", "example.com", "98888", "5511988887777", "casa-123", "p-interno-1"]) assert.ok(!json.includes(pii), `vazou "${pii}"`);
  assert.deepEqual(Object.keys(u).sort(), ["client_ip_address", "client_user_agent", "country", "em", "external_id", "fbc", "fbp", "fn", "ln", "ph"]);
  // evento
  assert.equal(purchase!.event_name, "Purchase");
  assert.equal(ftd!.event_name, "FTD");
  assert.equal(purchase!.event_id, req.event.eventId);
  assert.equal(ftd!.event_id, req.event.eventId, "mesmo event_id do contrato (dedup com o Pixel do navegador)");
  assert.equal(purchase!.event_time, Math.floor(Date.parse("2026-11-18T14:58:00Z") / 1000));
  assert.equal(purchase!.action_source, "website");
  assert.equal(purchase!.event_source_url, "https://casa.example/");
  assert.deepEqual(purchase!.custom_data, { value: 150, currency: "BRL" });
});

test("fbc vindo da casa tem precedencia; sem UA => action_source system_generated; page_url vira event_source_url", () => {
  const req = capiSendRequestSchema.parse(request({ user: { fbc: "fb.1.1.ABC", fbclid: "ignorado" }, event: { pageUrl: "https://casa.example/deposito" } }));
  const [e] = buildMetaEvents(req, req.user!, pixel());
  assert.equal(e!.user_data.fbc, "fb.1.1.ABC");
  assert.equal(e!.action_source, "system_generated");
  assert.equal(e!.event_source_url, "https://casa.example/deposito");
});

test("mapeamento: cadastro, 1o/2o/3o deposito, Lead e eventos desligados", () => {
  const map = pixel().eventMap;
  const dep = (n: number) => ({ source: "deposito" as const, event: { depositSeq: n } as never });
  assert.deepEqual(mapEventNames({ source: "cadastro", event: {} as never }, map), ["CompleteRegistration"]);
  assert.deepEqual(mapEventNames(dep(1), map), ["Purchase", "FTD"]);
  assert.deepEqual(mapEventNames(dep(2), map), ["Purchase", "SegundoDeposito"]);
  assert.deepEqual(mapEventNames(dep(3), map), ["Purchase"]);
  assert.deepEqual(mapEventNames({ source: "cadastro", event: {} as never }, { ...map, cadastro: "Lead" }), ["Lead"]);
  assert.deepEqual(mapEventNames(dep(1), { ...map, ftd: null }), ["Purchase"]);
});

test("moeda nao ISO (USDT) exige metaValue da API", () => {
  assert.throws(() => purchaseValue({ event: { amount: "10", currency: "USDT" } as never }), /moeda_nao_iso|ISO/);
  assert.deepEqual(purchaseValue({ event: { amount: "10", currency: "USDT", metaValue: { amount: "10.01", currency: "USD" } } as never }), { value: 10.01, currency: "USD" });
});

test("supressao: menor, autoexcluido, opt-out, sem consentimento (quando exigido), atrasado, historico", () => {
  const p = pixel();
  const s = (over: Parameters<typeof request>[0], px = p) => suppressionReason(capiSendRequestSchema.parse(request(over)), px, NOW);
  assert.equal(s({}), null);
  assert.equal(s({}, pixel({ enabled: false })), "pixel_desligado");
  assert.equal(suppressionReason(capiSendRequestSchema.parse(request()), null, NOW), "pixel_desligado");
  assert.equal(s({ flags: { birthYear: 2009 } }), "menor_de_idade");
  assert.equal(s({ flags: { birthYear: 2008 } }), "menor_de_idade", "pode ter 17 anos: conservador");
  assert.equal(s({ flags: { birthYear: 2007 } }), null);
  assert.equal(s({ flags: { isMinor: true } }), "menor_de_idade");
  assert.equal(s({ flags: { selfExcluded: true } }), "autoexclusao");
  assert.equal(s({ flags: { consentAds: false } }), "opt_out_ads");
  assert.equal(s({ flags: { consentAds: null } }), null, "politica padrao: envia sem opt-out");
  assert.equal(s({ flags: { consentAds: null } }, pixel({ exigirConsentimentoAds: true })), "sem_consentimento_ads");
  assert.equal(s({ event: { occurredAt: "2026-11-18T10:00:00Z", receivedAt: "2026-11-18T12:30:00Z" } }), "evento_atrasado");
  assert.equal(s({ event: { occurredAt: "2026-11-18T10:00:00Z", receivedAt: "2026-11-18T12:30:00Z" } }, pixel({ frescorMinutos: 7 * 24 * 60 })), null);
  assert.equal(s({ event: { occurredAt: "2026-07-01T10:00:00Z", receivedAt: "2026-11-18T12:30:00Z" } }), "historico");
  assert.equal(possiblyMinor(undefined, NOW), false);
});

// ---------------------------------------------------------------------------- QA fase 2 (M-1, M-2, M-3)
test("M-1/M-3: vetores oficiais da Meta para nomes — NFC, minusculas neutras, acentos e alfabetos nao latinos mantidos", () => {
  // https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/customer-information-parameters
  assert.equal(sha(normalizeName("정")!), "8fa8cd9c440be61d0151429310034083132b35975c4bea67fdd74158eb51db14");
  assert.equal(normalizeName("Valéry"), "valéry");
  assert.ok(sha(normalizeName("Valéry")!).startsWith("08e1996b"));
  assert.ok(sha(normalizeName("Mary")!).startsWith("6915771b"));
  // entrada decomposta (NFD) vira a mesma coisa que a composta
  assert.equal(normalizeName("Vale\u0301ry"), "valéry");
  assert.equal(normalizeName("\u110C\u1165\u11BC"), "정");
  // japones: dakuten mantido; tailandes: vogais/tons (marcas) mantidos
  assert.equal(normalizeName("ガ"), "ガ");
  assert.equal(normalizeName("สมชาย"), "สมชาย");
  assert.equal(normalizeName("นิ่ม"), "นิ่ม");
  // minusculas sem regra de idioma do servidor (turco nao vira "ı")
  assert.equal(normalizeName("IŞIK"), "işik");
  assert.equal(normalizeName(" Ana-Maria! "), "anamaria");
});

test("M-2: celular de DDD 55 sem +55 usa a regra do @crm/shared (normalizePhone)", () => {
  assert.equal(normalizePhoneForMeta("(55) 98888-7777", "BR"), "5555988887777");
  assert.equal(normalizePhoneForMeta("55 55 98888-7777", "BR"), "5555988887777");
  assert.equal(normalizePhoneForMeta("+55 (55) 98888-7777", "BR"), "5555988887777");
});
