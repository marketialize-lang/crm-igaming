import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { cloneableSettings, remapBonusReferences, withoutSecrets } from "../src/house-setup/house-setup.service.js";

describe("T53 setup de casa",()=>{
  test("clona somente configuração permitida e nunca credenciais ou dados de jogadores",()=>{
    const result=cloneableSettings({currency:"EUR",timezone:"Asia/Manila",defaultLocale:"en",countries:["PH"],apiSecret:"secret",apiKey:"key",players:[{id:"p1"}],automation:{paused:true,quietHours:{start:21,end:8},webhookToken:"secret"},whiteLabel:{displayName:"old",primaryColor:"#010203",accentColor:"#040506",logoUrl:"https://private.test/logo"}}, {name:"New",currency:"BRL",country:"BR",domain:"new.example"});
    assert.equal(result.currency,"BRL"); assert.deepEqual(result.countries,["BR"]); assert.equal(result.whiteLabel.displayName,"New");
    assert.deepEqual(result.automation,{quietHours:{start:21,end:8}});
    assert.equal("apiSecret" in result,false); assert.equal("players" in result,false); assert.equal("apiKey" in result,false);
    assert.equal("logoUrl" in result.whiteLabel,false); assert.equal("webhookToken" in (result.automation??{}),false);
  });
  test("remove chaves de credencial recursivamente de conteúdo reaproveitado",()=>{
    assert.deepEqual(withoutSecrets({message:{body:"ok",access_token:"private",nested:{password:"private",keep:1}},rows:[{apiKey:"private",value:2}]}),{message:{body:"ok",nested:{keep:1}},rows:[{value:2}]});
  });
  test("reatribui referências a bônus clonados sem alterar ids que não são bônus",()=>{
    const ids=new Map([["old-bonus","new-bonus"]]);
    assert.deepEqual(remapBonusReferences({bonusId:"old-bonus",nested:[{bonus_id:"old-bonus",playerId:"old-bonus"}]},ids),{bonusId:"new-bonus",nested:[{bonus_id:"new-bonus",playerId:"old-bonus"}]});
  });
});
