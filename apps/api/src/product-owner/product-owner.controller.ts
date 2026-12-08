import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from "@nestjs/common";
import type { AuthedRequest } from "../auth/permissions.js";
import { CurrentUser } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { ProductOwnerService, productOwnerSaleSchema, transitionSchema } from "./product-owner.service.js";

/** Central do proprietário do produto. Cada rota repete a autorização no serviço e falha fechada. */
@Controller("product-owner")
export class ProductOwnerController {
  constructor(private readonly service: ProductOwnerService) {}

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
}
