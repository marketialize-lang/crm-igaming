import { Body, Controller, Delete, Get, Param, Post, Req } from "@nestjs/common";
import type { SessionUser } from "@crm/shared";
import { z } from "zod";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { parseBody } from "../common/http.js";
import { AI_LANGS } from "../ai/ai.service.js";
import { SPREADSHEET_REPORTS, spreadsheetMappingSchema } from "./spreadsheet.js";
import { SpreadsheetsService, spreadsheetScheduleSchema } from "./spreadsheets.service.js";

const report = z.enum(SPREADSHEET_REPORTS);
const upload = z.object({
  reportType: report,
  filename: z.string().trim().min(1).max(255).regex(/\.(csv|xlsx)$/i),
  contentBase64: z.string().min(1).max(6_700_000),
});
const suggest = upload.extend({ language: z.enum(AI_LANGS).default("pt-BR"), agentId: z.string().uuid().optional() });
const save = z.object({ reportType: report, rules: spreadsheetMappingSchema, sourceHeaders: z.array(z.string().min(1).max(200)).max(100) });
const importSchema = upload.extend({ rules: spreadsheetMappingSchema.optional(), confirm: z.literal(true) });

@Controller("brands/:brandId/spreadsheets")
export class SpreadsheetsController {
  constructor(private readonly sheets: SpreadsheetsService) {}

  @Get("mappings")
  @RequirePermission("settings.manage")
  mappings(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) {
    return this.sheets.mappings(user, brandId);
  }

  @Post("suggest")
  @RequirePermission("settings.manage")
  suggest(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sheets.suggest(req.user, brandId, parseBody(suggest, body), req.ip);
  }

  @Post("mapping")
  @RequirePermission("settings.manage")
  saveMapping(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sheets.saveMapping(req.user, brandId, parseBody(save, body), req.ip);
  }

  @Post("import")
  @RequirePermission("settings.manage")
  import(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sheets.import(req.user, brandId, parseBody(importSchema, body), req.ip);
  }

  @Get("schedules")
  @RequirePermission("settings.manage")
  schedules(@CurrentUser() user: SessionUser, @Param("brandId") brandId: string) {
    return this.sheets.schedules(user, brandId);
  }

  @Post("schedule")
  @RequirePermission("settings.manage")
  createSchedule(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Body() body: unknown) {
    return this.sheets.createSchedule(req.user, brandId, parseBody(spreadsheetScheduleSchema, body), req.ip);
  }

  @Delete("schedules/:scheduleId")
  @RequirePermission("settings.manage")
  removeSchedule(@Req() req: AuthedRequest, @Param("brandId") brandId: string, @Param("scheduleId") scheduleId: string) {
    return this.sheets.removeSchedule(req.user, brandId, scheduleId, req.ip);
  }
}
