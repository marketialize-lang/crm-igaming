import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { HouseSetupService } from "./house-setup.service.js";

const cloneSchema = z.object({ name:z.string().trim().min(1).max(80), currency:z.string().regex(/^[A-Z0-9]{3,10}$/), country:z.string().length(2).toUpperCase(), domain:z.string().trim().max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i).optional() });
const inviteSchema = z.object({ locale:z.enum(["pt-BR","en","zh-CN","es"]).default("zh-CN") });
const testSchema = z.object({ sample:z.unknown() });
const accountSchema = z.object({ brandId:z.string().uuid(), name:z.string().trim().min(1).max(100), provider:z.string().trim().min(1).max(100), currency:z.string().regex(/^[A-Z0-9]{3,10}$/), settlementDays:z.number().int().min(0).max(365).default(0), methods:z.record(z.string(),z.number().min(0).max(100)).default({}) });
const linkSchema = z.object({ brandId:z.string().uuid() });

@Controller()
export class HouseSetupController {
  constructor(private readonly setup:HouseSetupService) {}

  @Post("brands/:brandId/clone-template") @RequirePermission("brands.manage")
  clone(@CurrentUser() u:SessionUser,@Param("brandId") id:string,@Body() body:unknown) { return this.setup.cloneTemplate(u,id,parseBody(cloneSchema,body)); }

  @Post("brands/:brandId/platform-invites") @RequirePermission("apikeys.manage")
  invite(@Req() req:AuthedRequest,@Param("brandId") id:string,@Body() body:unknown) { return this.setup.createInvite(req.user,id,parseBody(inviteSchema,body).locale,req.ip); }

  @Get("brands/:brandId/platform-invites/latest") @RequirePermission("settings.manage")
  inviteStatus(@CurrentUser() u:SessionUser,@Param("brandId") id:string) { return this.setup.inviteStatus(u,id); }

  @Public() @Get("public/platform-setup/:token")
  readInvite(@Param("token") token:string) { return this.setup.publicInvite(token); }

  @Public() @Post("public/platform-setup/:token/test")
  testInvite(@Param("token") token:string,@Body() body:unknown) { return this.setup.testInvite(token,parseBody(testSchema,body).sample); }

  @Get("brands/:brandId/payment-accounts") @RequirePermission("profit.read")
  accounts(@CurrentUser() u:SessionUser,@Param("brandId") id:string) { return this.setup.paymentAccounts(u,id); }

  @Post("payment-accounts") @RequirePermission("settings.manage")
  createAccount(@CurrentUser() u:SessionUser,@Body() body:unknown) { return this.setup.createPaymentAccount(u,parseBody(accountSchema,body)); }

  @Post("payment-accounts/:accountId/brands") @RequirePermission("settings.manage")
  linkAccount(@CurrentUser() u:SessionUser,@Param("accountId") id:string,@Body() body:unknown) { return this.setup.linkPaymentAccount(u,id,parseBody(linkSchema,body).brandId); }
}
