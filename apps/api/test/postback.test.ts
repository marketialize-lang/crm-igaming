import assert from "node:assert/strict";
import { describe,test } from "node:test";
import { makePostbackEvent,defaultPostbackMappings } from "../src/integrations/postback.service.js";
import { mapDatabaseRow,quoteIdentifier,safeIdentifier } from "../src/integrations/database-integrations.service.js";

describe("T50 postback mapping",()=>{
  test("maps a successful deposit to the v1 contract and accepts unix time",()=>{
    const e=makePostbackEvent("deposit",{uid:"p-1",txid:"t-1",amount:"12.50",currency:"BRL",time:"1700000000",status:"success"},defaultPostbackMappings.deposit);
    assert.equal(e.type,"deposito"); assert.equal(e.transaction_id,"t-1"); assert.equal(e.occurred_at,"2023-11-14T22:13:20.000Z");
  });
  test("maps a pending withdrawal to a request event and rejects missing external ids",()=>{
    const e=makePostbackEvent("withdrawal",{uid:"p-1",txid:"w-1",amount:"5.00",currency:"USD",time:"2026-12-03T12:00:00Z",status:"pending"},defaultPostbackMappings.withdrawal);
    assert.equal(e.type,"saque_solicitado"); assert.throws(()=>makePostbackEvent("deposit",{uid:"p-1",amount:"5",currency:"USD",time:"2026-12-03T12:00:00Z"},defaultPostbackMappings.deposit));
  });
});

describe("database identifier allowlist",()=>{
  test("quotes only simple identifiers for each supported database",()=>{
    assert.equal(quoteIdentifier("event_log","postgres"),'"event_log"'); assert.equal(quoteIdentifier("event_log","mysql"),"`event_log`"); assert.equal(quoteIdentifier("event_log","sqlserver"),"[event_log]");
    assert.throws(()=>safeIdentifier('event_log; DROP TABLE players'));
  });
});

test("mapeia coluna de origem para campo CRM e preserva cursor",()=>{
  const mapped=mapDatabaseRow("deposit",{player_ext:"p-9",tx_ref:"tx-9",total:"14.25",ccy:"EUR",created_at:new Date("2026-12-02T03:04:05Z")},{player_id:"player_ext",transaction_id:"tx_ref",amount:"total",currency:"ccy",occurred_at:"created_at"},"created_at");
  assert.equal(mapped.event.player_id,"p-9");assert.equal(mapped.event.transaction_id,"tx-9");assert.equal(mapped.event.amount,"14.25");assert.equal(mapped.event.currency,"EUR");assert.equal(mapped.event.occurred_at,"2026-12-02T03:04:05.000Z");assert.ok(mapped.cursor instanceof Date);
});
