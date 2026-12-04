import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { DatabaseIntegrationsService } from "../src/integrations/database-integrations.service.js";
import { api,login,ownerQuery,setup,uid } from "./helpers.js";

test("conector PostgreSQL lê tabela, pré-visualiza e envia eventos ao pipeline v1",async(t)=>{
  const ctx=await setup();
  const sourceTable=`t50_source_${randomUUID().replaceAll("-","")}`;
  const ownerUrl=new URL(process.env.DATABASE_OWNER_URL!);
  const tenantId=ctx.a.tenantId;const brand=ctx.a.brands[0]!;
  try{
    await ownerQuery(tenantId,`create table public.${sourceTable} (id bigint primary key, player_ext text not null, tx_ref text not null, total text not null, ccy text not null, created_at timestamptz not null)`);
    await ownerQuery(tenantId,`grant select on public.${sourceTable} to crm_app`);
    const transactionId=`db-${uid()}`;
    await ownerQuery(tenantId,`insert into public.${sourceTable} values (1,$1,$2,'19.25','BRL',now()-interval '2 days')`,["db-player",transactionId]);
    const owner=ctx.a.users.find((u)=>u.role==="owner")!;const cookie=await login(ctx.url,owner.email,owner.password);
    const payload={driver:"postgres",host:ownerUrl.hostname,port:Number(ownerUrl.port||5432),database_name:ownerUrl.pathname.slice(1),schema_name:"public",table_name:sourceTable,user_name:decodeURIComponent(ownerUrl.username),password:decodeURIComponent(ownerUrl.password),tls:false,event_type:"deposit",field_map:{player_id:"player_ext",transaction_id:"tx_ref",amount:"total",currency:"ccy",occurred_at:"created_at"},cursor_field:"created_at",interval_seconds:60};
    const created=await api(ctx.url,cookie,`/brands/${brand.id}/database-integrations`,{method:"POST",body:JSON.stringify(payload)});
    assert.equal(created.status,201,JSON.stringify(created.body));
    const preview=await api(ctx.url,cookie,`/brands/${brand.id}/database-integrations/${created.body.id}/preview`);
    assert.equal(preview.status,200,JSON.stringify(preview.body));assert.equal(preview.body.count,1);assert.equal(preview.body.rows[0].tx_ref,transactionId);
    const activated=await api(ctx.url,cookie,`/brands/${brand.id}/database-integrations/${created.body.id}/active`,{method:"POST",body:JSON.stringify({active:true})});
    assert.equal(activated.status,200,JSON.stringify(activated.body));
    await ownerQuery(tenantId,"update database_integrations set next_run_at=now()-interval '1 second' where id=$1",[created.body.id]);
    const service=ctx.app.get(DatabaseIntegrationsService) as unknown as {runDue:()=>Promise<void>};await service.runDue();
    const event=await ownerQuery(tenantId,"select type,payload->>'amount' as amount,payload->>'currency' as currency from events_raw where brand_id=$1 and payload->>'transaction_id'=$2",[brand.id,transactionId]);
    assert.deepEqual(event,[{type:"deposito",amount:"19.25",currency:"BRL"}]);
  }finally{
    await ctx.close();
    await ownerQuery(tenantId,`drop table if exists public.${sourceTable}`);
  }
});
