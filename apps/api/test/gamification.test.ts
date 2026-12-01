import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, ownerQuery, sendEvents, setup, uid } from "./helpers.js";
import { signPlayerToken } from "../src/channels/site-token.js";

test("T35: desafios, ledger idempotente, bloqueio responsável e RLS por tenant", async (t) => {
  const ctx=await setup();t.after(()=>ctx.close());
  const brand=ctx.a.brands[0]!;const owner=ctx.a.users.find(x=>x.role==="owner")!;const cookie=await login(ctx.url,owner.email,owner.password);
  const cfg={
    brandId:brand.id,kind:"challenge",
    title:{"pt-BR":"Giros do dia",en:"Daily spins","zh-CN":"每日旋转",es:"Giros del día"},
    config:{task:"total_spins",target:2,rewardCoins:10,coinExpiryDays:30},
    startsAt:new Date(Date.now()-60_000).toISOString(),endsAt:new Date(Date.now()+86_400_000).toISOString(),
    totalBudget:500,playerBudget:50,controlPct:0,active:true,
  };
  const created=await api(ctx.url,cookie,"/gamification",{method:"POST",body:JSON.stringify(cfg)});
  assert.equal(created.status,201,JSON.stringify(created.body));
  const ext=uid("gamification-player");
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:ext,occurred_at:new Date().toISOString(),type:"cadastro"});
  const token=signPlayerToken(brand.secret,brand.publicKey,ext,Math.floor(Date.now()/1000)+3600);
  const site=(path:string,init:RequestInit={})=>fetch(`${ctx.url}/public/site${path}`,{...init,headers:{"content-type":"application/json","x-brand-key":brand.publicKey,authorization:`Bearer ${token}`,...(init.headers??{})}});
  const eventId="111e4567-e89b-42d3-a456-426614174000";
  const send=async(id:string)=>site("/gamification/events",{method:"POST",body:JSON.stringify({event:"spin",eventId:id})});
  assert.equal((await send(eventId)).status,201);
  assert.equal((await send(eventId)).status,201,"reenvio idempotente");
  const granted=await site("/gamification/events",{method:"POST",body:JSON.stringify({event:"spin",eventId:"222e4567-e89b-42d3-a456-426614174000"})});
  assert.deepEqual(await granted.json(),{accepted:true,granted:10});
  assert.equal((await ownerQuery(ctx.a.tenantId,`select count(*)::int n from gamification_coin_ledger where brand_id=$1 and reason='challenge'`,[brand.id]))[0].n,1);
  const snap=await site("/gamification");
  const mechanics=await snap.json() as {id:string;kind:string;eligible:boolean;progress:number;balance:number}[];
  assert.equal(mechanics[0]?.eligible,true);assert.equal(mechanics[0]?.progress,2);

  const limitedAt=new Date().toISOString();
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:ext,occurred_at:limitedAt,type:"deposit_limit",active:true});
  const blocked=await (await site("/gamification")).json() as {eligible:boolean;blocked:string}[];
  assert.equal(blocked[0]?.eligible,false);assert.equal(blocked[0]?.blocked,"limite_ativo");
  const denied=await site("/gamification/events",{method:"POST",body:JSON.stringify({event:"spin",eventId:"333e4567-e89b-42d3-a456-426614174000"})});
  assert.deepEqual(await denied.json(),{accepted:false,reason:"limite_ativo",granted:0});
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:ext,occurred_at:new Date(Date.now()-60_000).toISOString(),type:"deposit_limit",active:false});
  assert.equal(((await (await site("/gamification")).json()) as {eligible:boolean}[])[0]?.eligible,false,"evento antigo não limpa limite ativo");
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:ext,occurred_at:new Date(Date.now()+1_000).toISOString(),type:"deposit_limit",active:false});
  assert.equal(((await (await site("/gamification")).json()) as {eligible:boolean}[])[0]?.eligible,true);
  await sendEvents(ctx.url,brand,{event_id:uid(),player_id:ext,occurred_at:new Date(Date.now()+2_000).toISOString(),type:"responsible_pause",active:true});
  const paused=await (await site("/gamification")).json() as {eligible:boolean;blocked:string}[];
  assert.equal(paused[0]?.eligible,false);assert.equal(paused[0]?.blocked,"pausa_responsavel");
  const loss=await site("/gamification/events",{method:"POST",body:JSON.stringify({event:"loss",eventId:"444e4567-e89b-42d3-a456-426614174000"})});
  assert.equal(loss.status,400,"evento de perda nunca gera pontos");

  const flags=await ownerQuery(ctx.a.tenantId,`select c.relname,c.relrowsecurity,c.relforcerowsecurity from pg_class c where c.relname in ('gamification_mechanics','gamification_participants','gamification_coin_ledger','gamification_shop_orders','gamification_event_receipts') order by c.relname`);
  assert.equal(flags.length,5);assert.ok(flags.every(x=>x.relrowsecurity&&x.relforcerowsecurity),JSON.stringify(flags));
  const policies=await ownerQuery(ctx.a.tenantId,`select tablename,policyname from pg_policies where schemaname='public' and tablename like 'gamification_%'`);
  assert.equal(policies.length,5);assert.ok(policies.every(x=>x.policyname==="tenant_isolation"),JSON.stringify(policies));
  const cross=await api(ctx.url,cookie,`/gamification?brandId=${ctx.b.brands[0]!.id}`);
  assert.equal(cross.status,200);assert.deepEqual(cross.body,[]);
});
