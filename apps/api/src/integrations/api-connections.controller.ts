import { Body, Controller, Delete, Get, Param, Post, Put, Req } from "@nestjs/common";
import { z } from "zod";
import { RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { connectionSchema } from "./api-profile.js";
import { ApiConnectionsService } from "./api-connections.service.js";
const idSchema=z.string().uuid();
@Controller("brands/:brandId/api-connections")
@RequirePermission("settings.manage")
export class ApiConnectionsController {
 constructor(private readonly svc:ApiConnectionsService){}
 @Post("profile") profile(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){return this.svc.importProfile(r.user,parseBody(idSchema,b),body); }
 @Post("period") period(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){
  const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().startsWith(s));
  const schema=z.object({preset:z.enum(["now","today","week","month","last30","custom"]),from:day.optional(),to:day.optional()}).strict().refine(v=>v.preset!=="custom"||!!v.from&&!!v.to&&v.to>=v.from);
  return this.svc.period(r.user,parseBody(idSchema,b),parseBody(schema,body));
 }
 @Post("preview") preview(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){return this.svc.preview(r.user,parseBody(idSchema,b),parseBody(connectionSchema,body));}
 @Post() create(@Req() r:AuthedRequest,@Param("brandId") b:string,@Body() body:unknown){return this.svc.create(r.user,parseBody(idSchema,b),parseBody(connectionSchema,body),r.ip);}
 @Get() list(@Req() r:AuthedRequest,@Param("brandId") b:string){return this.svc.list(r.user,parseBody(idSchema,b));}
 @Get(":id/profile") export(@Req() r:AuthedRequest,@Param("brandId") b:string,@Param("id") id:string){return this.svc.export(r.user,parseBody(idSchema,b),parseBody(idSchema,id));}
 @Post(":id/run") run(@Req() r:AuthedRequest,@Param("brandId") b:string,@Param("id") id:string){return this.svc.run(r.user,parseBody(idSchema,b),parseBody(idSchema,id));}
 @Put(":id") toggle(@Req() r:AuthedRequest,@Param("brandId") b:string,@Param("id") id:string,@Body() body:unknown){return this.svc.toggle(r.user,parseBody(idSchema,b),parseBody(idSchema,id),parseBody(z.object({active:z.boolean()}).strict(),body).active,r.ip);}
 @Delete(":id") remove(@Req() r:AuthedRequest,@Param("brandId") b:string,@Param("id") id:string){return this.svc.remove(r.user,parseBody(idSchema,b),parseBody(idSchema,id));}
}
