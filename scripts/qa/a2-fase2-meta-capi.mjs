/**
 * A2 (QA) — meta-capi: vetores de hash da documentacao da Meta, deduplicacao, supressoes, lote com retentativa,
 * modo teste e provedor simulado. Roda o servico em processo (MemoryStore) com o simulado e com um "Graph" falso
 * (fetch interceptado: nenhuma chamada sai para a internet).
 * Uso: node scripts/qa/a2-fase2-meta-capi.mjs   (precisa de apps/meta-capi/dist)
 *
 * Vetores: https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/customer-information-parameters
 */
import { createHash, randomUUID } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
const ROOT = new URL("../../", import.meta.url).pathname;
const C = await import(ROOT + "apps/meta-capi/dist/index.js");
const { CapiService, MemoryStore, SimulatedCapiProvider, GraphProvider, buildUserData, buildMetaEvents, graphUrl } = C;

const out = [];
function check(id, desc, got, exp) {
  const ok = typeof exp === "function" ? Boolean(exp(got)) : String(got) === String(exp);
  out.push({ id, desc, ok, got: String(got), exp: typeof exp === "function" ? "(predicado)" : String(exp) });
  console.log(`${ok ? "OK   " : "FALHA"} ${id} ${desc} — obtido ${got}${typeof exp === "function" ? "" : `, esperado ${exp}`}`);
}
const obs = (id, desc, got) => { out.push({ id, desc, ok: null, got: String(got) }); console.log(`OBS   ${id} ${desc} — ${got}`); };
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const T = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000001";
const B2 = "bbbbbbbb-0000-4000-8000-000000000002";

// ------------------------------------------------------------------ H: hash normalizado x vetores da Meta
const ud = (user) => buildUserData({ brandId: B, externalPlayerId: "P1", event: { occurredAt: "2026-11-19T10:00:00Z" } }, user);
check("H1", "em John_Smith@gmail.com (vetor Meta)", ud({ email: "John_Smith@gmail.com" }).em?.[0], "62a14e44f765419d10fea99367361a727c12365e2520f32218d505ed9aa0f62f");
check("H1b", "em com espacos nas pontas", ud({ email: "  John_Smith@gmail.com " }).em?.[0], "62a14e44f765419d10fea99367361a727c12365e2520f32218d505ed9aa0f62f");
check("H2", "ph (650)555-1212, pais US (vetor Meta)", ud({ phone: "(650)555-1212", country: "US" }).ph?.[0], "e323ec626319ca94ee8bff2e4c87cf613be6ea19919ed1364124e16807ab3176");
check("H2b", "ph +1 650-555-1212 (E.164)", ud({ phone: "+1 650-555-1212" }).ph?.[0], "e323ec626319ca94ee8bff2e4c87cf613be6ea19919ed1364124e16807ab3176");
check("H2c", "ph BR DDD 55 sem +55: '(55) 98888-7777', pais BR -> 5555988887777", ud({ phone: "(55) 98888-7777", country: "BR" }).ph?.[0], sha("5555988887777"));
check("H2d", "ph BR DDD 11 sem +55: '(11) 98888-7777', pais BR -> 5511988887777", ud({ phone: "(11) 98888-7777", country: "BR" }).ph?.[0], sha("5511988887777"));
check("H2e", "ph PH com zero: '0917 123 4567', pais PH -> 639171234567", ud({ phone: "0917 123 4567", country: "PH" }).ph?.[0], sha("639171234567"));
check("H3", "fn Mary (vetor Meta)", ud({ firstName: "Mary" }).fn?.[0], "6915771be1c5aa0c886870b6951b03d7eafc121fea0e80a5ea83beb7c449f4ec");
check("H4", "fn Valéry (vetor Meta: 'valéry', COM acento)", ud({ firstName: "Valéry" }).fn?.[0], "08e1996b5dd49e62a4b4c010d44e4345592a863bb9f8e3976219bac29417149c");
check("H5", "fn 정 (vetor Meta, coreano)", ud({ firstName: "정" }).fn?.[0], "8fa8cd9c440be61d0151429310034083132b35975c4bea67fdd74158eb51db14");
check("H5b", "fn 王 (chines) = sha256('王')", ud({ firstName: "王" }).fn?.[0], sha("王"));
check("H6", "country US (vetor Meta)", ud({ country: "US" }).country?.[0], "79adb2a2fce5c6ba215fe5f27f532d4e7edbac4b6a5e09e1ef3a08084a904621");
check("H7", "external_id = sha256('<brandId>:<player_id>')", ud({}).external_id?.[0], sha(`${B}:P1`));
const full = ud({ email: "a@b.co", phone: "+5511988887777", country: "BR", name: "Ana Maria da Silva", ip: "200.1.2.3", userAgent: "UA/1", fbp: "fb.1.1.2", fbclid: "IwAR123", registeredAt: "2026-11-19T09:00:00Z" });
check("H8", "fbc montado do fbclid com ms do cadastro", full.fbc, `fb.1.${Date.parse("2026-11-19T09:00:00Z")}.IwAR123`);
check("H9", "so chaves permitidas em user_data", Object.keys(full).sort().join(","), "client_ip_address,client_user_agent,country,em,external_id,fbc,fbp,fn,ln,ph");
check("H10", "em/ph/fn/ln/country so em hash (64 hex)", ["em", "ph", "fn", "ln", "country", "external_id"].every((k) => /^[0-9a-f]{64}$/.test(full[k][0])), true);
check("H11", "fbp/ip/ua em claro", `${full.fbp}|${full.client_ip_address}|${full.client_user_agent}`, "fb.1.1.2|200.1.2.3|UA/1");
obs("H12", "sobrenome de 'Ana Maria da Silva' (ln = ultimo token)", full.ln[0] === sha("silva") ? "silva" : "outro");
check("H13", "fn com hifen/apostrofo 'Jean-Luc' -> 'jeanluc'", ud({ firstName: "Jean-Luc" }).fn?.[0], sha("jeanluc"));
check("H14", "email invalido nao vai", ud({ email: "sem-arroba" }).em, undefined);

// ------------------------------------------------------------------ servico em processo
let nowMs = Date.parse("2026-11-19T12:00:00Z");
const now = () => new Date(nowMs);
function mkService({ provider, batch } = {}) {
  const store = new MemoryStore(() => nowMs);
  const logs = [];
  const prov = provider ?? new SimulatedCapiProvider(now);
  const svc = new CapiService({ store, providers: new Map([[prov.kind, prov]]), emit: async (e) => { logs.push(e); }, decrypt: (s) => (s.startsWith("v1.") ? s.split(".")[3] : s), now, batch: batch ?? { lingerMs: 20 } });
  return { svc, store, logs, prov };
}
const pixel = (over = {}) => ({ tenantId: T, brandId: B, enabled: true, provider: "simulated", pixelId: "1234567890", eventMap: { cadastro: "CompleteRegistration", deposito: "Purchase", ftd: "FTD", segundoDeposito: "SegundoDeposito" }, frescorMinutos: 120, modoTeste: false, exigirConsentimentoAds: false, websiteUrl: "https://casa.example/", ...over });
let n = 0;
function dep(over = {}) {
  const { event, flags, user, ...rest } = over;
  const eid = event?.eventId ?? `ev-${++n}`;
  return {
    requestId: `${rest.brandId ?? B}:${eid}`, tenantId: T, brandId: B, playerId: "pl-1", externalPlayerId: "P1", source: "deposito",
    event: { eventId: eid, occurredAt: new Date(nowMs - 60_000).toISOString(), receivedAt: new Date(nowMs - 30_000).toISOString(), depositSeq: 3, amount: "150.00", currency: "BRL", ...event },
    user: { email: "a@b.co", phone: "+5511988887777", country: "BR", ip: "200.1.2.3", userAgent: "UA/1", fbp: "fb.1.1.2", ...user },
    flags: { birthYear: 1990, isMinor: false, selfExcluded: false, consentAds: true, ...flags },
    teste: false, reenvio: false, createdAt: new Date(nowMs).toISOString(), ...rest,
  };
}

{ // D: mapeamento e deduplicacao
  const { svc, prov, logs } = mkService();
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel() });
  const names = async (seq) => { const r = dep({ event: { depositSeq: seq } }); await svc.handleSend(r); return prov.received.flatMap((b) => b.events).filter((e) => e.event_id === r.event.eventId).map((e) => e.event_name).join("+"); };
  check("D1", "1o deposito", await names(1), "Purchase+FTD");
  check("D2", "2o deposito", await names(2), "Purchase+SegundoDeposito");
  check("D3", "3o deposito", await names(3), "Purchase");
  const r = dep({ event: { depositSeq: 1 } });
  await svc.handleSend(r); const o2 = await svc.handleSend(r);
  check("D4", "mesmo deposito reenviado (2o job) -> duplicados", `${o2.duplicados}`, "2");
  check("D5", "Meta recebeu o event_id 1x por evento", prov.received.flatMap((b) => b.events).filter((e) => e.event_id === r.event.eventId).length, 2);
  const o3 = await svc.handleSend({ ...r, reenvio: true });
  check("D6", "reenvio manual depois de 'enviado' nao reenvia", o3.duplicados, 2);
  const cad = dep({ source: "cadastro", event: { depositSeq: undefined, amount: undefined, currency: undefined } });
  await svc.handleSend(cad);
  check("D7", "cadastro -> CompleteRegistration sem custom_data", JSON.stringify(prov.received.flatMap((b) => b.events).filter((e) => e.event_id === cad.event.eventId).map((e) => [e.event_name, e.custom_data ?? null])), '[["CompleteRegistration",null]]');
  const ev = prov.received.flatMap((b) => b.events).find((e) => e.event_id === r.event.eventId);
  check("D8", "event_time = occurredAt em segundos; value numero; currency ISO", `${ev.event_time}|${ev.custom_data.value}|${ev.custom_data.currency}|${ev.action_source}`, `${Math.floor(Date.parse(r.event.occurredAt) / 1000)}|150|BRL|website`);
  check("D9", "log nao carrega PII (sem email/telefone/ip)", /a@b\.co|5511988887777|200\.1\.2\.3/.test(JSON.stringify(logs)), false);
  const usdt = dep({ event: { currency: "USDT" } }); await svc.handleSend(usdt);
  check("D10", "moeda nao ISO (USDT) sem metaValue -> erro moeda_nao_iso", logs.filter((l) => l.requestId === usdt.requestId).map((l) => l.motivo).join(","), "moeda_nao_iso");
  const usdt2 = dep({ event: { currency: "USDT", metaValue: { amount: "30.00", currency: "USD" } } }); await svc.handleSend(usdt2);
  check("D11", "USDT com metaValue USD -> enviado em USD", prov.received.flatMap((b) => b.events).find((e) => e.event_id === usdt2.event.eventId)?.custom_data?.currency, "USD");
  // concorrencia: 2 jobs do mesmo evento ao mesmo tempo
  const rc = dep({ event: { depositSeq: 3 } });
  const [a, b] = await Promise.all([svc.handleSend(rc), svc.handleSend(rc)]);
  check("D12", "2 jobs simultaneos do mesmo evento -> 1 envio", a.enviados + b.enviados, 1);
  // outro dono tentando usar a casa B
  const x = await svc.handleSend(dep({ tenantId: "aaaaaaaa-0000-4000-8000-0000000000ff" }));
  check("D13", "pedido de outro tenant para a casa B -> erro casa_de_outro_dono", x.erros, 1);
}

{ // S: supressoes
  const { svc, logs } = mkService();
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel() });
  const motivo = async (r) => { await svc.handleSend(r); return [...new Set(logs.filter((l) => l.requestId === r.requestId).map((l) => `${l.status}:${l.motivo ?? ""}`))].join(","); };
  const y = new Date(nowMs).getUTCFullYear();
  check("S1", "isMinor", await motivo(dep({ flags: { isMinor: true } })), "suprimido:menor_de_idade");
  check("S2", `birthYear ${y - 18} (pode ter 17) -> suprime`, await motivo(dep({ flags: { birthYear: y - 18 } })), "suprimido:menor_de_idade");
  check("S3", `birthYear ${y - 19} -> envia`, await motivo(dep({ flags: { birthYear: y - 19 } })), "enviado:");
  check("S4", "autoexcluido", await motivo(dep({ flags: { selfExcluded: true } })), "suprimido:autoexclusao");
  check("S5", "consentAds=false (opt-out)", await motivo(dep({ flags: { consentAds: false } })), "suprimido:opt_out_ads");
  check("S6", "consentAds=null com politica (b)", await motivo(dep({ flags: { consentAds: null } })), "enviado:");
  check("S7", "atrasado 121 min (frescor 120)", await motivo(dep({ event: { occurredAt: new Date(nowMs - 121 * 60_000).toISOString(), receivedAt: new Date(nowMs).toISOString() } })), "suprimido:evento_atrasado");
  check("S8", "historico (91 dias)", await motivo(dep({ event: { occurredAt: new Date(nowMs - 91 * 86400e3).toISOString(), receivedAt: new Date(nowMs).toISOString() } })), "suprimido:historico");
  check("S9", "fresco na chegada, mas job parado 7 dias na fila -> nao envia", await motivo(dep({ event: { occurredAt: new Date(nowMs - 7 * 86400e3 - 60_000).toISOString(), receivedAt: new Date(nowMs - 7 * 86400e3).toISOString() } })), (g) => g.startsWith("erro") || g.startsWith("suprimido"));
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ exigirConsentimentoAds: true }) });
  check("S10", "politica (a): consentAds=null -> suprime", await motivo(dep({ flags: { consentAds: null } })), "suprimido:sem_consentimento_ads");
  check("S11", "politica (a): consentAds=true -> envia", await motivo(dep()), "enviado:");
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ enabled: false }) });
  check("S12", "pixel desligado", await motivo(dep()), "suprimido:pixel_desligado");
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ eventMap: { cadastro: null, deposito: "Purchase", ftd: null, segundoDeposito: null } }) });
  check("S13", "cadastro desligado no eventMap", await motivo(dep({ source: "cadastro", event: { depositSeq: undefined } })), "suprimido:evento_nao_mapeado");
  check("S14", "menor + evento de teste: teste NAO pula a supressao", await motivo(dep({ teste: true, flags: { isMinor: true } })), "suprimido:menor_de_idade");
  const noBirth = dep(); delete noBirth.flags.birthYear;
  obs("S15", "sem birthYear e sem isMinor (idade desconhecida)", await motivo(noBirth));
}

{ // T: modo teste
  const { svc, prov, logs } = mkService();
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel() });
  const t1 = dep({ teste: true });
  await svc.handleSend(t1);
  check("T1", "teste:true sem testEventCode -> erro sem_codigo_de_teste", logs.filter((l) => l.requestId === t1.requestId).map((l) => l.motivo).join(","), "sem_codigo_de_teste");
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ testEventCode: "TEST123" }) });
  const t2 = dep({ teste: true, event: { occurredAt: new Date(nowMs - 30 * 86400e3).toISOString(), receivedAt: new Date(nowMs).toISOString() } });
  await svc.handleSend(t2);
  obs("T2", "evento de teste com occurredAt de 30 dias (pula frescor) ->", logs.filter((l) => l.requestId === t2.requestId).map((l) => `${l.status}:${l.motivo ?? ""}`).join(","));
  const t3 = dep({ teste: true });
  await svc.handleSend(t3);
  check("T3", "teste:true -> lote com test_event_code", prov.received.find((b) => b.events.some((e) => e.event_id === t3.event.eventId))?.testEventCode, "TEST123");
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ testEventCode: "TEST123", modoTeste: true }) });
  const t4 = dep();
  await svc.handleSend(t4);
  check("T4", "modoTeste da casa -> evento normal sai com test_event_code", prov.received.find((b) => b.events.some((e) => e.event_id === t4.event.eventId))?.testEventCode, "TEST123");
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ testEventCode: "TEST123", modoTeste: false }) });
  const o = await svc.handleSend(t4);
  obs("T5", "mesmo evento depois de desligar o modo teste", `enviados=${o.enviados} duplicados=${o.duplicados}`);
}

{ // L: lote, isolamento de erro de dados, retentativa (Graph falso, sem rede)
  const calls = [];
  let mode = "ok";
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, n: body.data.length, hasToken: Boolean(body.access_token), test: body.test_event_code, redirect: init.redirect });
    const j = (status, obj, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", ...headers } });
    if (mode === "500") return j(500, { error: { message: "Service unavailable", code: 1, is_transient: true } });
    if (mode === "429") return j(400, { error: { message: "rate", code: 4 } });
    if (mode === "190") return j(400, { error: { message: "token expirado", code: 190 } });
    if (mode === "retryafter") return j(503, { error: { message: "busy", code: 2 } }, { "retry-after": "300" });
    if (body.data.some((e) => e.event_id.startsWith("ruim"))) return j(400, { error: { message: "Invalid parameter", code: 100, fbtrace_id: "x" } });
    return j(200, { events_received: body.data.length, fbtrace_id: "ok" });
  };
  const graph = new GraphProvider(fakeFetch);
  const { svc, logs, store } = mkService({ provider: graph, batch: { lingerMs: 50, maxBatch: 1000 } });
  await svc.handleControl({ type: "pixel.upsert", pixel: pixel({ provider: "graph", accessTokenEnc: "v1.aaaa.bbbb.TOKEN-SECRETO" }) });
  const rs = Array.from({ length: 10 }, () => dep());
  await Promise.all(rs.map((r) => svc.handleSend(r)));
  check("L1", "10 eventos dentro do linger -> 1 chamada", `${calls.length} chamada(s), ${calls[0]?.n} eventos`, "1 chamada(s), 10 eventos");
  check("L2", "token no corpo, nunca na URL; redirect=error; host fixo", `${calls[0].hasToken}|${calls[0].url.includes("TOKEN")}|${calls[0].redirect}|${calls[0].url}`, "true|false|error|https://graph.facebook.com/v23.0/1234567890/events");
  calls.length = 0;
  const lote = [dep(), dep({ event: { eventId: "ruim-1" } }), dep()];
  const res = await Promise.all(lote.map((r) => svc.handleSend(r)));
  check("L3", "erro de dados num lote de 3 -> isola: 2 enviados, 1 erro, sem retentativa", res.map((r) => `${r.kind}:${r.enviados ?? 0}/${r.erros ?? 0}`).join(" "), "done:1/0 done:0/1 done:1/0");
  check("L4", "chamadas: 1 lote + 3 individuais", calls.length, 4);
  mode = "500";
  const r5 = dep();
  const o5 = await svc.handleSend(r5, { attempt: 0, firstAttemptAt: new Date(nowMs).toISOString() });
  check("L5", "5xx -> retry em 30 s", `${o5.kind}:${o5.delayMs}`, "retry:30000");
  const o5b = await svc.handleSend(r5, { attempt: 3, firstAttemptAt: new Date(nowMs).toISOString() });
  check("L6", "5xx na 4a tentativa -> 240 s", `${o5b.kind}:${o5b.delayMs}`, "retry:240000");
  const o5c = await svc.handleSend(r5, { attempt: 10, firstAttemptAt: new Date(nowMs).toISOString() });
  check("L7", "teto do backoff 1 h", o5c.delayMs, 3_600_000);
  const o5d = await svc.handleSend(r5, { attempt: 10, firstAttemptAt: new Date(nowMs - 23.5 * 3600e3).toISOString() });
  check("L8", "passaria de 24 h de tentativas -> desiste com erro", `${o5d.kind}:${o5d.erros}`, "done:1");
  mode = "retryafter";
  check("L9", "Retry-After 300 s respeitado", (await svc.handleSend(dep(), { attempt: 0 })).delayMs, 300_000);
  mode = "429";
  check("L10", "limite de chamadas (code 4) -> >= 5 min", (await svc.handleSend(dep(), { attempt: 0 })).delayMs, (g) => g >= 300_000);
  mode = "190";
  const o190 = await svc.handleSend(dep(), { attempt: 0 });
  check("L11", "token invalido (190) -> >= 15 min e ultimoErro", `${o190.delayMs >= 900_000}|${(await store.getLastError(B))?.code}`, "true|190");
  mode = "ok";
  // um evento cujo depositSeq=1 gera Purchase+FTD: se a Meta aceitar so um... (dedup por evento Meta)
  const r12 = dep({ event: { depositSeq: 1 } });
  mode = "500"; await svc.handleSend(r12, { attempt: 0 }); mode = "ok";
  const o12 = await svc.handleSend(r12, { attempt: 1 });
  check("L12", "retentativa depois de 5xx envia os 2 eventos (claim liberado)", o12.enviados, 2);
  // 1001 eventos: 2 lotes
  calls.length = 0;
  await Promise.all(Array.from({ length: 1001 }, () => svc.handleSend(dep())));
  check("L13", "1001 eventos -> lotes de 1000 + 1", calls.map((c) => c.n).sort((a, b) => b - a).join("+"), "1000+1");
  check("L14", "graphUrl recusa pixelId com '/'", (() => { try { graphUrl("v23.0", "123/../me"); return "aceitou"; } catch { return "recusou"; } })(), "recusou");
  // excecao inesperada no provedor (bug/timeout nao tratado): o claim fica 'em_andamento' por 10 min?
  const boom = { kind: "graph", sendBatch: async () => { throw new Error("boom"); } };
  const m2 = mkService({ provider: boom });
  await m2.svc.handleControl({ type: "pixel.upsert", pixel: pixel({ provider: "graph", accessTokenEnc: "v1.aaaa.bbbb.x" }) });
  const rb = dep();
  let err = ""; try { await m2.svc.handleSend(rb); } catch (e) { err = e.message; }
  const again = await m2.svc.handleSend(rb).catch((e) => ({ kind: "throw:" + e.message }));
  obs("L15", "provedor lanca excecao: 1a tentativa / reprocessamento imediato do job", `${err || "sem excecao"} / ${again.kind}${again.duplicados !== undefined ? ` duplicados=${again.duplicados}` : ""}`);
}

mkdirSync(ROOT + "scripts/qa/out", { recursive: true });
writeFileSync(ROOT + "scripts/qa/out/a2-fase2-meta-capi.json", JSON.stringify(out, null, 2));
console.log(`\n${out.filter((x) => x.ok).length} OK, ${out.filter((x) => x.ok === false).length} FALHA, ${out.filter((x) => x.ok === null).length} OBS`);
