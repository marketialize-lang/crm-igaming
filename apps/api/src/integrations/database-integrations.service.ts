import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Client as PgClient } from "pg";
import mysql from "mysql2/promise";
import sqlServer from "mssql";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows, type Row } from "../db/db.service.js";
import { CryptoService } from "../common/crypto.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { allowedBrand } from "../auth/permissions.js";
import { badRequest, notFound } from "../common/http.js";
import { ExternalEventKeysService, type ExternalEventCandidate, type ExternalEntityType } from "./external-event-keys.service.js";
import { POSTBACK_EVENTS, POSTBACK_FIELDS, type PostbackEvent, type PostbackMap, makePostbackEvent } from "./postback.service.js";
import { validateEvent } from "../ingest/ingest.service.js";

export const DATABASE_DRIVERS=["postgres","mysql","sqlserver"] as const;
export type DatabaseDriver=typeof DATABASE_DRIVERS[number];
export const DATABASE_EVENT_TYPES=POSTBACK_EVENTS;
const IDENT=/^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export function safeIdentifier(name:string){if(!IDENT.test(name))throw badRequest("nome de tabela/coluna inválido");return name;}
export function quoteIdentifier(name:string,driver:DatabaseDriver){const n=safeIdentifier(name);return driver==="mysql"?"`"+n+"`":driver==="sqlserver"?"["+n+"]":'"'+n+'"';}
export function mapDatabaseRow(eventType:PostbackEvent,row:Row,fieldMap:PostbackMap,cursorField:string){
  const query:Record<string,string>={};
  for(const [target,source] of Object.entries(fieldMap)){const value=row[source];if(value!==undefined&&value!==null)query[target]=value instanceof Date?value.toISOString():String(value);}
  const mapping=Object.fromEntries(Object.keys(fieldMap).map((field)=>[field,field])) as PostbackMap;
  return {event:makePostbackEvent(eventType,query,mapping),cursor:row[cursorField]};
}
const fields=new Set<string>(POSTBACK_FIELDS);

interface DbConn {driver:DatabaseDriver;host:string;port:number;database_name:string;schema_name:string;table_name:string;user_name:string;password_enc:string;event_type:PostbackEvent;field_map:PostbackMap;cursor_field:string;cursor_value:string|null;interval_seconds:number;tls:boolean;id:string;tenant_id:string;brand_id:string;}
type DatabaseInput=Omit<DbConn,"id"|"tenant_id"|"brand_id"|"password_enc"|"cursor_value"> & {password?:string;id?:string};

@Injectable()
export class DatabaseIntegrationsService implements OnModuleInit,OnModuleDestroy{
  private timer?:NodeJS.Timeout;
  constructor(private readonly db:DbService,private readonly crypto:CryptoService,private readonly audit:AuditService,private readonly brands:BrandsService,private readonly external:ExternalEventKeysService){}
  onModuleInit(){this.timer=setInterval(()=>void this.runDue().catch(()=>undefined),60_000);this.timer.unref();}
  onModuleDestroy(){if(this.timer)clearInterval(this.timer);}

  private aad(c:Pick<DbConn,"tenant_id"|"id">){return `tenant:${c.tenant_id}:database-integration:${c.id}`;}
  private password(c:DbConn){return this.crypto.decrypt(c.password_enc,this.aad(c));}

  async list(user:SessionUser,brandId:string){if(!allowedBrand(user,brandId))throw notFound("casa");return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);return rows(tx,sql`select id,driver,host,port,database_name,schema_name,table_name,user_name,event_type,field_map,cursor_field,cursor_value,interval_seconds,active,next_run_at,last_run_at,last_status,last_error from database_integrations where brand_id=${brandId} order by created_at desc`);});}

  async save(user:SessionUser,brandId:string,input:DatabaseInput,ip?:string){if(!allowedBrand(user,brandId))throw notFound("casa");const required:Record<PostbackEvent,string[]>={registration:["player_id"],deposit:["player_id","transaction_id","amount","currency"],withdrawal:["player_id","transaction_id","amount","currency"],bet:["player_id","bet_id","stake","currency","category"],bonus:["player_id","bonus_grant_id","amount","currency"]};for(const field of required[input.event_type])if(!input.field_map[field])throw badRequest(`mapeamento exige o campo ${field}`);for(const name of [input.schema_name,input.table_name,input.cursor_field,...Object.values(input.field_map??{})])safeIdentifier(String(name));if(Object.keys(input.field_map??{}).some(k=>!fields.has(k)))throw badRequest("mapeamento contém campos do CRM não permitidos");if(!input.password||input.password.length>1024)throw badRequest("senha do banco obrigatória (máximo 1024 caracteres)");
    const schemaName=input.driver==="mysql"?input.database_name:input.driver==="sqlserver"&&input.schema_name==="public"?"dbo":input.schema_name;
    return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);const id=randomUUID();const config={...input,schema_name:schemaName,id,tenant_id:user.tenantId,brand_id:brandId};const password_enc=this.crypto.encrypt(input.password!,this.aad(config));const r=await one(tx,sql`insert into database_integrations (id,tenant_id,brand_id,driver,host,port,database_name,schema_name,table_name,user_name,password_enc,tls,event_type,field_map,cursor_field,interval_seconds,active,created_by)
      values (${id},${user.tenantId},${brandId},${input.driver},${input.host},${input.port},${input.database_name},${schemaName},${input.table_name},${input.user_name},${password_enc},${input.tls},${input.event_type},${JSON.stringify(input.field_map)}::jsonb,${input.cursor_field},${input.interval_seconds},false,${user.id}) returning id`);
      await this.audit.log(tx,user.tenantId,user,"database.integration_saved",{type:"database_integration",id:r!.id},{brandId,driver:input.driver,table:input.table_name,eventType:input.event_type},ip);return {id:r!.id,active:false};});}

  private configFrom(r:Row):DbConn{return {...r,tls:r.tls!==false} as DbConn;}
  private async getConfig(user:SessionUser,brandId:string,id:string){return this.db.withTenant(user.tenantId,async tx=>{const c=await one(tx,sql`select * from database_integrations where id=${id} and brand_id=${brandId}`);if(!c||!allowedBrand(user,brandId))throw notFound("conector");return this.configFrom(c);});}

  private async readRows(c:DbConn,limit:number,cursor?:string|null):Promise<Row[]>{
    const columns=[...new Set([...Object.values(c.field_map),c.cursor_field])].map(name=>quoteIdentifier(String(name),c.driver));
    const table=c.driver==="mysql"?`${quoteIdentifier(c.schema_name,c.driver)}.${quoteIdentifier(c.table_name,c.driver)}`:c.driver==="sqlserver"?`${quoteIdentifier(c.schema_name,c.driver)}.${quoteIdentifier(c.table_name,c.driver)}`:`${quoteIdentifier(c.schema_name,c.driver)}.${quoteIdentifier(c.table_name,c.driver)}`;
    const order=quoteIdentifier(c.cursor_field,c.driver);const where=cursor?` WHERE ${order} > `:"";
    const pg=new PgClient({host:c.host,port:c.port,database:c.database_name,user:c.user_name,password:this.password(c),ssl:c.tls?{rejectUnauthorized:true}:false,connectionTimeoutMillis:5000,statement_timeout:5000});
    if(c.driver==="postgres"){
      await pg.connect();try{await pg.query("BEGIN READ ONLY");const res=await pg.query(`SELECT ${columns.join(",")} FROM ${table}${where?where+"$1":""} ORDER BY ${order} ASC LIMIT ${Math.min(limit,500)}`,cursor?[cursor]:[]);await pg.query("COMMIT");return res.rows as Row[];}catch(e){await pg.query("ROLLBACK").catch(()=>undefined);throw e;}finally{await pg.end();}
    }
    if(c.driver==="mysql"){
      const conn=await mysql.createConnection({host:c.host,port:c.port,database:c.database_name,user:c.user_name,password:this.password(c),ssl:c.tls?{rejectUnauthorized:true}:undefined,connectTimeout:5000});try{await conn.query("START TRANSACTION READ ONLY");const [result]=await conn.query(`SELECT ${columns.join(",")} FROM ${table}${where?where+"?":""} ORDER BY ${order} ASC LIMIT ${Math.min(limit,500)}`,cursor?[cursor]:[]);await conn.commit();return result as Row[];}catch(e){await conn.rollback().catch(()=>undefined);throw e;}finally{await conn.end();}
    }
    const pool=await new sqlServer.ConnectionPool({server:c.host,port:c.port,database:c.database_name,user:c.user_name,password:this.password(c),connectionTimeout:5000,requestTimeout:5000,options:{encrypt:c.tls,trustServerCertificate:false,readOnlyIntent:true}}).connect();
    try{const filter=cursor?` WHERE ${order} > @cursor`:"";const req=pool.request();if(cursor)req.input("cursor",cursor);const res=await req.query(`SELECT TOP (${Math.min(limit,500)}) ${columns.join(",")} FROM ${table}${filter} ORDER BY ${order} ASC`);return res.recordset as Row[];}finally{await pool.close();}
  }

  async test(user:SessionUser,brandId:string,id:string){const c=await this.getConfig(user,brandId,id);const rows=await this.readRows(c,1,null);return {ok:true,rows:rows.length,readOnlyQuery:true};}
  async preview(user:SessionUser,brandId:string,id:string){const c=await this.getConfig(user,brandId,id);const result=await this.readRows(c,20,null);return {rows:result.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v instanceof Date?v.toISOString():v]))),count:result.length,limit:20};}
  async activate(user:SessionUser,brandId:string,id:string,active:boolean,ip?:string){const c=await this.getConfig(user,brandId,id);if(active)await this.test(user,brandId,id);return this.db.withTenant(user.tenantId,async tx=>{await tx.execute(sql`update database_integrations set active=${active},next_run_at=${active?new Date().toISOString():null},updated_at=now() where id=${id} and brand_id=${brandId}`);await this.audit.log(tx,user.tenantId,user,"database.integration_toggled",{type:"database_integration",id},{brandId,active},ip);return {id,active};});}
  async remove(user:SessionUser,brandId:string,id:string,ip?:string){await this.getConfig(user,brandId,id);return this.db.withTenant(user.tenantId,async tx=>{await tx.execute(sql`delete from database_integrations where id=${id} and brand_id=${brandId}`);await this.audit.log(tx,user.tenantId,user,"database.integration_deleted",{type:"database_integration",id},{brandId},ip);return {id,deleted:true};});}

  private async runDue(){const due=await this.db.rawRows<{id:string;tenant_id:string;brand_id:string}>(sql`select * from claim_database_integrations()`);for(const claim of due){const c=await this.db.withTenant(claim.tenant_id,tx=>one(tx,sql`select * from database_integrations where id=${claim.id} and brand_id=${claim.brand_id}`));if(c)await this.poll(this.configFrom(c)).catch(()=>undefined);}}
  private async poll(c:DbConn){try{const records=await this.readRows(c,500,c.cursor_value);const candidates:ExternalEventCandidate[]=[];let cursor=c.cursor_value;let rejected=0;for(const row of records){const cursorValue=row[c.cursor_field];if(cursorValue!==undefined&&cursorValue!==null)cursor=cursorValue instanceof Date?cursorValue.toISOString():String(cursorValue);try{const mapped=mapDatabaseRow(c.event_type,row,c.field_map,c.cursor_field);const event=mapped.event;const validated=validateEvent(event);if(!validated.ok){rejected++;continue;}const externalId=String(event.transaction_id??event.bet_id??event.bonus_grant_id??event.player_id);const entityType:ExternalEntityType=event.transaction_id?"transaction":event.bet_id?"bet":event.bonus_grant_id?"bonus":"player";const externalField:ExternalEventCandidate["externalField"]=entityType==="transaction"?"transaction_id":entityType==="bet"?"bet_id":entityType==="bonus"?"bonus_grant_id":"player_id";const eventTypes=entityType==="transaction"?["deposito","deposito_iniciado","deposito_falhou","saque_solicitado","saque_pago","saque_recusado","saque_cancelado"]:[String(event.type)];candidates.push({event,externalId,entityType,externalField,eventTypes});}catch{rejected++;}}
      const outcomes=candidates.length?await this.external.ingestCandidates(c.tenant_id,c.brand_id,"database",candidates):[];await this.db.withTenant(c.tenant_id,tx=>tx.execute(sql`update database_integrations set cursor_value=${cursor},last_status=${rejected?"partial":"ok"},last_error=${rejected?`${rejected} linhas rejeitadas pelo contrato v1`:null},updated_at=now() where id=${c.id}`));void outcomes;
    }catch{await this.db.withTenant(c.tenant_id,tx=>tx.execute(sql`update database_integrations set last_status='error',last_error='Falha na consulta; confira conexão, mapeamento e permissão somente leitura',updated_at=now() where id=${c.id}`));}}
}
