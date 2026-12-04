import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, ownerQuery, setup, uid } from "./helpers.js";

test("T53: convite técnico temporário e contas de pagamento reutilizadas entre casas",async t=>{
  const ctx=await setup(); t.after(()=>ctx.close());
  const owner=ctx.a.users.find(u=>u.role==="owner")!; const cookie=await login(ctx.url,owner.email,owner.password); const source=ctx.a.brands[0]!;
  await ownerQuery(ctx.a.tenantId,`insert into brand_channels (brand_id,tenant_id,email,push,popup) values ($1,$2,'{"enabled":true,"mode":"brand","host":"private.smtp","passEnc":"never-copy","fromName":"House"}','{"enabled":true}','{}')`,[source.id,ctx.a.tenantId]);
  await ownerQuery(ctx.a.tenantId,`insert into meta_pixel_config (brand_id,tenant_id,enabled,pixel_id,access_token_enc,website_url) values ($1,$2,true,'123456789','private-pixel-token','https://source.example')`,[source.id,ctx.a.tenantId]);
  await ownerQuery(ctx.a.tenantId,`insert into bonus_catalog (tenant_id,brand_id,name,type,value,code,active) values ($1,$2,'Source bonus','deposito','100%','source-secret-code',true)`,[ctx.a.tenantId,source.id]);
  const key=await api(ctx.url,cookie,`/brands/${source.id}/api-keys`,{method:"POST",body:JSON.stringify({name:"must not clone"})}); assert.equal(key.status,201);
  const created=await api(ctx.url,cookie,`/brands/${source.id}/clone-template`,{method:"POST",body:JSON.stringify({name:`Clone ${uid("h")}`,currency:"BRL",country:"BR",domain:"clone.example"})});
  assert.equal(created.status,201,JSON.stringify(created.body)); const clone=created.body;
  assert.equal(clone.settings.currency,"BRL"); assert.deepEqual(clone.settings.countries,["BR"]);
  assert.deepEqual((await api(ctx.url,cookie,`/brands/${clone.id}/api-keys`)).body,[]);
  const clonedConfig=await ownerQuery(ctx.a.tenantId,`select bc.email,m.enabled,m.access_token_enc,m.pixel_id from brand_channels bc join meta_pixel_config m on m.brand_id=bc.brand_id where bc.brand_id=$1`,[clone.id]);
  assert.equal(clonedConfig[0].email.host,undefined); assert.equal(clonedConfig[0].email.passEnc,undefined); assert.equal(clonedConfig[0].email.enabled,false); assert.equal(clonedConfig[0].enabled,false); assert.equal(clonedConfig[0].access_token_enc,null); assert.equal(clonedConfig[0].pixel_id,"123456789");
  const clonedBonus=await ownerQuery(ctx.a.tenantId,"select code,active from bonus_catalog where brand_id=$1",[clone.id]); assert.equal(clonedBonus.length,1); assert.equal(clonedBonus[0].code,null); assert.equal(clonedBonus[0].active,false);
  assert.equal((await api(ctx.url,cookie,`/brands/${ctx.b.brands[0]!.id}/clone-template`,{method:"POST",body:JSON.stringify({name:"cross tenant",currency:"USD",country:"US"})})).status,404);

  const account=await api(ctx.url,cookie,"/payment-accounts",{method:"POST",body:JSON.stringify({brandId:source.id,name:`PSP ${uid("p")}`,provider:"PSP test",currency:"BRL",settlementDays:2,methods:{pix:1.5}})});
  assert.equal(account.status,201,JSON.stringify(account.body));
  assert.equal((await api(ctx.url,cookie,`/payment-accounts/${account.body.id}/brands`,{method:"POST",body:JSON.stringify({brandId:clone.id})})).status,201);
  for(const brand of [source,clone]) { const list=await api(ctx.url,cookie,`/brands/${brand===source?source.id:clone.id}/payment-accounts`); assert.equal(list.status,200); assert.ok(list.body.some((a:any)=>a.id===account.body.id)); }
  assert.equal(Number((await ownerQuery(ctx.a.tenantId,"select count(*)::int n from payout_channels where account_id=$1",[account.body.id]))[0].n),2);

  const invite=await api(ctx.url,cookie,`/brands/${clone.id}/platform-invites`,{method:"POST",body:JSON.stringify({})}); assert.equal(invite.status,201,JSON.stringify(invite.body));
  const token=decodeURIComponent(String(invite.body.url).split("/platform-setup/")[1]);
  const view=await fetch(`${ctx.url}/public/platform-setup/${token}`); assert.equal(view.status,200); const details=await view.json() as any;
  assert.equal(details.brand,clone.name); assert.equal(details.locale,"zh-CN"); assert.ok(details.secret); assert.equal("players" in details,false);
  const testEvent=await fetch(`${ctx.url}/public/platform-setup/${token}/test`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({sample:details.sample})});
  assert.equal(testEvent.status,201); assert.equal((await testEvent.json() as any).persisted,false);
  const status=await api(ctx.url,cookie,`/brands/${clone.id}/platform-invites/latest`); assert.equal(status.body.completed,true);
  await ownerQuery(ctx.a.tenantId,"update platform_setup_invites set expires_at=now()-interval '1 second' where brand_id=$1",[clone.id]);
  const expired=await fetch(`${ctx.url}/public/platform-setup/${token}`); assert.equal(expired.status,404);
});
