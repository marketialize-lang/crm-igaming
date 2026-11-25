import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { SessionUser } from "@crm/shared";
import { CurrentUser, Public, type AuthedRequest } from "../auth/permissions.js";
import { badRequest, parseBody } from "../common/http.js";
import { HrService, PERIOD, adjustSchema, configSchema, employeeSchema, occurrenceSchema, publicPunchSchema, punchSchema, scheduleSchema } from "./hr.service.js";
import { HrPayrollService, manualSchema, payItemSchema, periodSchema, reopenSchema } from "./hr-payroll.service.js";
import { asLang } from "./hr-render.js";

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const device = (req: AuthedRequest | { headers: Record<string, unknown> }) => String((req as { headers: Record<string, unknown> }).headers["user-agent"] ?? "");

/** Modulo FUNCIONARIOS (RH). Autorizacao fina (manage/team/proprio) no servico; formatos em docs/FUNCIONARIOS.md. */
@Controller("hr")
export class HrController {
  constructor(private readonly hr: HrService, private readonly payroll: HrPayrollService) {}

  private send(res: Response, type: string, name: string | null, body: string) {
    res.setHeader("Content-Type", type);
    if (name) res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(body);
  }

  // ---- configuracao
  @Get("config") config(@CurrentUser() u: SessionUser) { return this.hr.getConfig(u); }
  @Put("config") setConfig(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.setConfig(r.user, parseBody(configSchema, b), r.ip); }
  @Post("config/punch-key") @HttpCode(200) rotate(@Req() r: AuthedRequest) { return this.hr.rotatePunchKey(r.user, r.ip); }
  @Get("pay-items") items(@CurrentUser() u: SessionUser) { return this.payroll.listItems(u); }
  @Post("pay-items") addItem(@Req() r: AuthedRequest, @Body() b: unknown) { return this.payroll.saveItem(r.user, null, parseBody(payItemSchema, b), r.ip); }
  @Put("pay-items/:id") putItem(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.payroll.saveItem(r.user, id, parseBody(payItemSchema, b), r.ip); }
  @Delete("pay-items/:id") delItem(@Req() r: AuthedRequest, @Param("id") id: string) { return this.payroll.removeItem(r.user, id, r.ip); }

  // ---- funcionarios
  @Get("employees") list(@CurrentUser() u: SessionUser) { return this.hr.listEmployees(u); }
  @Get("me") me(@CurrentUser() u: SessionUser) { return this.hr.me(u); }
  @Post("employees") create(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.createEmployee(r.user, parseBody(employeeSchema, b), r.ip); }
  @Get("employees/:id") get(@CurrentUser() u: SessionUser, @Param("id") id: string) { return this.hr.getEmployee(u, id); }
  @Put("employees/:id") update(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.hr.updateEmployee(r.user, id, parseBody(employeeSchema, b), r.ip); }
  @Post("employees/:id/pin") @HttpCode(200) pin(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: { pin?: string }) { return this.hr.setPin(r.user, id, b?.pin, r.ip); }

  // ---- escalas e ocorrencias
  @Get("schedules") schedules(@CurrentUser() u: SessionUser) { return this.hr.listSchedules(u); }
  @Post("schedules") addSchedule(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.saveSchedule(r.user, null, parseBody(scheduleSchema, b), r.ip); }
  @Put("schedules/:id") putSchedule(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.hr.saveSchedule(r.user, id, parseBody(scheduleSchema, b), r.ip); }
  @Get("occurrences") occ(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.hr.listOccurrences(u, { employeeId: str(q.employeeId), from: str(q.from), to: str(q.to) }); }
  @Post("occurrences") addOcc(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.addOccurrence(r.user, parseBody(occurrenceSchema, b), r.ip); }
  @Delete("occurrences/:id") delOcc(@Req() r: AuthedRequest, @Param("id") id: string) { return this.hr.removeOccurrence(r.user, id, r.ip); }

  // ---- ponto
  @Get("clock") clock(@CurrentUser() u: SessionUser) { return this.hr.clock(u); }
  @Post("punch") @HttpCode(200) punch(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.punch(r.user, parseBody(punchSchema, b).kind, r.ip, device(r)); }
  @Public() @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Post("public/clock") @HttpCode(200)
  publicClock(@Req() r: AuthedRequest, @Body() b: unknown) { return this.hr.publicPunch(parseBody(publicPunchSchema, b), r.ip, device(r)); }
  @Get("employees/:id/punches") punches(@CurrentUser() u: SessionUser, @Param("id") id: string, @Query() q: Record<string, unknown>) { return this.hr.punchesOf(u, id, { from: str(q.from), to: str(q.to) }); }
  @Post("employees/:id/adjust") adjust(@Req() r: AuthedRequest, @Param("id") id: string, @Body() b: unknown) { return this.hr.adjust(r.user, id, parseBody(adjustSchema, b), r.ip); }

  // ---- espelho
  @Get("mirror") mirror(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.hr.mirror(u, str(q.employeeId) ?? "", str(q.period) ?? ""); }
  @Get("mirror/export")
  async mirrorExport(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const fmt = q.format === "html" ? "html" : "csv";
    const body = await this.payroll.mirrorExport(u, str(q.employeeId) ?? "", str(q.period) ?? "", asLang(q.lang), fmt);
    this.send(res, fmt === "csv" ? "text/csv; charset=utf-8" : "text/html; charset=utf-8", fmt === "csv" ? `espelho-${q.period}.csv` : null, body);
  }

  // ---- folha (hr.manage)
  @Get("payroll") payrollGet(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.payroll.get(u, str(q.period) ?? ""); }
  @Post("payroll/calculate") @HttpCode(200) calc(@Req() r: AuthedRequest, @Body() b: unknown) { return this.payroll.calculate(r.user, parseBody(periodSchema, b).period, r.ip); }
  @Post("payroll/close") @HttpCode(200) close(@Req() r: AuthedRequest, @Body() b: unknown) { return this.payroll.close(r.user, parseBody(periodSchema, b).period, r.ip); }
  @Post("payroll/reopen") @HttpCode(200) reopen(@Req() r: AuthedRequest, @Body() b: unknown) { return this.payroll.reopen(r.user, parseBody(reopenSchema, b), r.ip); }
  @Get("payroll/manual") manualList(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.payroll.listManual(u, str(q.period) ?? ""); }
  @Post("payroll/manual") manualAdd(@Req() r: AuthedRequest, @Body() b: unknown) { return this.payroll.addManual(r.user, parseBody(manualSchema, b), r.ip); }
  @Delete("payroll/manual/:id") manualDel(@Req() r: AuthedRequest, @Param("id") id: string) { return this.payroll.removeManual(r.user, id, r.ip); }
  @Get("payroll/export")
  async exportPayroll(@Req() r: AuthedRequest, @Query() q: Record<string, unknown>, @Res() res: Response) {
    if (!PERIOD.test(str(q.period) ?? "")) throw badRequest("periodo invalido (YYYY-MM)");
    this.send(res, "text/csv; charset=utf-8", `folha-${q.period}.csv`, await this.payroll.exportCsv(r.user, q.period as string, asLang(q.lang), r.ip));
  }
  @Get("payroll/payslip/:employeeId")
  async payslip(@CurrentUser() u: SessionUser, @Param("employeeId") id: string, @Query() q: Record<string, unknown>, @Res() res: Response) {
    const p = await this.payroll.payslip(u, id, str(q.period) ?? "", q.lang);
    if (q.format === "json") res.json(p.data);
    else this.send(res, "text/html; charset=utf-8", null, p.html);
  }
  @Get("events") events(@CurrentUser() u: SessionUser, @Query() q: Record<string, unknown>) { return this.payroll.events(u, { pending: q.pending === "1" }); }
}
