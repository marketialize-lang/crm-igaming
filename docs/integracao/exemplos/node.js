import {createHmac,randomUUID} from "node:crypto";
const ts=Math.floor(Date.now()/1000),body={event_id:randomUUID(),type:"cadastro",occurred_at:new Date().toISOString(),player_id:"player-123"},raw=JSON.stringify(body);
const signature="sha256="+createHmac("sha256",process.env.CRM_SECRET).update(`${ts}.${raw}`).digest("hex");
const res=await fetch(`${process.env.CRM_URL}/api/v1/events`,{method:"POST",headers:{"content-type":"application/json","x-brand-key":process.env.CRM_PUBLIC_KEY,"x-timestamp":String(ts),"x-signature":signature},body:raw});if(!res.ok)throw new Error(`CRM returned ${res.status}`);console.log(await res.json());
