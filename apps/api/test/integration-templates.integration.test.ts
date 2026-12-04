import assert from "node:assert/strict";
import { test } from "node:test";
import { api, login, setup } from "./helpers.js";

test("T51 saves, exports and imports a secret-free platform template", async (t) => {
  const ctx=await setup(); t.after(()=>ctx.close());
  const brand=ctx.a.brands[0]!; const owner=ctx.a.users.find((u)=>u.role==="owner")!;
  const cookie=await login(ctx.url,owner.email,owner.password); const path=`/brands/${brand.id}/integration-templates`;
  const body={platform:"Plataforma Demo",method:"postback",currencies:["BRL","CNY"],mappings:{deposit:{amount:"value",transaction_id:"txid"}},parameterNames:{transaction_id:"txid"}};
  const saved=await api(ctx.url,cookie,path,{method:"POST",body:JSON.stringify(body)}); assert.equal(saved.status,201);
  const exported=await api(ctx.url,cookie,`${path}/${saved.body.id}/export`); assert.equal(exported.status,200); assert.deepEqual(exported.body.mappings,body.mappings); assert.equal("token" in exported.body,false);
  const imported=await api(ctx.url,cookie,`${path}/import`,{method:"POST",body:JSON.stringify({...exported.body,platform:"Plataforma Cópia"})}); assert.equal(imported.status,201);
  const listed=await api(ctx.url,cookie,path); assert.equal(listed.body.templates.length,2);
});
