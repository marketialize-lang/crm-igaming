import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { notFound } from "../common/http.js";

@Injectable()
export class IntegrationTemplatesService {
 constructor(private readonly db:DbService,private readonly brands:BrandsService,private readonly audit:AuditService){}
 async list(user:SessionUser,brandId:string){return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);return {templates:await rows(tx,sql`select id,platform,method,currencies,mappings,parameter_names as "parameterNames",updated_at as "updatedAt" from integration_templates where brand_id=${brandId} order by platform,method`)};});}
 async save(user:SessionUser,brandId:string,b:{platform:string;method:string;currencies:string[];mappings:Record<string,unknown>;parameterNames:Record<string,string>},ip?:string){return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);const r=await one(tx,sql`insert into integration_templates(tenant_id,brand_id,platform,method,currencies,mappings,parameter_names,created_by) values(${user.tenantId},${brandId},${b.platform},${b.method},${JSON.stringify(b.currencies)}::jsonb,${JSON.stringify(b.mappings)}::jsonb,${JSON.stringify(b.parameterNames)}::jsonb,${user.id}) on conflict(tenant_id,brand_id,platform,method) do update set currencies=excluded.currencies,mappings=excluded.mappings,parameter_names=excluded.parameter_names,updated_at=now() returning id,platform,method,currencies,mappings,parameter_names as "parameterNames",updated_at as "updatedAt"`);await this.audit.log(tx,user.tenantId,user,"integration_template.saved",{type:"brand",id:brandId},{platform:b.platform,method:b.method},ip);return r;});}
 async export(user:SessionUser,brandId:string,id:string){return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);const r=await one(tx,sql`select platform,method,currencies,mappings,parameter_names as "parameterNames",2 as version from integration_templates where id=${id} and brand_id=${brandId}`);if(!r)throw notFound("modelo");return r;});}
 async remove(user:SessionUser,brandId:string,id:string,ip?:string){return this.db.withTenant(user.tenantId,async tx=>{await this.brands.getBrand(tx,brandId,user);const r=await one(tx,sql`delete from integration_templates where id=${id} and brand_id=${brandId} returning id`);if(!r)throw notFound("modelo");await this.audit.log(tx,user.tenantId,user,"integration_template.deleted",{type:"brand",id:brandId},{templateId:id},ip);return {deleted:true};});}
}
