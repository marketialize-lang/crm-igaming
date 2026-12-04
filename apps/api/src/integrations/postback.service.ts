import { Injectable } from "@nestjs/common";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { verifySignature } from "@crm/shared";
import type { SessionUser } from "@crm/shared";
import { DbService, arr, one } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { ApiException, badRequest, notFound } from "../common/http.js";
import { ExternalEventKeysService, type ExternalEntityType } from "./external-event-keys.service.js";
import { validateEvent } from "../ingest/ingest.service.js";
import { config } from "../config.js";

export const POSTBACK_EVENTS=["registration","deposit","withdrawal","bet","bonus"] as const;
export type PostbackEvent=typeof POSTBACK_EVENTS[number];
export const POSTBACK_FIELDS=["player_id","occurred_at","transaction_id","amount","currency","status","method","gateway","bet_id","stake","payout","category","game_id","provider","bonus_grant_id","bonus_id","bonus_type","phone","name","country","ref_id"] as const;
export type PostbackMap=Record<string,string>;
export const defaultPostbackMappings:Record<PostbackEvent,PostbackMap>={
  registration:{player_id:"uid",occurred_at:"time",phone:"phone",name:"name",country:"country",ref_id:"ref"},
  deposit:{player_id:"uid",transaction_id:"txid",amount:"amount",currency:"currency",occurred_at:"time",status:"status",method:"method",gateway:"gateway"},
  withdrawal:{player_id:"uid",transaction_id:"txid",amount:"amount",currency:"currency",occurred_at:"time",status:"status",method:"method"},
  bet:{player_id:"uid",bet_id:"bet_id",stake:"stake",payout:"payout",currency:"currency",occurred_at:"time",category:"category",game_id:"game_id",provider:"provider"},
  bonus:{player_id:"uid",bonus_grant_id:"bonus_id",amount:"amount",currency:"currency",occurred_at:"time",status:"status",bonus_id:"offer_id",bonus_type:"bonus_type"},
};
const tokenHash=(token:string)=>createHash("sha256").update(token).digest();
const ipOf=(ip?:string)=>String(ip??"").replace(/^::ffff:/,"");
const timeOf=(v:string|undefined)=>{
  if(!v)return new Date().toISOString();
  if(/^\d{10,13}$/.test(v)){const n=Number(v);return new Date(v.length===10?n*1000:n).toISOString();}
  const d=new Date(v); if(Number.isNaN(d.getTime()))throw badRequest("data/hora do postback inválida"); return d.toISOString();
};
const value=(q:Record<string,string>,m:PostbackMap,k:string)=>q[m[k]??""];
const clean=(s:string)=>s.trim().slice(0,128);

export function makePostbackEvent(eventName:PostbackEvent,q:Record<string,string>,mapping:PostbackMap){
  const player=clean(value(q,mapping,"player_id")??""); if(!player)throw badRequest("postback sem identificador do jogador");
  const occurred_at=timeOf(value(q,mapping,"occurred_at"));
  let type:string;
  const status=(value(q,mapping,"status")??"").toLowerCase();
  if(eventName==="registration")type="cadastro";
  else if(eventName==="deposit")type=["pending","initiated","iniciado","pendente"].includes(status)?"deposito_iniciado":["failed","rejected","falhou","recusado"].includes(status)?"deposito_falhou":"deposito";
  else if(eventName==="withdrawal")type=["paid","approved","pago","aprovado"].includes(status)?"saque_pago":["rejected","recusado"].includes(status)?"saque_recusado":["cancelled","canceled","cancelado"].includes(status)?"saque_cancelado":"saque_solicitado";
  else if(eventName==="bet")type="aposta";
  else type=["fulfilled","cumprido"].includes(status)?"bonus_cumprido":["cancelled","cancelado"].includes(status)?"bonus_cancelado":"bonus_concedido";
  const out:Record<string,unknown>={event_id:randomUUID(),type,player_id:player,occurred_at};
  for(const k of POSTBACK_FIELDS){if(k==="occurred_at"||k==="player_id")continue;const raw=value(q,mapping,k);if(raw!==undefined&&raw!=="")out[k]=raw.trim();}
  if(eventName==="deposit"&&type==="deposito_falhou")out.reason=["failed","falhou"].includes(status)?"outro":(["rejected","recusado"].includes(status)?"recusado":"cancelado");
  if(eventName==="withdrawal"&&type==="saque_recusado")out.reason="recusado";
  const parsed=validateEvent(out);
  if(!parsed.ok)throw badRequest("postback não corresponde ao contrato de eventos v1",parsed.reason);
  return parsed.event;
}

@Injectable()
export class PostbackService{
  constructor(private readonly db:DbService,private readonly crypto:CryptoService,private readonly audit:AuditService,private readonly brands:BrandsService,private readonly external:ExternalEventKeysService){}

  private urls(token:string,mappings:Record<PostbackEvent,PostbackMap>){
    const fields:Record<PostbackEvent,string[]>={registration:["player_id","occurred_at","phone","name","country","ref_id"],deposit:["player_id","transaction_id","amount","currency","occurred_at","status","method","gateway"],withdrawal:["player_id","transaction_id","amount","currency","occurred_at","status","method"],bet:["player_id","bet_id","stake","payout","currency","occurred_at","category","game_id","provider"],bonus:["player_id","bonus_grant_id","amount","currency","occurred_at","status","bonus_id","bonus_type"]};
    const placeholders:Record<string,string>={player_id:"user_id",transaction_id:"transaction_id",amount:"amount",currency:"currency",occurred_at:"time",status:"status",method:"method",gateway:"gateway",bet_id:"bet_id",stake:"stake",payout:"payout",category:"category",game_id:"game_id",provider:"provider",bonus_grant_id:"bonus_id",bonus_id:"offer_id",bonus_type:"bonus_type",phone:"phone",name:"name",country:"country",ref_id:"ref"};
    return POSTBACK_EVENTS.map(event=>{const query=new URLSearchParams({event});for(const field of fields[event]){const key=mappings[event]?.[field]??defaultPostbackMappings[event][field];if(key)query.set(key,`{${placeholders[field]??field}}`);}const encoded=query.toString().replace(/%7B/gi,"{").replace(/%7D/gi,"}");return {event,url:`${config.publicBaseUrl.replace(/\/$/,"")}/api/v1/pb/${token}?${encoded}`};});
  }

  async get(user:SessionUser,brandId:string){if(!allowedBrand(user,brandId))throw notFound("casa");return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);const r=await one(tx,sql`select token_enc,signature_required,allowed_ips,mappings,updated_at from postback_configs where brand_id=${brandId}`);return r?{configured:true,urls:this.urls(this.crypto.decrypt(r.token_enc),r.mappings as Record<PostbackEvent,PostbackMap>),signatureRequired:r.signature_required,allowedIps:r.allowed_ips,mappings:r.mappings,updatedAt:r.updated_at}: {configured:false,urls:[],signatureRequired:false,allowedIps:[],mappings:defaultPostbackMappings};});}

  async save(user:SessionUser,brandId:string,input:{mappings:Record<PostbackEvent,PostbackMap>;allowedIps:string[];signatureRequired:boolean},ip?:string){if(!allowedBrand(user,brandId))throw notFound("casa");return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);let r=await one(tx,sql`select token_enc,secret_enc from postback_configs where brand_id=${brandId}`);const token=r?this.crypto.decrypt(r.token_enc):`${user.tenantId}.${randomBytes(32).toString("base64url")}`;let secret:string|undefined;let secretEnc=r?.secret_enc??null;if(input.signatureRequired&&!secretEnc){secret=randomBytes(32).toString("base64url");secretEnc=this.crypto.encrypt(secret);}const hash=tokenHash(token);await tx.execute(sql`insert into postback_configs (tenant_id,brand_id,token_hash,token_enc,secret_enc,signature_required,allowed_ips,mappings,created_by)
      values (${user.tenantId},${brandId},${hash},${this.crypto.encrypt(token)},${secretEnc},${input.signatureRequired},${arr(input.allowedIps)}::text[],${JSON.stringify(input.mappings)}::jsonb,${user.id})
      on conflict (brand_id) do update set secret_enc=excluded.secret_enc,signature_required=excluded.signature_required,allowed_ips=excluded.allowed_ips,mappings=excluded.mappings,updated_at=now()`);
      await this.audit.log(tx,user.tenantId,user,"postback.configured",{type:"brand",id:brandId},{events:Object.keys(input.mappings),signatureRequired:input.signatureRequired,allowedIps:input.allowedIps.length},ip);
      return {configured:true,urls:this.urls(token,input.mappings),signatureRequired:input.signatureRequired,allowedIps:input.allowedIps,mappings:input.mappings,...(secret?{signingSecret:secret}:{}),updatedAt:new Date().toISOString()};});}

  async receive(token:string,eventName:string,query:Record<string,string>,headers:Record<string,string|string[]|undefined>,ip?:string){
    const name=POSTBACK_EVENTS.find(x=>x===eventName);if(!name)throw badRequest("tipo de postback inválido");
    const tenantId=/^([0-9a-f-]{36})\.[A-Za-z0-9_-]{43}$/i.exec(token)?.[1];if(!tenantId)throw notFound("postback");
    if(Object.keys(query).length>64)throw badRequest("postback excedeu o limite de parâmetros");const cleanQuery:Record<string,string>={};for(const [key,v] of Object.entries(query)){if(typeof v!=="string"||key.length>64||v.length>500)throw badRequest("parâmetro do postback inválido");cleanQuery[key]=v;}
    const hash=tokenHash(token);const row=await this.db.withTenant(tenantId,tx=>one(tx,sql`select tenant_id,brand_id,secret_enc,signature_required,allowed_ips,mappings from postback_configs where token_hash=${hash}`));if(!row)throw notFound("postback");
    const sourceIp=ipOf(ip);if((row.allowed_ips as string[]).length&&!(row.allowed_ips as string[]).includes(sourceIp))throw new ApiException(403,"ip_not_allowed","IP de origem não permitido");
    if(row.signature_required){const header=(key:string)=>{const h=headers[key];return Array.isArray(h)?h[0]:h;};const canonical=Object.entries({event:eventName,...cleanQuery}).filter(([k])=>!(["signature","x-signature"].includes(k))).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");const result=verifySignature(this.crypto.decrypt(row.secret_enc),header("x-timestamp"),header("x-signature"),canonical);if(!result.ok)throw new ApiException(401,"invalid_signature","assinatura HMAC do postback inválida");}
    const mapping=(row.mappings as Record<string,PostbackMap>)[name]??defaultPostbackMappings[name];const event=makePostbackEvent(name,cleanQuery,mapping);const externalId=String(event.transaction_id??event.bet_id??event.bonus_grant_id??event.player_id);const entityType:ExternalEntityType=event.transaction_id?"transaction":event.bet_id?"bet":event.bonus_grant_id?"bonus":"player";
    const eventTypes=entityType==="transaction"?["deposito","deposito_iniciado","deposito_falhou","saque_solicitado","saque_pago","saque_recusado","saque_cancelado"]:[String(event.type)];
    const [outcome]=await this.external.ingestCandidates(row.tenant_id,row.brand_id,"postback",[{event,externalId,entityType,externalField:entityType==="transaction"?"transaction_id":entityType==="bet"?"bet_id":entityType==="bonus"?"bonus_grant_id":"player_id",eventTypes}]);
    return {received:true,eventId:outcome!.eventId,status:outcome!.status,...(outcome!.reason?{reason:outcome!.reason}:{})};
  }
}
