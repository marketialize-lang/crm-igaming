import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, ownerQuery, setup, type TestCtx } from "./helpers.js";
import { signMediaLink, verifyMediaLink, MEDIA_LINK_TTL_SECONDS } from "../src/ai/ai-media.js";

const png = Buffer.from("89504e470d0a1a0a01020304", "hex");

test("T44: imagens aprovadas vinculadas ao canal WhatsApp, privadas por URL HMAC curta", async (t) => {
  const ctx: TestCtx = await setup(); t.after(() => ctx.close());
  const brand = ctx.a.brands[0]!;
  const ownerUser = ctx.a.users.find((u) => u.role === "owner")!;
  const [{ id: ownerUserId }] = await ownerQuery(ctx.a.tenantId, `select id from users where email=$1`, [ownerUser.email]);
  const cookie = await login(ctx.url, ownerUser.email, ownerUser.password);
  const [agent] = await ownerQuery(ctx.a.tenantId, `select id from ai_agents where tenant_id=$1 limit 1`, [ctx.a.tenantId]);
  assert.ok(agent, "seed fornece agente do tenant para FK da biblioteca");

  const addAsset = async (channels: string[], status = "approved", assetBrand = brand.id, tenantId = ctx.a.tenantId) => {
    const [r] = await ownerQuery(tenantId, `insert into ai_media_assets (tenant_id,brand_id,agent_id,ratio,purpose,png,language,channels,status,approved_by,approved_at)
      values ($1,$2,$3,'1:1','campaign',$4,'pt-BR',$5::text[],$6,$7,case when $6='approved' then now() else null end) returning id`,
    [tenantId, assetBrand, agent.id, png, channels, status, ownerUserId]);
    return r.id as string;
  };
  const waAsset = await addAsset(["whatsapp"]);
  const bmOnly = await addAsset(["bm"]);
  const pending = await addAsset(["whatsapp"], "pending");
  const library = await api(ctx.url, cookie, `/ai/media?brandId=${brand.id}&channels=whatsapp`);
  assert.equal(library.status, 200);
  assert.ok(library.body.some((x: any) => x.id === waAsset));
  assert.ok(!library.body.some((x: any) => [bmOnly, pending].includes(x.id)));

  const createTemplate = (media: unknown) => api(ctx.url, cookie, `/brands/${brand.id}/templates`, { method: "POST", body: JSON.stringify({
    name: "template_imagem_t44", category: "marketing", body: { "pt-BR": "Confira esta imagem", en: "See this image" }, media,
  }) });
  const created = await createTemplate({ type: "image", aiMediaId: waAsset });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(created.body.media, { type: "image", aiMediaId: waAsset });
  const [stored] = await ownerQuery(ctx.a.tenantId, `select ai_media_id from message_templates where id=$1`, [created.body.id]);
  assert.equal(stored.ai_media_id, waAsset);
  assert.equal((await createTemplate({ type: "image", aiMediaId: bmOnly })).body.error.code, "media_channel_mismatch");
  assert.equal((await createTemplate({ type: "image", aiMediaId: pending })).body.error.code, "media_not_approved");
  assert.equal((await createTemplate({ type: "image", link: "https://example.test/img.png", aiMediaId: waAsset })).status, 400, "URL do cliente não pode acompanhar a referência do asset");
  assert.equal((await api(ctx.url, cookie, `/brands/${ctx.b.brands[0]!.id}/templates`, { method: "POST", body: JSON.stringify({ name: "cross", category: "marketing", body: { en: "x" }, media: { type: "image", aiMediaId: waAsset } }) })).status, 404, "casa de outro tenant não pode usar a imagem");

  const now = Math.floor(Date.now() / 1000);
  const claims = { tenantId: ctx.a.tenantId, brandId: brand.id, assetId: waAsset, channel: "whatsapp" as const, exp: now + MEDIA_LINK_TTL_SECONDS };
  const token = signMediaLink(claims, now);
  assert.deepEqual(verifyMediaLink(token, now), claims);
  assert.equal(verifyMediaLink(token + "x", now), null);
  assert.equal(verifyMediaLink(signMediaLink({ ...claims, exp: now + MEDIA_LINK_TTL_SECONDS + 100 }, now), now)?.exp, now + MEDIA_LINK_TTL_SECONDS, "token nunca excede TTL");
  assert.equal(verifyMediaLink(signMediaLink({ ...claims, exp: now + 1 }, now), now + 1), null, "token expirado");

  const publicUrl = `${ctx.url}/public/whatsapp/media/${waAsset}?token=${encodeURIComponent(token)}`;
  const file = await fetch(publicUrl);
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-type") ?? "", /image\/png/);
  assert.match(file.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
  const wrongChannel = await fetch(`${ctx.url}/public/whatsapp/media/${waAsset}?token=${encodeURIComponent(signMediaLink({ ...claims, channel: "bm" }, now))}`);
  assert.equal(wrongChannel.status, 404);
  await ownerQuery(ctx.a.tenantId, `update ai_media_assets set status='superseded' where id=$1`, [waAsset]);
  assert.equal((await fetch(publicUrl)).status, 404, "asset superseded deixa de ser servido por link antigo");
});
