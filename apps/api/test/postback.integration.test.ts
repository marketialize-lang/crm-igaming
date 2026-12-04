import assert from "node:assert/strict";
import { test } from "node:test";
import { signPayload } from "@crm/shared";
import { ago,api,login,ownerQuery,sendEvents,setup,uid } from "./helpers.js";

test("postback entra no pipeline v1, deduplica repetição e evento já recebido pelo webhook",async(t)=>{
  const ctx=await setup();t.after(()=>ctx.close());
  const brand=ctx.a.brands[0]!;const owner=ctx.a.users.find((u)=>u.role==="owner")!;const cookie=await login(ctx.url,owner.email,owner.password);
  const configured=await api(ctx.url,cookie,`/brands/${brand.id}/postback`,{method:"POST",body:JSON.stringify({signatureRequired:true})});
  assert.equal(configured.status,200,JSON.stringify(configured.body));
  const otherOwner=ctx.b.users.find((u)=>u.role==="owner")!;const otherCookie=await login(ctx.url,otherOwner.email,otherOwner.password);
  assert.equal((await api(ctx.url,otherCookie,`/brands/${brand.id}/postback`)).status,404);
  const depositUrl=new URL(configured.body.urls.find((x:{event:string})=>x.event==="deposit").url);const token=depositUrl.pathname.split("/").at(-1)!;
  const send=(transactionId:string)=>{
    const query={event:"deposit",uid:"postback-player",txid:transactionId,amount:"8.50",currency:"EUR",time:ago(10),status:"success"};
    const canonical=Object.entries(query).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
    const timestamp=Math.floor(Date.now()/1000);
    return fetch(`${ctx.url}/api/v1/pb/${token}?${new URLSearchParams(query)}`,{headers:{"x-timestamp":String(timestamp),"x-signature":signPayload(configured.body.signingSecret,timestamp,canonical)}});
  };
  const freshId=`pb-${uid()}`;const fresh=await send(freshId);assert.equal(fresh.status,200);assert.equal((await fresh.json()).status,"accepted");
  const same=await send(freshId);assert.equal(same.status,200);assert.equal((await same.json()).status,"duplicate");
  const externalId=`pb-replay-${uid()}`;const first=await send(externalId);assert.equal(first.status,200);assert.equal((await first.json()).status,"accepted");
  const replay=await send(externalId);assert.equal(replay.status,200);assert.equal((await replay.json()).status,"duplicate");
  const webhookId=`webhook-first-${uid()}`;
  await sendEvents(ctx.url,brand,{event_id:uid(),type:"deposito",occurred_at:ago(30),player_id:"postback-player",transaction_id:webhookId,amount:"4.00",currency:"BRL"});
  const fromPostback=await send(webhookId);const replayText=await fromPostback.text();
  const safePath=new URL(fromPostback.url).pathname.replace(token,"<redacted-token>");
  if(fromPostback.status!==200)throw new Error(`postback replay returned ${fromPostback.status}; path=${safePath}; body=${replayText}`);
  const replayBody=JSON.parse(replayText);assert.equal(replayBody.status,"duplicate");
  const persisted=await ownerQuery(ctx.a.tenantId,"select count(*)::int as n from events_raw where brand_id=$1 and payload->>'transaction_id'=$2",[brand.id,webhookId]);assert.equal(persisted[0]!.n,1);
});
