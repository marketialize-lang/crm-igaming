import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import type { SessionUser } from "@crm/shared";
import { z } from "zod";
import { CurrentUser, Public, RequirePermission } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { POSTBACK_EVENTS, POSTBACK_FIELDS, PostbackService, defaultPostbackMappings, type PostbackMap } from "./postback.service.js";

const param=z.string().trim().min(1).max(64).regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/);
const mapping=z.record(z.enum(POSTBACK_FIELDS),param).optional();
const saveSchema=z.object({
  mappings:z.object({registration:mapping,deposit:mapping,withdrawal:mapping,bet:mapping,bonus:mapping}).strict().default({}),
  allowedIps:z.array(z.string().max(45).regex(/^[0-9a-fA-F:.]+$/)).max(50).default([]),
  signatureRequired:z.boolean().default(false),
}).strict();

@Controller()
export class PostbackController{
  constructor(private readonly svc:PostbackService){}
  @Get("brands/:brandId/postback") @RequirePermission("settings.manage")
  get(@CurrentUser() user:SessionUser,@Param("brandId") brandId:string){return this.svc.get(user,brandId);}
  @Post("brands/:brandId/postback") @HttpCode(200) @RequirePermission("settings.manage")
  save(@CurrentUser() user:SessionUser,@Param("brandId") brandId:string,@Body() body:unknown){const b=parseBody(saveSchema,body);const mappings=Object.fromEntries(POSTBACK_EVENTS.map(k=>[k,{...defaultPostbackMappings[k],...(b.mappings[k]??{})}])) as Record<(typeof POSTBACK_EVENTS)[number],PostbackMap>;return this.svc.save(user,brandId,{mappings,allowedIps:b.allowedIps,signatureRequired:b.signatureRequired});}
  @Public() @Get("pb/:token")
  receive(@Param("token") token:string,@Query() query:Record<string,string>,@Req() req:Request){const {event,...fields}=query;return this.svc.receive(token,event,fields,req.headers,req.ip);}
}
