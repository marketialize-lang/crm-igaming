import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { ApiKeyCreated, ApiKeySummary, Paginated, SessionUser } from "@crm/shared";
import { IntegrationsService, type EventLogItem } from "./integrations.service.js";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { mappingRulesSchema } from "../ingest/mapping.js";

const ipSchema = z.string().regex(/^[0-9a-fA-F:.]+(\/\d{1,3})?$/, "IP invalido");
const createKeySchema = z.object({ name: z.string().min(1).max(80), allowedIps: z.array(ipSchema).max(50).optional() });
const mappingSchema = z.object({ rules: mappingRulesSchema });
const testSchema = z.object({ sample: z.unknown(), rules: mappingRulesSchema.optional() });

@Controller("brands/:brandId")
export class IntegrationsController {
  constructor(private readonly svc: IntegrationsService) {}

  @Get("api-keys")
  @RequirePermission("apikeys.manage")
  list(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string): Promise<ApiKeySummary[]> {
    return this.svc.listKeys(user, brandId);
  }

  @Post("api-keys")
  @RequirePermission("apikeys.manage")
  create(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown): Promise<ApiKeyCreated> {
    const b = parseBody(createKeySchema, body);
    return this.svc.createKey(req.user, brandId, b.name, b.allowedIps ?? [], req.ip);
  }

  @Delete("api-keys/:keyId")
  @RequirePermission("apikeys.manage")
  revoke(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("keyId") keyId: string): Promise<ApiKeySummary> {
    return this.svc.revokeKey(req.user, brandId, keyId, req.ip);
  }

  @Get("field-mapping")
  @RequirePermission("settings.manage")
  getMapping(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) {
    return this.svc.getMapping(user, brandId);
  }

  @Put("field-mapping")
  @RequirePermission("settings.manage")
  putMapping(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.svc.putMapping(user, brandId, parseBody(mappingSchema, body).rules);
  }

  @Post("connection-test")
  @RequirePermission("settings.manage")
  test(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string, @Body() body: unknown) {
    const b = parseBody(testSchema, body);
    return this.svc.connectionTest(user, brandId, b.sample, b.rules);
  }

  @Post("integration-validation")
  @HttpCode(200)
  @RequirePermission("settings.manage")
  validateIntegration(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) {
    return this.svc.validateIntegration(user, brandId);
  }

  @Get("events")
  @RequirePermission("settings.manage")
  events(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string, @Query() q: Record<string, string>): Promise<Paginated<EventLogItem>> {
    return this.svc.events(user, brandId, { status: q.status, type: q.type, cursor: q.cursor, limit: q.limit ? Number(q.limit) : undefined });
  }

  @Get("events/:eventId/payload")
  @RequirePermission("settings.manage", "players.read_full_phone")
  payload(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("eventId") eventId: string) {
    return this.svc.eventPayload(req.user, brandId, eventId, req.ip);
  }

  @Post("events/:eventId/reprocess")
  @RequirePermission("settings.manage")
  reprocess(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string, @Param("eventId") eventId: string) {
    return this.svc.reprocess(user, brandId, eventId);
  }
}
