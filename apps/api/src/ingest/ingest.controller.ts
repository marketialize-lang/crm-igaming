import { Controller, HttpCode, Post, Req } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import type { IngestResponse } from "@crm/shared";
import { IngestService } from "./ingest.service.js";
import { Public } from "../auth/permissions.js";

/** Webhook de entrada (casa -> CRM). Autenticado por X-Brand-Key + HMAC, sem cookie. Limite proprio por chave. */
@Controller()
export class IngestController {
  constructor(private readonly ingest: IngestService) {}

  @Public()
  @SkipThrottle()
  @Post("events")
  @HttpCode(202)
  receive(@Req() req: RawBodyRequest<Request>): Promise<IngestResponse> {
    return this.ingest.ingest(req.headers, req.rawBody, req.ip);
  }
}
