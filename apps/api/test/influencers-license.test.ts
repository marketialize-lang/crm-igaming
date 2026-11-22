/**
 * Decisao de licenca do diretor: influenciadores BASICO em toda licenca (cadastro, links/cupons, vinculo, ranking, Kanban por
 * influenciador, acordos fixo e CPA, extrato com status); `influencers_advanced` libera RevShare, hibrido, minimo garantido,
 * hierarquia de 2 niveis, selo de qualidade e casos de fraude. Erro: 403 module_not_licensed com o nome do modulo.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { setup, login, api, sendEvents, uid, ownerQuery, type TestCtx } from "./helpers.js";

const keys = generateKeyPairSync("ed25519");
process.env.LICENSE_PUBLIC_KEY = keys.publicKey.export({ type: "spki", format: "pem" }).toString();

let ctx: TestCtx;
let owner: string;
let brand: { id: string; publicKey: string; secret: string };
const post = (path: string, body: unknown = {}) => api(ctx.url, owner, path, { method: "POST", body: JSON.stringify(body) });
const thisMonth = () => new Date().toISOString().slice(0, 7);

async function install(modules: string[]) {
  const fmt = await import("../src/license/license-format.js");
  const installationId = (await api(ctx.url, owner, `/license/installation`)).body.installationId;
  const key = fmt.signLicense({
    v: 1, licenseId: randomUUID(), customer: { name: "X" }, plan: "unlimited", maxBrands: null, modules: modules as never,
    issuedAt: new Date().toISOString(), expiresAt: null, installationId,
  }, keys.privateKey);
  const r = await post(`/license`, { key });
  assert.equal(r.status, 201, JSON.stringify(r.body));
}

function assertNotLicensed(r: { status: number; body: any }, feature: string) {
  assert.equal(r.status, 403, JSON.stringify(r.body));
  assert.equal(r.body.error.code, "module_not_licensed");
  assert.equal(r.body.error.details.module, "influencers_advanced");
  assert.ok(r.body.error.details.features.includes(feature), JSON.stringify(r.body.error.details));
  assert.match(r.body.error.message, /influencers_advanced/);
}

before(async () => {
  ctx = await setup();
  await ownerQuery(ctx.a.tenantId, `update brands set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{links}', '{"allowedDomains":["casa.example"]}'::jsonb)`); // F3-5
  const o = ctx.a.users.find((u) => u.role === "owner")!;
  owner = await login(ctx.url, o.email, o.password);
  brand = ctx.a.brands[2]!;
});
after(async () => ctx?.close());

describe("influenciadores x licenca", () => {
  let basicId: string;

  test("licenca sem influencers_advanced: basico funciona (cadastro, fixo + CPA, link, vinculo, ranking, Kanban, extrato)", async () => {
    await install([]);
    const inf = await post(`/influencers`, {
      brandId: brand.id, name: "Basico", deal: { startsOn: thisMonth(), currency: "USD", terms: { fixo: { valor: "300", periodicidade: "mes" }, cpa: { valor: "40" } } },
    });
    assert.equal(inf.status, 201, JSON.stringify(inf.body));
    basicId = inf.body.id;
    const link = await post(`/influencers/${basicId}/links`, { subId: "yt", baseUrl: "https://casa.example/cadastro", coupon: "BASICO10" });
    assert.equal(link.status, 201, JSON.stringify(link.body));
    const ext = uid("lic");
    await sendEvents(ctx.url, brand, { event_id: uid(), type: "cadastro", occurred_at: new Date(Date.now() - 60_000).toISOString(), player_id: ext, ref_id: inf.body.refId, phone: "+5511955550101", country: "BR" });
    const board = await api(ctx.url, owner, `/players?brandId=${brand.id}&influencerId=${basicId}`);
    assert.equal(board.status, 200);
    assert.equal(board.body.items.length, 1, "Kanban/lista por influenciador");
    const rank = await api(ctx.url, owner, `/influencers/ranking?brandId=${brand.id}`);
    assert.equal(rank.status, 200);
    const item = rank.body.items.find((x: any) => x.influencer.id === basicId);
    assert.equal(item.cadastros, 1);
    assert.equal(item.selo, null, "selo e do modulo avancado");
    const st = await api(ctx.url, owner, `/influencers/${basicId}/statements/${thisMonth()}`);
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.equal(st.body.status, "previa");
    assert.equal(st.body.total, "300.00");
    const ov = await api(ctx.url, owner, `/influencers/${basicId}/overview`);
    assert.equal(ov.status, 200);
    assert.equal(ov.body.cards.selo, null);
  });

  test("licenca sem influencers_advanced: avancado responde module_not_licensed com o nome do modulo", async () => {
    const deal = (terms: unknown) => ({ startsOn: thisMonth(), currency: "USD", terms });
    assertNotLicensed(await post(`/influencers/${basicId}/deals`, deal({ revshare: { pct: "0.30", carry: true } })), "revshare");
    assertNotLicensed(await post(`/influencers/${basicId}/deals`, deal({ revshare: { faixas: [{ ate: "1000", pct: "0.2" }, { ate: null, pct: "0.3" }], carry: true } })), "revshare");
    assertNotLicensed(await post(`/influencers/${basicId}/deals`, deal({ cpa: { valor: "40" }, revshare: { pct: "0.2", carry: false } })), "hibrido");
    assertNotLicensed(await post(`/influencers/${basicId}/deals`, deal({ cpa: { valor: "40" }, minimo: "500" })), "minimo_garantido");
    assertNotLicensed(await post(`/influencers/${basicId}/deals`, deal({ cpa: { valor: "40" }, overridePct: "0.1" })), "hierarquia");
    assertNotLicensed(await post(`/influencers/${basicId}/deals/preview`, { currency: "USD", terms: { revshare: { pct: "0.3", carry: true } } }), "revshare");
    assertNotLicensed(await post(`/influencers`, { brandId: brand.id, name: "Filho", parentId: basicId }), "hierarquia");
    assertNotLicensed(await post(`/influencers`, { brandId: brand.id, name: "RS", deal: deal({ revshare: { pct: "0.3", carry: true } }) }), "revshare");
    const kid = await post(`/influencers`, { brandId: brand.id, name: "Sem pai" });
    assert.equal(kid.status, 201);
    assertNotLicensed(await api(ctx.url, owner, `/influencers/${kid.body.id}`, { method: "PATCH", body: JSON.stringify({ parentId: basicId }) }), "hierarquia");
    assertNotLicensed(await api(ctx.url, owner, `/brands/${brand.id}/influencers/quality`), "selo_qualidade");
    assertNotLicensed(await api(ctx.url, owner, `/brands/${brand.id}/influencers/fraud-cases`), "casos_fraude");
    assertNotLicensed(await post(`/influencers/fraud-cases/${randomUUID()}/decision`, { decision: "descartar" }), "casos_fraude");
    // Nada foi gravado pelas tentativas bloqueadas.
    const deals = (await api(ctx.url, owner, `/influencers/${basicId}/deals`)).body;
    assert.equal(deals.length, 1);
  });

  test("com influencers_advanced: RevShare, hibrido, minimo, hierarquia, selo e fraude liberados", async () => {
    await install(["influencers_advanced"]);
    const d = await post(`/influencers/${basicId}/deals`, { startsOn: thisMonth(), currency: "USD", terms: { cpa: { valor: "40" }, revshare: { pct: "0.25", carry: true }, minimo: "100", overridePct: "0.05" } });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const kid = await post(`/influencers`, { brandId: brand.id, name: "Filho", parentId: basicId });
    assert.equal(kid.status, 201, JSON.stringify(kid.body));
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/influencers/quality`)).status, 200);
    assert.equal((await api(ctx.url, owner, `/brands/${brand.id}/influencers/fraud-cases`)).status, 200);
    const rank = await api(ctx.url, owner, `/influencers/ranking?brandId=${brand.id}`);
    assert.ok(rank.body.items.find((x: any) => x.influencer.id === basicId).selo, "selo volta com o modulo");
  });
});
