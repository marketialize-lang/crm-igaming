import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res, Delete } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, RequirePermission, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, parseBody } from "../common/http.js";
import {
  FinanceService, PERIOD, accountSchema, budgetSchema, categorySchema, configSchema, costCenterSchema, entryPatchSchema, entrySchema, partySchema, recurrencePatchSchema, recurrenceSchema, settleSchema,
} from "./finance.service.js";
import { FinanceReportsService } from "./finance-reports.service.js";
import { FinanceAutoService } from "./finance-auto.service.js";
import { FinanceReconService, importSchema, matchSchema, providerImportSchema, providerMappingSchema, resolveProviderReconSchema } from "./finance-recon.service.js";
import { Public } from "../auth/permissions.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown) => (typeof v === "string" && v !== "" ? Number(v) : undefined);
const syncSchema = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
const reasonSchema = z.object({ reason: z.string().max(500).optional() });

/** Modulo FINANCEIRO (gestao gerencial; nao substitui contabilidade oficial). Ler: finance.read; alterar: finance.manage (dono/admin). Formatos: docs/FINANCEIRO.md. */
@Controller("finance")
export class FinanceController {
  constructor(private readonly fin: FinanceService, private readonly reports: FinanceReportsService, private readonly auto: FinanceAutoService, private readonly recon: FinanceReconService) {}

  @Get("config") @RequirePermission("finance.read") config(@CurrentUser() u: SessionUser) { return this.fin.getConfig(u); }
  @Put("config") @RequirePermission("finance.manage") setConfig(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.setConfig(r.user, parseBody(configSchema, b), r.ip); }
  @Get("lists") @RequirePermission("finance.read") lists(@CurrentUser() u: SessionUser) { return this.fin.lists(u); }

  @Post("categories") @RequirePermission("finance.manage") addCat(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.saveCategory(r.user, null, parseBody(categorySchema, b), r.ip); }
  @Put("categories/:id") @RequirePermission("finance.manage") putCat(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.saveCategory(r.user, id, parseBody(categorySchema, b), r.ip); }
  @Post("cost-centers") @RequirePermission("finance.manage") addCc(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.saveCostCenter(r.user, null, parseBody(costCenterSchema, b), r.ip); }
  @Put("cost-centers/:id") @RequirePermission("finance.manage") putCc(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.saveCostCenter(r.user, id, parseBody(costCenterSchema, b), r.ip); }
  @Post("accounts") @RequirePermission("finance.manage") addAcc(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.saveAccount(r.user, null, parseBody(accountSchema, b), r.ip); }
  @Put("accounts/:id") @RequirePermission("finance.manage") putAcc(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.saveAccount(r.user, id, parseBody(accountSchema, b), r.ip); }
  @Post("parties") @RequirePermission("finance.manage") addParty(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.saveParty(r.user, null, parseBody(partySchema, b), r.ip); }
  @Put("parties/:id") @RequirePermission("finance.manage") putParty(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.saveParty(r.user, id, parseBody(partySchema, b), r.ip); }

  @Get("entries") @RequirePermission("finance.read")
  entries(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) {
    return this.fin.listEntries(u, { direction: str(q.direction), status: str(q.status), from: str(q.from), to: str(q.to), dateField: str(q.dateField), categoryId: str(q.categoryId), costCenterId: str(q.costCenterId),
      brandId: str(q.brandId), accountId: str(q.accountId), partyId: str(q.partyId), source: str(q.source), q: str(q.q), limit: num(q.limit), offset: num(q.offset), cash: str(q.cash) });
  }
  @Post("entries") @RequirePermission("finance.manage") addEntry(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.createEntry(r.user, parseBody(entrySchema, b), r.ip); }
  @Put("entries/:id") @RequirePermission("finance.manage") putEntry(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.updateEntry(r.user, id, parseBody(entryPatchSchema, b), r.ip); }
  @Post("entries/:id/cancel") @HttpCode(200) @RequirePermission("finance.manage") cancel(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.cancelEntry(r.user, id, parseBody(reasonSchema, b ?? {}).reason, r.ip); }
  @Post("entries/:id/settle") @HttpCode(200) @RequirePermission("finance.manage") settle(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.settle(r.user, id, parseBody(settleSchema, b ?? {}), r.ip); }
  @Get("entries/:id/settlements") @RequirePermission("finance.read") settlements(@CurrentUser() u: SessionUser, @Param("id") id: string) { return this.fin.settlements(u, id); }
  @Delete("settlements/:id") @RequirePermission("finance.manage") unsettle(@Req() r: AuthedRequest, @Param("id") id: string) { return this.fin.unsettle(r.user, id, r.ip); }

  @Get("recurrences") @RequirePermission("finance.read") recurrences(@CurrentUser() u: SessionUser) { return this.fin.listRecurrences(u); }
  @Post("recurrences") @RequirePermission("finance.manage") addRec(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.createRecurrence(r.user, parseBody(recurrenceSchema, b), r.ip); }
  @Put("recurrences/:id") @RequirePermission("finance.manage") putRec(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.fin.patchRecurrence(r.user, id, parseBody(recurrencePatchSchema, b), r.ip); }

  @Get("periods") @RequirePermission("finance.read") periods(@CurrentUser() u: SessionUser) { return this.fin.periods(u); }
  @Post("periods/:period/close") @HttpCode(200) @RequirePermission("finance.manage") close(@Req() r: AuthedRequest, @Param("period") p: string) { return this.fin.closePeriod(r.user, p, r.ip); }
  @Post("periods/:period/reopen") @HttpCode(200) @RequirePermission("finance.manage") reopen(@Req() r: AuthedRequest, @Param("period") p: string, @Body() b: unknown) { return this.fin.reopenPeriod(r.user, p, parseBody(z.object({ reason: z.string().max(500) }), b).reason, r.ip); }

  @Get("budgets") @RequirePermission("finance.read") budgets(@CurrentUser() u: SessionUser, @Query("period") p?: string) { if (!p || !PERIOD.test(p)) throw badRequest("period=AAAA-MM"); return this.fin.budgets(u, p); }
  @Put("budgets") @RequirePermission("finance.manage") putBudgets(@Req() r: AuthedRequest, @Body() b: unknown) { return this.fin.putBudgets(r.user, parseBody(budgetSchema, b), r.ip); }

  @Get("summary") @RequirePermission("finance.read") summary(@CurrentUser() u: SessionUser) { return this.reports.summary(u); }
  @Get("alerts") @RequirePermission("finance.read") alerts(@CurrentUser() u: SessionUser) { return this.fin.alerts(u); }
  @Get("balances") @RequirePermission("finance.read") balances(@CurrentUser() u: SessionUser, @Query("asOf") asOf?: string) { return this.reports.accountBalances(u, asOf); }
  @Get("cashflow") @RequirePermission("finance.read") cashflow(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.reports.cashflow(u, { from: str(q.from), to: str(q.to), group: str(q.group), accountId: str(q.accountId), brandId: str(q.brandId) }); }
  @Get("dre") @RequirePermission("finance.read") dre(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.reports.dre(u, { from: str(q.from), to: str(q.to), brandId: str(q.brandId), country: str(q.country), costCenterId: str(q.costCenterId), by: str(q.by) }); }
  @Get("budget-vs-actual") @RequirePermission("finance.read") bva(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.reports.budgetVsActual(u, { period: str(q.period), brandId: str(q.brandId), country: str(q.country), costCenterId: str(q.costCenterId) }); }

  @Get("export") @RequirePermission("finance.read")
  async export(@CurrentUser() u: SessionUser, @Query() q: Record<string, string | undefined>, @Res() res: Response) {
    const f = await this.reports.exportCsv(u, q);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${f.name}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(f.csv);
  }

  @Post("sync") @HttpCode(200) @RequirePermission("finance.manage")
  async sync(@Req() r: AuthedRequest, @Body() b: unknown) {
    const p = parseBody(syncSchema, b ?? {});
    return { result: await this.auto.sync(r.user.tenantId, { ...p, user: r.user, ip: r.ip }) };
  }

  @Post("recon/import") @HttpCode(200) @RequirePermission("finance.manage") import(@Req() r: AuthedRequest, @Body() b: unknown) { return this.recon.importLines(r.user, parseBody(importSchema, b), r.ip); }
  @Get("recon/providers") @RequirePermission("finance.read") providerMappings(@CurrentUser() u: SessionUser, @Query("accountId") accountId: string) { return this.recon.providerMappings(u, accountId); }
  @Put("recon/providers") @RequirePermission("finance.manage") saveProviderMapping(@Req() r: AuthedRequest, @Body() b: unknown) { return this.recon.saveProviderMapping(r.user, parseBody(providerMappingSchema, b), r.ip); }
  @Post("recon/providers/import") @HttpCode(200) @RequirePermission("finance.manage") importProvider(@Req() r: AuthedRequest, @Body() b: unknown) { return this.recon.importProviderFile(r.user, parseBody(providerImportSchema, b), r.ip); }
  @Get("recon/providers/items") @RequirePermission("finance.read") providerReconItems(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.recon.providerReconItems(u, { accountId: str(q.accountId) ?? "", status: str(q.status), limit: num(q.limit) }); }
  @Post("recon/providers/items/:id/resolve") @HttpCode(200) @RequirePermission("finance.manage") resolveProviderRecon(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.recon.resolveProviderRecon(r.user, id, parseBody(resolveProviderReconSchema, b).note, r.ip); }
  @Get("recon/lines") @RequirePermission("finance.read") lines(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.recon.lines(u, { accountId: str(q.accountId), status: str(q.status), limit: num(q.limit) }); }
  @Post("recon/lines/:id/match") @HttpCode(200) @RequirePermission("finance.manage") match(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.recon.match(r.user, id, parseBody(matchSchema, b), r.ip); }
  @Post("recon/lines/:id/ignore") @HttpCode(200) @RequirePermission("finance.manage") ignore(@Req() r: AuthedRequest, @Param("id") id: string) { return this.recon.setStatus(r.user, id, "ignored", r.ip); }
  @Post("recon/lines/:id/unmatch") @HttpCode(200) @RequirePermission("finance.manage") unmatch(@Req() r: AuthedRequest, @Param("id") id: string) { return this.recon.setStatus(r.user, id, "pending", r.ip); }
  @Post("recon/auto") @HttpCode(200) @RequirePermission("finance.manage") autoMatch(@Req() r: AuthedRequest, @Body() b: unknown) {
    const p = parseBody(z.object({ accountId: z.string().uuid(), minScore: z.number().min(60).max(100).default(85) }), b);
    return this.recon.autoMatch(r.user, p.accountId, p.minScore, r.ip);
  }
}

@Controller("public/finance/recon/providers")
export class FinanceProviderWebhookController {
  constructor(private readonly recon: FinanceReconService) {}
  @Public() @HttpCode(200) @Post(":webhookId")
  webhook(@Req() r: AuthedRequest & { rawBody?: Buffer; headers: Record<string, string | string[] | undefined> }, @Param("webhookId") id: string) {
    return this.recon.webhook(id, r.rawBody, typeof r.headers["x-signature"] === "string" ? r.headers["x-signature"] : undefined);
  }
}
