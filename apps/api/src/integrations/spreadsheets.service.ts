import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { SessionUser } from "@crm/shared";
import { DbService, one } from "../db/db.service.js";
import { AuditService } from "../audit/audit.service.js";
import { BrandsService } from "../brands/brands.service.js";
import { AiAgentsService } from "../ai/ai-agents.js";
import { AiService, AI_LANGS } from "../ai/ai.service.js";
import { ApiException, badRequest } from "../common/http.js";
import { IngestService, validateEvent } from "../ingest/ingest.service.js";
import { parseSpreadsheet, SPREADSHEET_FIELDS, spreadsheetMappingSchema, suggestSpreadsheetMapping, mappedSpreadsheetEvents, type SpreadsheetMapping, type SpreadsheetReport } from "./spreadsheet.js";

const MAX_B64_LENGTH = Math.ceil(5_000_000 * 4 / 3) + 16;
const decode = (filename: string, contentBase64: string) => {
  if (contentBase64.length > MAX_B64_LENGTH || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) throw badRequest("arquivo inválido ou maior que 5 MB");
  return Buffer.from(contentBase64, "base64");
};

@Injectable()
export class SpreadsheetsService {
  constructor(
    private readonly db: DbService,
    private readonly brands: BrandsService,
    private readonly audit: AuditService,
    private readonly ingest: IngestService,
    private readonly agents: AiAgentsService,
    private readonly ai: AiService,
  ) {}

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
    const required = {
      players: ["player_id", "occurred_at"],
      deposits: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status"],
      withdrawals: ["player_id", "transaction_id", "amount", "currency", "occurred_at", "status"],
      bets_ggr: ["player_id", "bet_id", "stake", "currency", "occurred_at", "category"],
      bonuses: ["player_id", "bonus_grant_id", "amount", "currency", "occurred_at", "status"],
      payment_transactions: ["player_id", "transaction_id", "type", "amount", "currency", "occurred_at", "status"],
    }[body.reportType];
    if (required.some((field) => !rules.some((rule) => rule.to === field))) throw badRequest("mapeie todos os campos obrigatórios do relatório antes de importar");
    const events = mappedSpreadsheetEvents(body.reportType, parsed.rows, rules, String(brand.settings.timezone ?? "UTC"));
    const tested = events.map((event, index) => ({ index, event, validation: validateEvent(event) }));
    const good = tested.filter((x) => x.validation.ok);
    const stored = await this.ingest.ingestInternalDetailed(user.tenantId, brandId, good.map((x) => x.validation.ok ? x.validation.event : {}));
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
