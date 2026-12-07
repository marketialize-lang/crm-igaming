import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { z } from "zod";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { POSTBACK_FIELDS } from "./postback.service.js";
import { DATABASE_DRIVERS, DATABASE_EVENT_TYPES, DatabaseIntegrationsService, safeIdentifier } from "./database-integrations.service.js";

const host=z.string().trim().min(1).max(253).refine(v=>!/[\s/:@?#]/.test(v),"informe apenas host ou endereço IP");
const fields=z.record(z.enum(POSTBACK_FIELDS),z.string().trim().min(1).max(128).refine(v=>{try{safeIdentifier(v);return true;}catch{return false;}},"nome de coluna inválido"));
export const databaseIntegrationSchema=z.object({driver:z.enum(DATABASE_DRIVERS),host,port:z.number().int().min(1).max(65535),database_name:z.string().trim().min(1).max(128),schema_name:z.string().trim().min(1).max(128).default("public"),table_name:z.string().trim().min(1).max(128),user_name:z.string().trim().min(1).max(128),password:z.string().min(1).max(1024),tls:z.boolean().default(true),event_type:z.enum(DATABASE_EVENT_TYPES),field_map:fields,cursor_field:z.string().trim().min(1).max(128),interval_seconds:z.number().int().min(60).max(86400).default(60)}).strict();
const activeSchema=z.object({active:z.boolean()}).strict();

@Controller()
export class DatabaseIntegrationsController{
  constructor(private readonly svc:DatabaseIntegrationsService){}
  @Get("brands/:brandId/database-integrations") @RequirePermission("settings.manage")
  list(@CurrentUser() u:SessionUser,@Param("brandId") id:string){return this.svc.list(u,id);}
  @Post("brands/:brandId/database-integrations") @HttpCode(201) @RequirePermission("settings.manage")
  create(@Req() req:AuthedRequest,@Param("brandId") brandId:string,@Body() body:unknown){return this.svc.save(req.user,brandId,parseBody(databaseIntegrationSchema,body),req.ip);}
  @Post("brands/:brandId/database-integrations/:id/test") @RequirePermission("settings.manage")
  test(@CurrentUser() u:SessionUser,@Param("brandId") brandId:string,@Param("id") id:string){return this.svc.test(u,brandId,id);}
  @Get("brands/:brandId/database-integrations/:id/preview") @RequirePermission("settings.manage")
  preview(@CurrentUser() u:SessionUser,@Param("brandId") brandId:string,@Param("id") id:string){return this.svc.preview(u,brandId,id);}
  @Post("brands/:brandId/database-integrations/:id/active") @HttpCode(200) @RequirePermission("settings.manage")
  active(@Req() req:AuthedRequest,@Param("brandId") brandId:string,@Param("id") id:string,@Body() body:unknown){return this.svc.activate(req.user,brandId,id,parseBody(activeSchema,body).active,req.ip);}
  @Delete("brands/:brandId/database-integrations/:id") @RequirePermission("settings.manage")
  remove(@Req() req:AuthedRequest,@Param("brandId") brandId:string,@Param("id") id:string){return this.svc.remove(req.user,brandId,id,req.ip);}
}
