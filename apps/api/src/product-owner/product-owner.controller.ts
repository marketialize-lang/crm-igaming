import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { AuthedRequest } from "../auth/permissions.js";
import { CurrentUser } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { ProductOwnerService, productOwnerSaleSchema, transitionSchema } from "./product-owner.service.js";
import { TrialService } from "../license/trial.service.js";
import { LOCALES } from "@crm/shared";

const ownerTrialInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  company: z.string().trim().min(2).max(120),
  country: z.string().trim().transform((v) => v.toUpperCase())
    .refine((v) => v === "OTHER" || /^[A-Z]{2}$/.test(v))
    .transform((v) => v === "OTHER" ? null : v),
  locale: z.enum(LOCALES),
  trialDays: z.number().int().min(1).max(60),
  starter: z.enum(["sample", "connect"]),
});
const ownerTrialExtensionSchema = z.object({ days: z.number().int().min(1).max(60) });

/** Central do proprietário do produto. Cada rota repete a autorização no serviço e falha fechada. */
@Controller("product-owner")
export class ProductOwnerController {
  constructor(private readonly service: ProductOwnerService, private readonly trials: TrialService) {}

  @Get("access")
  access(@CurrentUser() user: AuthedRequest["user"]) {
    return this.service.access(user);
  }

  @Get("overview")
  overview(@CurrentUser() user: AuthedRequest["user"], @Query() query: unknown) {
    return this.service.overview(user, query);
  }

  @Post("sales")
  createSale(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.service.createSale(req.user, parseBody(productOwnerSaleSchema, body), req.ip);
  }

  @Patch("sales/:id")
  @HttpCode(200)
  transition(@Req() req: AuthedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.service.transition(req.user, id, parseBody(transitionSchema, body), req.ip);
  }

  @Get("trials")
  ownerTrials(@CurrentUser() user: AuthedRequest["user"]) {
    return this.trials.ownerInvites(user);
  }

  @Post("trials")
  createTrial(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.trials.createOwnerInvite(req.user, parseBody(ownerTrialInviteSchema, body), req.ip);
  }

  @Post("trials/:id/resend")
  resendTrial(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.trials.resendOwnerInvite(req.user, id, req.ip);
  }

  @Post("trials/:tenantId/extend")
  extendTrial(@Req() req: AuthedRequest, @Param("tenantId") tenantId: string, @Body() body: unknown) {
    return this.trials.extendOwnerTrial(req.user, tenantId, parseBody(ownerTrialExtensionSchema, body).days, req.ip);
  }
}
