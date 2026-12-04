import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one, rows } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { AiAgentsService } from "../ai/ai-agents.js";
import { AiService, AI_LANGS } from "../ai/ai.service.js";
import { ApiException, badRequest } from "../common/http.js";
import { validateEvent } from "../ingest/ingest.service.js";
import { ExternalEventKeysService, type ExternalEntityType } from "./external-event-keys.service.js";
import { parseSpreadsheet, SPREADSHEET_FIELDS, spreadsheetMappingSchema, suggestSpreadsheetMapping, mappedSpreadsheetEvents, type SpreadsheetMapping, type SpreadsheetReport } from "./spreadsheet.js";
import { CryptoService } from "../common/crypto.service.js";
import { requestPinnedProviderText, resolvePublicProviderAddresses } from "../finance/provider-http.js";

const MAX_B64_LENGTH = Math.ceil(5_000_000 * 4 / 3) + 16;
export const spreadsheetScheduleSchema = z.object({ reportType: z.enum(["players","deposits","withdrawals","bets_ggr","bonuses","payment_transactions"]), filename: z.string().regex(/\.(csv|xlsx)$/i).max(200), url: z.string().url().max(2000), rules: spreadsheetMappingSchema, intervalSeconds: z.number().int().min(60).max(86400).default(60) }).strict();
const REQUIRED_FIELDS: Record<SpreadsheetReport, string[]> = {
  players: ["player_id", "occurred_at"], deposits: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status"],
  withdrawals: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status"], bets_ggr: ["player_id", "bet_id", "stake", "currency", "occurred_at", "category"],
  bonuses: ["player_id", "bonus_grant_id", "amount", "currency", "occurred_at", "status"], payment_transactions: ["player_id", "transaction_id", "type", "amount", "currency", "occurred_at", "status"],
};
const decode = (filename: string, contentBase64: string) => {
  if (contentBase64.length > MAX_B64_LENGTH || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) throw badRequest("arquivo inválido ou maior que 5 MB");
  return Buffer.from(contentBase64, "base64");
};

@Injectable()
export class SpreadsheetsService implements OnModuleInit, OnModuleDestroy {
  private scheduleTimer?: NodeJS.Timeout;
  constructor(
    private readonly db: DbService,
    private readonly brands: BrandsService,
    private readonly audit: AuditService,
    private readonly externalKeys: ExternalEventKeysService,
    private readonly agents: AiAgentsService,
    private readonly ai: AiService,
    private readonly crypto: CryptoService,
  ) {}

  onModuleInit() {
    this.scheduleTimer = setInterval(() => { void this.runDueSchedules(); }, 60_000);
    this.scheduleTimer.unref();
  }

  onModuleDestroy() { if (this.scheduleTimer) clearInterval(this.scheduleTimer); }

  async mappings(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const row = await one(tx, sql`select report_type, rules, source_headers, updated_at from spreadsheet_mappings where brand_id = ${brandId}`);
      return { mappings: row ? [{ reportType: row.report_type, rules: row.rules, sourceHeaders: row.source_headers, updatedAt: row.updated_at }] : [] };
    });
  }

  async suggest(user: SessionUser, brandId: string, body: { reportType: SpreadsheetReport; filename: string; contentBase64: string; language: typeof AI_LANGS[number]; agentId?: string }, ip?: string) {
    await this.ensureBrand(user, brandId);
    const parsed = await this.parse(body.filename, body.contentBase64);
    const saved = await this.getMapping(user, brandId, body.reportType);
    const mappingReused = saved.sourceHeaders.length === parsed.headers.length && saved.sourceHeaders.every((h, i) => h === parsed.headers[i]) && saved.rules.length > 0;
    let rules = mappingReused ? saved.rules : suggestSpreadsheetMapping(parsed.headers, body.reportType);
    let aiUsed = false;
    if (!mappingReused && body.agentId && (user.role === "owner" || user.role === "admin")) {
      try {
        const agent = await this.agents.configuration(user, body.agentId, brandId, "setup_assistance", body.language);
        const schema = z.object({ rules: spreadsheetMappingSchema });
        const suggestion = await this.ai.structured({ user, fn: "setup_assistance", brandId, agentId: body.agentId, agentVersion: agent.version, ip },
          `Map spreadsheet header names to the allowed CRM fields. Language: ${body.language}. Return only JSON {"rules":[{"from":"header exactly as supplied","to":"allowed field"}]}. Do not infer values or include any row data. Allowed fields: ${SPREADSHEET_FIELDS[body.reportType].join(", ")}.`,
          JSON.stringify({ reportType: body.reportType, headers: parsed.headers }), schema, 450);
        const allowed = new Set(SPREADSHEET_FIELDS[body.reportType]);
        rules = suggestion.rules.filter((r) => parsed.headers.includes(r.from) && allowed.has(r.to));
        aiUsed = true;
      } catch {
        // Heurísticas locais permanecem disponíveis quando IA ou saldo não estão configurados.
      }
    }
    return { reportType: body.reportType, headers: parsed.headers, rules, preview: redactPreview(parsed.rows.slice(0, 20)), rowCount: parsed.rows.length, aiUsed, mappingReused, fields: SPREADSHEET_FIELDS[body.reportType] };
  }

  async saveMapping(user: SessionUser, brandId: string, body: { reportType: SpreadsheetReport; rules: unknown; sourceHeaders: string[] }, ip?: string) {
    const rules = spreadsheetMappingSchema.parse(body.rules);
    const fields = new Set(SPREADSHEET_FIELDS[body.reportType]);
    if (rules.some((r) => !fields.has(r.to) || !body.sourceHeaders.includes(r.from))) throw badRequest("mapeamento usa coluna ou campo que não pertence a este relatório");
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await tx.execute(sql`
        insert into spreadsheet_mappings (tenant_id, brand_id, report_type, rules, source_headers, created_by)
        values (${user.tenantId}, ${brandId}, ${body.reportType}, ${JSON.stringify(rules)}::jsonb, ${JSON.stringify(body.sourceHeaders)}::jsonb, ${user.id})
        on conflict (brand_id, report_type) do update set rules = excluded.rules, source_headers = excluded.source_headers, created_by = excluded.created_by, updated_at = now()`);
      await this.audit.log(tx, user.tenantId, user, "spreadsheet.mapping_saved", { type: "brand", id: brandId }, { reportType: body.reportType, columns: rules.length }, ip);
      return { saved: true, reportType: body.reportType, rules };
    });
  }

  async import(user: SessionUser, brandId: string, body: { reportType: SpreadsheetReport; filename: string; contentBase64: string; rules?: unknown; confirm: boolean }, ip?: string) {
    if (!body.confirm) throw badRequest("confirme a prévia antes de importar");
    const brand = await this.ensureBrand(user, brandId);
    const parsed = await this.parse(body.filename, body.contentBase64);
    const saved = body.rules === undefined ? await this.getMapping(user, brandId, body.reportType) : { rules: spreadsheetMappingSchema.parse(body.rules) };
    const rules = saved.rules;
    const allowedFields = new Set(SPREADSHEET_FIELDS[body.reportType]);
    if (!rules.length || rules.some((rule) => !allowedFields.has(rule.to) || !parsed.headers.includes(rule.from))) throw badRequest("revise o mapeamento de colunas antes de importar");
    this.validateRules(body.reportType, rules, parsed.headers);
    const events = mappedSpreadsheetEvents(body.reportType, parsed.rows, rules, String(brand.settings.timezone ?? "UTC"));
    const tested = events.map((event, index) => ({ index, event, validation: validateEvent(event) }));
    const good = tested.filter((x) => x.validation.ok);
    const stored = await this.externalKeys.ingestCandidates(user.tenantId, brandId, "spreadsheet", good.map((x) => {
      const event: Record<string, unknown> = x.validation.ok ? x.validation.event : {};
      const entityType: ExternalEntityType = body.reportType === "players" ? "player" : body.reportType === "bets_ggr" ? "bet" : body.reportType === "bonuses" ? "bonus" : "transaction";
      const externalField = entityType === "player" ? "player_id" : entityType === "bet" ? "bet_id" : entityType === "bonus" ? "bonus_grant_id" : "transaction_id";
      return { event, entityType, externalId: String(event[externalField] ?? event.event_id), externalField, eventTypes: [String(event.type)] };
    }));
    const storedAt = new Map(good.map((x, i) => [x.index, stored[i]]));
    const results = tested.map((x) => {
      const r = x.validation.ok ? storedAt.get(x.index) : null;
      return { row: x.index + 2, status: r?.status ?? "rejected", reason: x.validation.ok ? r?.reason ?? null : x.validation.reason };
    });
    const counts = { accepted: results.filter((r) => r.status === "accepted").length, duplicate: results.filter((r) => r.status === "duplicate").length, rejected: results.filter((r) => r.status === "rejected").length };
    await this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await this.audit.log(tx, user.tenantId, user, "spreadsheet.imported", { type: "brand", id: brandId }, { reportType: body.reportType, rowCount: parsed.rows.length, ...counts }, ip);
    });
    return { reportType: body.reportType, rowCount: parsed.rows.length, ...counts, rejectedRows: results.filter((r) => r.status === "rejected").slice(0, 200), duplicateRows: results.filter((r) => r.status === "duplicate").slice(0, 200) };
  }

  async schedules(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const list = await rows(tx, sql`select id, report_type, filename, interval_seconds, active, next_run_at, last_run_at, last_status, last_error, last_result
        from spreadsheet_url_schedules where brand_id=${brandId} order by created_at desc`);
      return { schedules: list.map((s) => ({ id: s.id, reportType: s.report_type, filename: s.filename, intervalSeconds: s.interval_seconds, active: s.active, nextRunAt: s.next_run_at, lastRunAt: s.last_run_at, lastStatus: s.last_status, lastError: s.last_error, lastResult: s.last_result })) };
    });
  }

  async createSchedule(user: SessionUser, brandId: string, raw: unknown, ip?: string) {
    const body = spreadsheetScheduleSchema.parse(raw);
    const url = new URL(body.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || /^(localhost|.*\.localhost|.*\.local|metadata\.google\.internal)$/i.test(url.hostname)) throw badRequest("a URL deve ser HTTPS público, sem credenciais ou redirecionamento");
    try { await resolvePublicProviderAddresses(url.hostname.replace(/^\[|\]$/g, "")); }
    catch { throw badRequest("a URL precisa resolver somente para endereços públicos"); }
    let parsed;
    try { parsed = await parseSpreadsheet(body.filename, await requestPinnedProviderText(url.toString())); }
    catch { throw badRequest("não foi possível buscar ou ler o relatório nessa URL"); }
    const allowed = new Set(SPREADSHEET_FIELDS[body.reportType]);
    if (!body.rules.length || body.rules.some((rule) => !allowed.has(rule.to) || !parsed.headers.includes(rule.from))) throw badRequest("mapeie as colunas existentes no arquivo antes de agendar");
    this.validateRules(body.reportType, body.rules, parsed.headers);
    const id = randomUUID(), encryptedUrl = this.crypto.encrypt(url.toString(), `tenant:${user.tenantId}:spreadsheet-url:${id}`);
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      await tx.execute(sql`insert into spreadsheet_url_schedules (id, tenant_id, brand_id, report_type, filename, url_enc, rules, interval_seconds, created_by)
        values (${id}, ${user.tenantId}, ${brandId}, ${body.reportType}, ${body.filename}, ${encryptedUrl}, ${JSON.stringify(body.rules)}::jsonb, ${body.intervalSeconds}, ${user.id})`);
      await this.audit.log(tx, user.tenantId, user, "spreadsheet.url_schedule_created", { type: "brand", id: brandId }, { reportType: body.reportType, intervalSeconds: body.intervalSeconds }, ip);
      return { id, reportType: body.reportType, filename: body.filename, intervalSeconds: body.intervalSeconds, active: true };
    });
  }

  async removeSchedule(user: SessionUser, brandId: string, scheduleId: string, ip?: string) {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const deleted = await one(tx, sql`delete from spreadsheet_url_schedules where id=${scheduleId} and brand_id=${brandId} returning id`);
      if (!deleted) throw new ApiException(404, "not_found", "agendamento não encontrado");
      await this.audit.log(tx, user.tenantId, user, "spreadsheet.url_schedule_deleted", { type: "brand", id: brandId }, { scheduleId }, ip);
      return { deleted: true };
    });
  }

  private validateRules(reportType: SpreadsheetReport, rules: SpreadsheetMapping, headers: string[]) {
    const required = REQUIRED_FIELDS[reportType];
    const destinations = rules.map((rule) => rule.to);
    if (new Set(destinations).size !== destinations.length) throw badRequest("cada coluna de destino pode ter somente uma origem");
    if (required.some((field) => !rules.some((rule) => rule.to === field))) throw badRequest("mapeie todos os campos obrigatórios do relatório antes de importar");
    if (rules.some((rule) => !headers.includes(rule.from))) throw badRequest("o cabeçalho salvo não existe neste arquivo");
  }

  private async runDueSchedules() {
    let due: { id: string; tenant_id: string; brand_id: string; report_type: SpreadsheetReport; filename: string; url_enc: string; rules: SpreadsheetMapping }[];
    try { due = await this.db.rawRows(sql`select * from claim_due_spreadsheet_schedules()`); }
    catch { return; }
    for (const schedule of due) {
      let status: "ok" | "failed" = "failed";
      let result: { accepted: number; duplicate: number; rejected: number; rejectedRows: { row: number; reason: string }[] } = { accepted: 0, duplicate: 0, rejected: 0, rejectedRows: [] };
      try {
        const aad = `tenant:${schedule.tenant_id}:spreadsheet-url:${schedule.id}`;
        const url = this.crypto.decrypt(schedule.url_enc, aad);
        const buffer = await requestPinnedProviderText(url);
        result = await this.importScheduled(schedule.tenant_id, schedule.brand_id, schedule.report_type, schedule.filename, buffer, spreadsheetMappingSchema.parse(schedule.rules));
        status = "ok";
      } catch { /* URLs e conteúdo podem conter credenciais/dados: não registrar o erro bruto. */ }
      await this.db.withTenant(schedule.tenant_id, (tx) => tx.execute(sql`update spreadsheet_url_schedules set last_status=${status}, last_error=${status === "ok" ? null : "report_fetch_or_import_failed"}, last_result=${JSON.stringify(result)}::jsonb, updated_at=now() where id=${schedule.id} and brand_id=${schedule.brand_id}`)).catch(() => undefined);
    }
  }

  private async importScheduled(tenantId: string, brandId: string, reportType: SpreadsheetReport, filename: string, buffer: Buffer, rules: SpreadsheetMapping) {
    const parsed = await parseSpreadsheet(filename, buffer);
    this.validateRules(reportType, rules, parsed.headers);
    const brand = await this.db.withTenant(tenantId, async (tx) => one(tx, sql`select settings from brands where id=${brandId}`));
    if (!brand) throw new Error("brand_missing");
    const events = mappedSpreadsheetEvents(reportType, parsed.rows, rules, String((brand.settings as Record<string, unknown>).timezone ?? "UTC"));
    const tested = events.map((event, index) => ({ index, event, validation: validateEvent(event) }));
    const good = tested.filter((row) => row.validation.ok);
    const candidates = good.map(({ validation }) => {
      const event: Record<string, unknown> = validation.ok ? validation.event : {};
      const entityType: ExternalEntityType = reportType === "players" ? "player" : reportType === "bets_ggr" ? "bet" : reportType === "bonuses" ? "bonus" : "transaction";
      const field = entityType === "player" ? "player_id" : entityType === "bet" ? "bet_id" : entityType === "bonus" ? "bonus_grant_id" : "transaction_id";
      return { event, entityType, externalId: String(event[field] ?? event.event_id), externalField: field as "player_id" | "transaction_id" | "bet_id" | "bonus_grant_id", eventTypes: [String(event.type)] };
    });
    const outcomes = await this.externalKeys.ingestCandidates(tenantId, brandId, "spreadsheet", candidates);
    const byIndex = new Map(good.map((row, i) => [row.index, outcomes[i]]));
    const rowsResult = tested.map((row) => row.validation.ok ? byIndex.get(row.index) : { status: "rejected", reason: row.validation.reason });
    return { accepted: rowsResult.filter((r) => r?.status === "accepted").length, duplicate: rowsResult.filter((r) => r?.status === "duplicate").length,
      rejected: rowsResult.filter((r) => r?.status === "rejected").length, rejectedRows: rowsResult.flatMap((r, i) => r?.status === "rejected" ? [{ row: i + 2, reason: r.reason ?? "rejected" }] : []).slice(0, 200) };
  }

  private async parse(filename: string, contentBase64: string) {
    try { return await parseSpreadsheet(filename, decode(filename, contentBase64)); }
    catch (e) {
      const code = e instanceof Error ? e.message : "spreadsheet_invalid";
      throw new ApiException(400, code, spreadsheetError(code));
    }
  }

  private async ensureBrand(user: SessionUser, brandId: string) {
    return this.db.withTenant(user.tenantId, (tx) => this.brands.getBrand(tx, brandId, user));
  }

  private async getMapping(user: SessionUser, brandId: string, reportType: SpreadsheetReport): Promise<{ rules: SpreadsheetMapping; sourceHeaders: string[] }> {
    return this.db.withTenant(user.tenantId, async (tx) => {
      await this.brands.getBrand(tx, brandId, user);
      const row = await one(tx, sql`select rules, source_headers from spreadsheet_mappings where brand_id = ${brandId} and report_type = ${reportType}`);
      return { rules: spreadsheetMappingSchema.parse(row?.rules ?? []), sourceHeaders: z.array(z.string()).parse(row?.source_headers ?? []) };
    });
  }
}

function redactPreview(rows: Record<string, unknown>[]) {
  return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => {
    if (/phone|mobile|telefone|celular|手机号|电话/i.test(key) && value != null) return [key, `••••${String(value).slice(-4)}`];
    if (/email|e-mail|邮箱|correo/i.test(key) && typeof value === "string") return [key, value.replace(/^(.).+(@.*)$/, "$1•••$2")];
    return [key, value instanceof Date ? value.toISOString() : value];
  })));
}

function spreadsheetError(code: string) {
  if (code === "spreadsheet_file_size") return "O arquivo está vazio ou ultrapassa 5 MB.";
  if (code === "spreadsheet_unsupported_format") return "Use um arquivo CSV ou Excel .xlsx.";
  if (code.startsWith("xlsx_")) return "O arquivo Excel não é válido ou excede os limites de segurança.";
  if (code === "spreadsheet_empty") return "O arquivo precisa ter cabeçalhos e pelo menos uma linha.";
  if (code === "spreadsheet_headers_invalid") return "Os cabeçalhos precisam estar preenchidos e sem repetição.";
  if (code === "spreadsheet_row_limit") return "O arquivo ultrapassa 30.000 linhas ou 100 colunas.";
  return "Não foi possível ler a planilha. Confira o formato e os dados.";
}
