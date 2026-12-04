import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { IntegrationTemplatesService } from "./integration-templates.service.js";

const templateSchema = z.object({ platform:z.string().trim().min(1).max(120), method:z.enum(["webhook","postback","database","spreadsheet"]), currencies:z.array(z.string().trim().min(3).max(10)).max(20).default([]), mappings:z.record(z.string(),z.unknown()).default({}), parameterNames:z.record(z.string(),z.string().max(120)).default({}) }).strict();
const templateImportSchema = templateSchema.extend({ version: z.literal(2).optional() }).strict();
@Controller("brands/:brandId/integration-templates")
export class IntegrationTemplatesController {
  constructor(private readonly svc:IntegrationTemplatesService) {}
  @Get() @RequirePermission("settings.manage") list(@CurrentUser() u:SessionUser,@Param("brandId") b:string){return this.svc.list(u,b);}
  @Post() @RequirePermission("settings.manage") save(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){return this.svc.save(r.user,b,parseBody(templateSchema,body),r.ip);}
  @Post("import") @RequirePermission("settings.manage") import(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){return this.svc.save(r.user,b,parseBody(templateImportSchema,body),r.ip);}
  @Get(":templateId/export") @RequirePermission("settings.manage") export(@CurrentUser() u:SessionUser,@Param("brandId") b:string,@Param("templateId") id:string){return this.svc.export(u,b,id);}
  @Delete(":templateId") @RequirePermission("settings.manage") remove(@Req() r:AuthedRequest,@Param("brandId") b:string,@Param("templateId") id:string){return this.svc.remove(r.user,b,id,r.ip);}
}
